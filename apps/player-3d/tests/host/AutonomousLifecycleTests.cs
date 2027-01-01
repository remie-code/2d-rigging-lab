using System;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Output;
using RiggingLab.Stage3D.Runtime;

static partial class HostTests
{
    static void AutonomousLifecycle()
    {
        void Activate(StageHost host, string clip, bool final = true)
        {
            Configure(host);
            Command(host, "autonomousActivate", 2, new {
                approval = new { root = "assets", speech = new[] { clip }, neutral = new[] { "hold", "wave" } }, final
            });
            Check((bool)Reply("autonomousActivated", 2)["final"] == final);
        }
        void Frame(int seq)
        {
            Wire.Autonomous.AcceptFrame(JObject.FromObject(new {
                frameSeq = seq, mouth = new { a = .8, i = 0, u = 0, e = 0, o = 0, open = .8 },
                neutral = new { owner = 3, generation = 1, selectionSeq = seq, poseId = "hold", gestureId = "wave" },
                gaze = new { x = .7, y = .2, strength = 1, epoch = 4 }
            }), Wire.NowMs);
        }
        void Play(string clip, int section)
        {
            foreach (var op in new[] { "begin", "play" })
                Wire.Autonomous.AcceptEvent(JObject.FromObject(new {
                    owner = 3, generation = 1, sectionIndex = section, op, clipId = clip
                }), Wire.NowMs);
        }
        // A dropped multi-page activation must not carry an approved ID into another child.
        using (var partial = new StageHost(Array.Empty<string>()))
        {
            Activate(partial, "partial", false);
            Wire.Disconnected = true;
            partial.Update(.016f);
            Check(partial.Exited && partial.ExitCode != 0 && Sender.Sends == 0 && Wire.Replies.Count == 0);
        }
        foreach (string reason in new[] { "switch", "disconnect", "starting", "timeout", "release-failed" })
        {
            bool saved = false;
            AutonomousDriver.OnCompleteTrace = () => saved = true;
            using (var old = new StageHost(Array.Empty<string>()))
            {
                Activate(old, "old");
                Frame(80);
                Command(old, "output", 3, new { enabled = true });
                Reply("autonomousGestureStarted", null);
                Check(AutonomousDriver.Pose == "hold" && AutonomousDriver.Gesture == "wave");
                if (reason != "starting")
                {
                    Sender.State = StageSenderState.Active;
                    Play("old", 80);
                    old.Update(.016f);
                    Check((bool)Reply("outputState", 3)["enabled"] && AutonomousDriver.Speech == "old");
                }
                Check(Sender.LastSequence == 80 && AutonomousDriver.HasGaze && AutonomousDriver.A == .8f);
                int sends = Sender.Sends;
                if (reason == "switch")
                {
                    Command(old, "output", 4, new { enabled = false });
                    Wire.NowMs = 251;
                    old.Update(.016f);
                    Check(Wire.Replies.Count == 0 && Sender.State == StageSenderState.Stopping);
                    Check(AutonomousDriver.A == 0 && !AutonomousDriver.HasGaze);
                    Sender.State = StageSenderState.Off;
                    old.Update(.016f);
                    Check(!(bool)Reply("outputState", 4)["enabled"]);
                }
                // A frame was accepted before the teardown but not yet rendered.
                Frame(81);
                int applied = AutonomousDriver.Applied;
                int rendered = StageRenderer.Count;
                if (reason == "switch" || reason == "release-failed") Command(old, "stop", 5, new { });
                else
                {
                    Wire.Disconnected = true;
                    old.Update(.016f);
                }
                Check(!old.Exited && Wire.Replies.Count == 0 && !saved);
                if (reason == "timeout") Wire.NowMs = 2001;
                else if (reason == "release-failed")
                {
                    Sender.State = StageSenderState.Failed;
                    Sender.Error = "OUTPUT_RELEASE_FAILED";
                }
                else Sender.State = StageSenderState.Off;
                old.Update(.016f);
                Check(old.Exited && !old.Visible && (old.ExitCode == 0) == (reason == "switch"));
                if (reason == "switch") Reply("stopped", 5);
                if (reason == "release-failed") Check((string)Reply("error", 5)["code"] == "OUTPUT_FAILED");
                Check(Wire.Replies.Count == 0 && Sender.Unconfirmed == (reason == "timeout"));
                Check(saved == (reason == "switch") && Sender.Sends == sends &&
                    AutonomousDriver.Applied == applied && StageRenderer.Count == rendered);
            }
            Check(AutonomousDriver.Disposed && Wire.Disposed);
            Check(StageRenderer.Disposed == (reason != "release-failed" && reason != "timeout"));
            AutonomousDriver.OnCompleteTrace = null;
            using var replacement = new StageHost(Array.Empty<string>());
            Activate(replacement, "new");
            Check(AutonomousDriver.Applied == 1 && AutonomousDriver.A == 0 && !AutonomousDriver.HasGaze &&
                AutonomousDriver.PlaySeq == 0 && AutonomousDriver.Pose == null && AutonomousDriver.Gesture == null);
            Play("partial", 0);
            replacement.Update(.016f);
            Check(AutonomousDriver.Speech == null);
            Play("old", 1);
            replacement.Update(.016f);
            Check(AutonomousDriver.Speech == null);
            Frame(1);
            Play("new", 2);
            replacement.Update(.016f);
            Check(AutonomousDriver.Speech == "new" && AutonomousDriver.ClipMs == 0 && AutonomousDriver.A == .8f);
            Check(Wire.Replies.Count == 0 && Sender.Sends == 0);
        }
        Console.WriteLine("PASS autonomous teardown, incomplete approval, release, loss, timeout and independent replacement");
    }
}
