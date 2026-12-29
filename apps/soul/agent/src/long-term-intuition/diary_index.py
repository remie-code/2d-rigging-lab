"""Read-only diary projection. Only hashed sentence keys and vectors survive restart."""
from dataclasses import dataclass
from datetime import date
import hashlib
import os
from pathlib import Path
import re
import tempfile
from zipfile import BadZipFile

import numpy as np


class StaleSource(Exception):
    pass


def digest(*parts):
    return hashlib.sha256("\0".join(parts).encode()).hexdigest()


def diary_date(path):
    match = re.fullmatch(r"(\d{4}-\d\d-\d\d)(?:-\d+|T\d\d-\d\d-\d\d)?\.md", path.split("/")[-1])
    if match:
        try:
            return date.fromisoformat(match[1]).isoformat()
        except ValueError:
            pass
    return None


def read_body(root, path, blob):
    # Only a regular worktree file identical to the committed blob is eligible.
    if re.search(r"[:\\\x00-\x1f]", path) or any(p in ("", ".", "..") for p in path.split("/")):
        raise StaleSource()
    file = root / path
    try:
        if file.resolve(strict=True) != file or not file.is_file() or file.stat().st_nlink != 1:
            raise StaleSource()
        raw = file.read_bytes()
    except OSError:
        raise StaleSource() from None
    header = f"blob {len(raw)}\0".encode()
    if hashlib.new("sha256" if len(blob) == 64 else "sha1", header + raw).hexdigest() != blob:
        raise StaleSource()
    return raw.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")


@dataclass(frozen=True)
class Fragment:
    experienceId: str
    revision: str
    fragmentId: str
    date: str
    source: str
    excerpt: str
    path: str
    blob: str
    keys: tuple
    sentenceStart: int

    @property
    def reference(self):
        return self.experienceId, self.revision, self.fragmentId


@dataclass(frozen=True)
class Sentence:
    text: str
    line: int
    start: int
    end: int


WINDOW = 6
NON_BODY = re.compile(r"^\s*(?:#{1,6}\s|!\[|- 写真 \[photo:)")
BOUNDARY = re.compile(r"(?<=[。！？])(?=[^」』！？])|$")


def sentence_paragraphs(body):
    """Yield non-empty paragraphs with 1-based lines and half-open column offsets."""
    paragraph = []
    for number, line in enumerate(body.split("\n"), 1):
        if not line.strip() or NON_BODY.match(line):
            if paragraph:
                yield paragraph
                paragraph = []
            continue
        start = 0
        for boundary in BOUNDARY.finditer(line):
            part = line[start:boundary.start()]
            text = part.strip()
            if text:
                left = start + len(part) - len(part.lstrip())
                paragraph.append(Sentence(text, number, left, left + len(text)))
            start = boundary.start()
    if paragraph:
        yield paragraph


def excerpt_for(lines, first, last):
    # Preserve the source spacing within a passage. Headings and photo metadata
    # can lie between paragraphs but are never part of the six body sentences.
    if first.line == last.line:
        return lines[first.line - 1][first.start:last.end]
    middle = (line for line in lines[first.line:last.line - 1] if not NON_BODY.match(line))
    return "\n".join([lines[first.line - 1][first.start:], *middle, lines[last.line - 1][:last.end]])


def project(root, scope, files):
    fragments = {}
    sentences = {}
    for file in files:
        path, blob = file["path"], file["object"]
        day = diary_date(path)
        if not day or path.startswith("_photos/"):
            continue
        body = read_body(root, path, blob)
        parts = [s for paragraph in sentence_paragraphs(body) for s in paragraph]
        if len(parts) < WINDOW:
            continue
        lines = body.split("\n")
        revision = digest(scope, path, blob)
        keys = tuple(digest(scope, s.text) for s in parts)
        sentences.update(zip(keys, (s.text for s in parts), strict=True))
        for start in range(len(parts) - WINDOW + 1):
            stop = start + WINDOW
            first, last = parts[start], parts[stop - 1]
            source = f"{path}#L{first.line}-L{last.line}:S{start + 1}-S{stop}"
            fragment = Fragment(digest(revision, str(start)), revision, digest(scope, source),
                                day, source, excerpt_for(lines, first, last), path, blob,
                                keys[start:stop], start)
            fragments[fragment.reference] = fragment
    return fragments, sentences


