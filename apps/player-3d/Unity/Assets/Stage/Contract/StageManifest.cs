using System.IO;
using System.Text;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Contract
{
    public static class StageManifest
    {
        public static StageModel Read(string path, string modelId, string sha256)
        {
            if (!Path.IsPathFullyQualified(path) || Path.GetFileName(path) != "model.stage3d.json")
                throw new InvalidDataException("Expected absolute path to model.stage3d.json");
            CheckFile(path);
            var text = new UTF8Encoding(false, true).GetString(File.ReadAllBytes(path));
            var model = StageFormat.Parse(text);
            if (modelId != null && model.modelId != modelId) throw new InvalidDataException("Requested modelId mismatch");
            if (sha256 != null && model.sha256 != sha256) throw new InvalidDataException("Requested sha256 mismatch");
            CheckFile(Path.Combine(Path.GetDirectoryName(path), model.bundle));
            return model;
        }

        static void CheckFile(string path)
        {
            if (!File.Exists(path)) throw new FileNotFoundException("Missing " + Path.GetFileName(path), path);
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("Linked model file: " + Path.GetFileName(path));
        }
    }
}
