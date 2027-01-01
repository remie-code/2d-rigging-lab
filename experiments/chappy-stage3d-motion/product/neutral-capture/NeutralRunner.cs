using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Runtime;
using UnityEngine;

// Editor adapter built in the same assembly as the unmodified production player.
public sealed class NeutralRunner : IDisposable
{
    readonly StageAutonomous player = new StageAutonomous(42);
    readonly StageAutonomousInbox inbox = new StageAutonomousInbox();
    public readonly JObject Digests;

    public NeutralRunner(string root, StageModel model, StageBindings bindings, Transform actor)
    {
        using var hash = SHA256.Create();
        string Digest(string path) =>
            BitConverter.ToString(hash.ComputeHash(File.ReadAllBytes(path))).Replace("-", "").ToLowerInvariant();
        var approved = Directory.EnumerateFiles(Path.Combine(root, "neutral"), "*.json")
            .Select(path => new { id = Path.GetFileNameWithoutExtension(path), sha256 = Digest(path) }).ToArray();
        var approval = JObject.FromObject(new {
            root, speech = Array.Empty<object>(), neutral = approved,
            profileSha256 = Digest(Path.Combine(root, "profiles", model.sha256 + ".json"))
        });
        var motion = new StageMotion(actor, bindings, model.motion);
        var capabilities = player.Activate(approval, true, model, bindings, actor, motion);
        if (!approved.Any() || approved.Select(clip => clip.id).Except(capabilities["neutralIds"].Values<string>()).Any()
            || !(bool)capabilities["gaze"] || !(bool)capabilities["legs"] || !(bool)capabilities["chinRight"])
            throw new InvalidDataException("Missing playback capabilities: " + capabilities);
        Digests = new JObject {
            ["neutral"] = approval["neutral"], ["profileSha256"] = approval["profileSha256"],
            ["modelSha256"] = model.sha256
        };
        Debug.Log("W4 approved " + approved.Length + " neutral clips");
    }

    public JObject Tick(int frame, JObject input)
    {
        double now = frame * 1000.0 / 30;
        var wire = JObject.FromObject(new {
            frameSeq = frame + 31, mouth = new { a = 0, i = 0, u = 0, e = 0, o = 0, open = 0 }
        });
        wire["neutral"] = input?["neutral"];
        wire["gaze"] = input?["gaze"];
        inbox.AcceptFrame(wire, now);
        var started = player.Tick(inbox, now, 1f / 30);
        if (player.FrameSequence != frame + 31) throw new InvalidDataException("Stale input at " + frame);
        return JObject.FromObject(new {
            frame, pose = player.PoseId, gesture = player.GestureId, started,
            rx = player.ReflexX, ry = player.ReflexY, pitch = player.ReflexPitch,
            yaw = player.ReflexYaw, priority = player.GazePriority, contact = player.Contact,
            feetMm = player.FootSlipMm, wristErrorMm = player.WristErrorMm
        });
    }

    public void Dispose() => player.Dispose();
}
