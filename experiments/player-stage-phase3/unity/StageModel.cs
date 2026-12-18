using System;
using System.IO;
using System.Security.Cryptography;

[Serializable]
public class StageModel
{
    public const string Version = "2022.3.22f1";
    public const string Bundle = "avatar.bundle";
    public const string Asset = "avatar";

    public int schemaVersion;
    public string modelId, displayName, unityVersion, target, bundle, asset, sha256;

    public static string Hash(string file)
    {
        using var stream = File.OpenRead(file);
        using var digest = SHA256.Create();
        return BitConverter.ToString(digest.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }
}
