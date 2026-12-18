"""Check stale assets with a synthetic source and project, outside the real Unity project."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import prepare


class PrepareTests(unittest.TestCase):
    def test_stale_asset(self):
        prepare.LOCAL.mkdir(exist_ok=True)
        with TemporaryDirectory(dir=prepare.LOCAL) as temp:
            local = Path(temp)
            source = local / "source"
            project = local / "Export"
            package = source / "Packages/jp.lilxyzw.liltoon/package.json"
            package.parent.mkdir(parents=True)
            package.write_text('{"version":"2.3.2"}', encoding="utf8")
            (local / "manifest.json").write_text("{}", encoding="utf8")
            settings = source / "ProjectSettings"
            settings.mkdir()
            (settings / "lilToonSetting.json").write_text("{}", encoding="utf8")
            (settings / "ProjectVersion.txt").write_text("2022.3.22f1", encoding="utf8")
            stale = project / "Assets/Remie17/old.mat"
            stale.parent.mkdir(parents=True)
            stale.write_bytes(b"old material")
            with patch.multiple(prepare, LOCAL=local, PROJECT=project, PHASE1=local, SOURCE=source):
                with self.assertRaisesRegex(ValueError, "Stale asset in isolated project: .*old.mat"):
                    prepare.prepare(tests=True)
            self.assertEqual(stale.read_bytes(), b"old material")


if __name__ == "__main__":
    unittest.main()
