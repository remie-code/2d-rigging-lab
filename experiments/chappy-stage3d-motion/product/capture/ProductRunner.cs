using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Runtime;
using UnityEngine;

// Editor-only adapter in the same assembly as the production player sources.
public sealed class ProductRunner : IDisposable
{
    readonly StageAutonomous runner = new StageAutonomous(42);
    readonly StageAutonomousInbox inbox = new StageAutonomousInbox();
    readonly Dictionary<int, JToken> takes;

    public string Probe => FormattableString.Invariant(
        $"{runner.PlaySeq},{runner.ClipMs:R},{runner.Contact:R},{runner.FootSlipMm:R},{runner.WristErrorMm:R}");

    public ProductRunner(string root, string catalog, StageModel model, StageBindings bindings, Transform actor)
    {
        takes = JArray.Parse(File.ReadAllText(catalog)).ToDictionary(row => (int)row["id"]);
        using var hash = SHA256.Create();
        string Digest(string folder, string id)
        {
            var bytes = File.ReadAllBytes(Path.Combine(root, folder, id + ".json"));
            return BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        }
        var ids = new[] { 10, 11, 19, 34, 45, 47 }.Select(t => (string)takes[t]["clipId"]).ToArray();
        var approval = JObject.FromObject(new {
            root, speech = ids.Select(id => new { id, sha256 = Digest("speech", id) }),
            neutral = Array.Empty<object>(), profileSha256 = Digest("profiles", model.sha256)
        });
        var motion = new StageMotion(actor, bindings, model.motion);
        var capabilities = runner.Activate(approval, true, model, bindings, actor, motion);
        if (ids.Except(capabilities["speechIds"].Values<string>()).Any() ||
            !(bool)capabilities["legs"] || !(bool)capabilities["chinRight"] || !(bool)capabilities["fingers"])
            throw new InvalidDataException("Required player capabilities missing: " + capabilities);
    }

    public void Tick(int frame, int section, int take, float[] vowels)
    {
        double now = frame * 1000.0 / 30;
        if (take != 0)
        {
            var row = takes[take];
            inbox.AcceptEvent(JObject.FromObject(new {
                owner = 1, generation = 1, sectionIndex = section - 1, op = "begin"
            }), now);
            inbox.AcceptEvent(JObject.FromObject(new {
                owner = 1, generation = 1, sectionIndex = section - 1, op = "play",
                performanceId = (string)row["performanceId"], attentionTargetId = (string)row["targets"][0],
                clipId = (string)row["clipId"]
            }), now);
        }
        inbox.AcceptFrame(JObject.FromObject(new {
            frameSeq = frame + 37,
            mouth = new { a = vowels[0], i = vowels[1], u = vowels[2], e = vowels[3], o = vowels[4], open = vowels.Sum() }
        }), now);
        runner.Tick(inbox, now, 1f / 30);
        if (runner.FrameSequence != frame + 37 || take != 0 && runner.PlaySeq != section)
            throw new InvalidDataException("Unapplied event or frame at " + frame);
    }

    public void Dispose() => runner.Dispose();
}
