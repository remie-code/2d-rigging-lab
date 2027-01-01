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

// One independently activated player per take. Use the first supported attention
// target for entries which map several contexts to the same clip.
public sealed class LibraryRunner : IDisposable
{
    readonly StageAutonomous player = new StageAutonomous(42);
    readonly StageAutonomousInbox inbox = new StageAutonomousInbox();
    readonly JToken row;
    public readonly JObject Approved;

    public LibraryRunner(JToken take, string root, StageModel model, StageBindings bindings, Transform actor)
    {
        row = take;
        string id = (string)take["clipId"];
        using var hash = SHA256.Create();
        string Digest(string folder, string file) =>
            BitConverter.ToString(hash.ComputeHash(File.ReadAllBytes(Path.Combine(root, folder, file + ".json"))))
                .Replace("-", "").ToLowerInvariant();
        string sha256 = Digest("speech", id);
        string profileSha256 = Digest("profiles", model.sha256);
        var approval = JObject.FromObject(new {
            root, speech = new[] { new { id, sha256 } }, neutral = Array.Empty<object>(), profileSha256
        });
        var motion = new StageMotion(actor, bindings, model.motion);
        var caps = player.Activate(approval, true, model, bindings, actor, motion);
        if ((string)caps["speechIds"].SingleOrDefault() != id || !(bool)caps["legs"]
            || !(bool)caps["chinRight"] || !(bool)caps["fingers"] || !(bool)caps["gaze"])
            throw new InvalidDataException("Cannot activate take " + id + ": " + caps);
        Approved = JObject.FromObject(new { id, sha256, profileSha256, modelSha256 = model.sha256 });
    }

    public JObject Tick(int frame, float[] vowels)
    {
        double now = frame * 25.0;
        if (frame == 0)
        {
            inbox.AcceptEvent(JObject.FromObject(new {
                owner = 1, generation = 1, sectionIndex = 0, op = "begin"
            }), now);
            inbox.AcceptEvent(JObject.FromObject(new {
                owner = 1, generation = 1, sectionIndex = 0, op = "play",
                clipId = (string)row["clipId"], performanceId = (string)row["performanceId"],
                attentionTargetId = (string)row["targets"][0]
            }), now);
        }
        inbox.AcceptFrame(JObject.FromObject(new {
            frameSeq = frame + 49,
            mouth = new { a = vowels[0], i = vowels[1], u = vowels[2], e = vowels[3], o = vowels[4], open = vowels.Sum() }
        }), now);
        player.Tick(inbox, now, .025f);
        if (player.FrameSequence != frame + 49 || frame >= 0 && (player.PlaySeq != 1 || player.ClipMs != now))
            throw new InvalidDataException("Missed production frame " + frame);
        return JObject.FromObject(new {
            frame, clipMs = player.ClipMs, playSeq = player.PlaySeq, contact = player.Contact,
            priority = player.GazePriority, feetMm = player.FootSlipMm, wristErrorMm = player.WristErrorMm
        });
    }

    public void Dispose() => player.Dispose();
}
