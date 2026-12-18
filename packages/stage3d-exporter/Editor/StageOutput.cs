using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Exporter
{
    internal static class StageOutput
    {
        const string Manifest = "model.stage3d.json";
        static readonly Encoding Utf8 = new UTF8Encoding(false, true);

        static string Digest(string path)
        {
            using var input = File.OpenRead(path);
            using var hash = SHA256.Create();
            return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
        }

        static void RejectLink(string path)
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("Refusing linked output: " + path);
        }

        static void CheckPair(string path, StageModel model, bool allowWave1)
        {
            if (allowWave1 && !Directory.Exists(path)) return;
            var files = Directory.GetFileSystemEntries(path);
            if (allowWave1 && files.Length == 0) return;
            if (files.Length != 2 || !File.Exists(Path.Combine(path, Manifest)) || !File.Exists(Path.Combine(path, model.bundle)))
                throw new InvalidDataException("Refusing to replace unrelated files: " + path);
            foreach (var file in files)
            {
                RejectLink(file);
                if ((File.GetAttributes(file) & FileAttributes.ReadOnly) != 0)
                    throw new InvalidDataException("Refusing to replace read-only file: " + file);
                using var guard = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.None);
            }
            StageModel previous;
            try
            {
                // Check required fields and JSON types before defaults or coercions can hide damage.
                string json = Utf8.GetString(File.ReadAllBytes(Path.Combine(path, Manifest)));
                previous = allowWave1 ? StageFormat.ParseExisting(json) : StageFormat.Parse(json);
            }
            catch (Exception e) when (e is InvalidDataException || e is DecoderFallbackException)
            {
                throw new InvalidDataException("Invalid previous manifest: " + e.Message, e);
            }
            if (previous.modelId != model.modelId || previous.sha256 != Digest(Path.Combine(path, model.bundle)))
                throw new InvalidDataException("Previous modelId or sha256 does not match: " + path);
            if (allowWave1 && previous.motion == null)
                Debug.Log($"[Stage3D] Validated Wave 1 input {previous.modelId} {previous.sha256}");
        }

        public static void Publish(string directory, StageModel model, string source)
        {
            if (string.IsNullOrWhiteSpace(directory)) throw new InvalidDataException("Missing output directory");
            var target = new DirectoryInfo(directory);
            if (target.Parent == null) throw new InvalidDataException("Refusing filesystem root");
            for (var node = target; node != null; node = node.Parent)
                if (node.Exists) RejectLink(node.FullName);

            string dest = target.FullName;
            string scratch = Path.Combine(target.Parent.FullName, ".stage3d-" + Guid.NewGuid().ToString("N"));
            string staged = Path.Combine(scratch, "new");
            string old = Path.Combine(scratch, "old");
            Directory.CreateDirectory(staged);
            try
            {
                model.sha256 = Digest(source);
                StageFormat.Validate(model);
                File.Copy(source, Path.Combine(staged, model.bundle));
                File.WriteAllText(Path.Combine(staged, Manifest), JsonUtility.ToJson(model, true), Utf8);
                CheckPair(staged, model, allowWave1: false);
                CheckPair(dest, model, allowWave1: true);
                if (Directory.Exists(dest)) Directory.Move(dest, old);
                try { Directory.Move(staged, dest); }
                catch
                {
                    if (Directory.Exists(old)) Directory.Move(old, dest);
                    throw;
                }
                // The new pair is now live. Cleanup errors cannot turn this into a failed export.
                try
                {
                    if (Directory.Exists(old)) RemovePair(old, model.bundle);
                }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
                {
                    Debug.LogWarning($"[Stage3D] Previous output left at {old}: {e.Message}");
                }
            }
            finally
            {
                if (Directory.Exists(staged)) RemovePair(staged, model.bundle);
                // Leave the backup for recovery if even the rollback failed.
                try
                {
                    if (!Directory.EnumerateFileSystemEntries(scratch).Any()) Directory.Delete(scratch);
                }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
                {
                    Debug.LogWarning($"[Stage3D] Staging directory left at {scratch}: {e.Message}");
                }
            }
        }

        static void RemovePair(string path, string bundle)
        {
            File.Delete(Path.Combine(path, Manifest));
            File.Delete(Path.Combine(path, bundle));
            Directory.Delete(path);
        }
    }
}
