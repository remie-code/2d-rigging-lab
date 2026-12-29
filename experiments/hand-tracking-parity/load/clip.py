"""Materialize one verified, already authorized recording for the native replay harness."""
from dataclasses import replace
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from paired import private, adapters, REVISION, scan, require, encode


def prepare(run):
    job = private(run)
    rec, replay = adapters()
    ledger = json.loads(rec.read(job.parent / "w1-inputs.json"))
    require(ledger["experiment"] == REVISION and ledger["version"] == 1)
    stamps, faces = [], []
    with rec.protected_root(False), (job / "wave.rgb").open("xb") as stream:
        def consume(frame, _):
            stamps.append(frame.t_us)
            stream.write(replace(frame, t_us=frame.t_us - stamps[0]).header())
            stream.write(frame.rgb)

        entry = scan(rec, replay, "wave", rec.catalog()["wave"], consume, faces)
        require(ledger["clips"]["wave"] == entry)
    # Use the same loop period as the replay child. Preserve the face/video offset.
    period = stamps[-1] - stamps[0] + stamps[-1] - stamps[-2]
    rows = [dict(us=row["t_us"] - stamps[0], raw=row["raw_b64"]) for row in faces
            if 0 <= row["t_us"] - stamps[0] < period]
    require(rows and period > 0)
    with (job / "face.json").open("x", encoding="utf-8") as file:
        file.write(encode(dict(period=period, rows=rows)))


if __name__ == "__main__":
    prepare(sys.argv[1])