def validate(matrix, count, dim):
    if (matrix.dtype != np.float32 or matrix.shape != (count, dim) or
            not np.allclose(np.linalg.norm(matrix, axis=1), 1, atol=1e-5)):
        raise ValueError("invalid vectors")


def checksum(version, keys, matrix):
    h = hashlib.sha256(version.encode())
    h.update(keys.tobytes())
    h.update(matrix.tobytes())
    return h.hexdigest()


def restore(path, version, dim):
    if not path.exists():
        return {}, "initial"
    try:
        with path.open("rb") as stream, np.load(stream, allow_pickle=False) as saved:
            keys, matrix = saved["keys"], saved["matrix"]
            validate(matrix, len(keys), dim)
            if (keys.dtype != np.dtype("S64") or keys.ndim != 1 or
                    checksum(version, keys, matrix) != saved["checksum"].item()):
                raise ValueError("incompatible index")
            return dict(zip(keys.astype(str).tolist(), matrix, strict=True)), "update"
    except (ValueError, OSError, KeyError, EOFError, BadZipFile, TypeError, RuntimeError):
        # zipfile also uses RuntimeError (including NotImplementedError) for
        # damaged encryption flags or unsupported methods in the directory.
        return {}, "rebuild"


def persist(path, version, vectors, dim):
    keys = np.array(list(vectors), dtype="S64")
    matrix = np.array(list(vectors.values()), dtype=np.float32).reshape(len(keys), dim)
    validate(matrix, len(keys), dim)
    path.parent.mkdir(parents=True, exist_ok=True)
    out = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temp = Path(out.name)
    try:
        with out:
            np.savez(out, keys=keys, matrix=matrix, checksum=checksum(version, keys, matrix))
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


class DiaryIndex:
    def __init__(self, cache_dir, encoder):
        self.cache_dir = Path(cache_dir).resolve()
        self.encoder = encoder
        self.clear()

    def clear(self):
        self.root = None
        self.fragments = {}
        self.vectors = {}

    def refresh(self, role, directory, files):
        self.clear()
        root = Path(directory).resolve(strict=True)
        if (root.name != role or self.cache_dir.is_relative_to(root.parent) or
                not root.is_dir() or not (root / ".git").is_dir()):
            raise StaleSource()
        scope = digest(role, str(root))
        path = self.cache_dir / (scope + ".npz")
        # The v1 cache holds individual sentence vectors only. Reproject all
        # windows from source on every refresh, including first use after upgrade.
        version = digest("diary-v1", scope, self.encoder.version)
        fragments, sentences = project(root, scope, files)
        old, phase = restore(path, version, self.encoder.dim)
        missing = [key for key in sentences if key not in old]
        vectors = {k: old[k] for k in sentences if k in old}
        if missing:
            matrix = self.encoder.encode([sentences[k] for k in missing], query=False)
            validate(matrix, len(missing), self.encoder.dim)
            vectors.update(zip(missing, matrix, strict=True))
        removed = len(old.keys() - sentences.keys())
        # Encoding can be slow. A dirty edit or deletion while building must not publish.
        for file in files:
            if diary_date(file["path"]) and not file["path"].startswith("_photos/"):
                read_body(root, file["path"], file["object"])
        if missing or removed or phase != "update":
            persist(path, version, vectors, self.encoder.dim)
        self.root, self.fragments, self.vectors = root, fragments, vectors
        return dict(phase=phase, experiences=len({f.experienceId for f in fragments.values()}),
                    fragments=len(fragments), encoded=len(missing), reused=len(vectors) - len(missing),
                    removed=removed)

    def current(self, reference):
        fragment = self.fragments.get(tuple(reference[k] for k in ("experienceId", "revision", "fragmentId")))
        if not fragment:
            return False
        try:
            read_body(self.root, fragment.path, fragment.blob)
            return True
        except StaleSource:
            self.clear()
            return False
