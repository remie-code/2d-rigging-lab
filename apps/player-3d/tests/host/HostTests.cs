using System;
using System.IO;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Output;
using RiggingLab.Stage3D.Runtime;
using RiggingLab.Stage3D.Transport;

static partial class HostTests
{
    static StageTransport Wire => StageTransport.Current;
    static StageSender Sender => StageSender.Current;
    static void Check(bool ok, [System.Runtime.CompilerServices.CallerLineNumber] int line = 0)
    { if (!ok) throw new Exception("Host assertion failed at line " + line); }

    static JObject Reply(string type, int? seq)
    {
        var message = Wire.Replies.Dequeue();
        Check((string)message["type"] == type && (int?)message["replyTo"] == seq);
        return message;
    }

    static void Command(StageHost host, string type, int seq, object fields)
    {
        var message = JObject.FromObject(fields);
        message["type"] = type;
        message["seq"] = seq;
        Wire.Requests.Enqueue(message);
        host.Update(.016f);
    }

    static void Configure(StageHost host, string path = "model")
    {
        Command(host, "configure", 1, new {
            frame = new { logicalWidth = 1080, logicalHeight = 1920, pixelWidth = 1080, pixelHeight = 1920 },
            view = new { coordinateSpace = StageView.Space, zoomScale = 1, pan = new { x = 0, y = 0 } },
            revision = 1, senderName = "test", manifestPath = path, previewVisible = true
        });
        if (path != "missing")
        {
            var ready = Reply("ready", 1);
            Check(!(bool)ready["enabled"] && Sender.State == StageSenderState.Off);
            Check((bool)ready["supportsHandTracking"] && (bool)ready["supportsMotionMirror"] &&
                (bool)ready["supportsTrackedStance"]);
            Check((bool)ready["supportsAutonomousV1"]);
            Check((bool)ready["supportsGazeEpoch"]);
        }
    }

    static void Expressions()
    {
        void Near(float a, float b) => Check(Math.Abs(a - b) < 1e-5f);
        var both = ExpressionResponse.Compose(1, .6f, .2f, .25f, .4f, .5f);
        Near(both.startled, .375f);
        Near(both.wrySmile, .225f);
        Near(both.mouthFlat, .1875f);
        var blink = ExpressionResponse.Compose(.7f, .1f, 1, 0, 0, 0);
        Near(blink.startled + blink.wrySmile, 0);
        Near(blink.mouthFlat, .7f);
        var laugh = ExpressionResponse.Compose(1, 0, 0, 1, 0, 1);
        Near(laugh.startled + laugh.mouthFlat, 0);
        var speech = ExpressionResponse.Compose(.3f, .5f, 0, 0, 1.00001f, 0);
        Near(speech.startled, .3f);
        Near(speech.wrySmile, .5f);
        Near(speech.mouthFlat, 0);
    }

    static void Autonomous()
    {
        var idle = new AutonomousIdle(new Random(42));
        int peaks = 0;
        float yaw = 0;
        for (int t = 0; t < 15000; t += 10)
        {
            idle.Advance(t);
            Check(idle.Blink >= 0 && idle.Blink <= 1 && Math.Abs(idle.Yaw) <= 1.6f && Math.Abs(idle.Pitch) <= .8f);
            if (idle.Blink == 1) peaks++;
            yaw = Math.Max(yaw, Math.Abs(idle.Yaw));
        }
        Check(peaks >= 4 && yaw > .1f);
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            Command(host, "autonomousActivate", 2, new {
                approval = new { root = "assets", speech = new[] { "talk" }, neutral = Array.Empty<string>() }, final = false
            });
            Check(!(bool)Reply("autonomousActivated", 2)["final"]);
            Command(host, "autonomousActivate", 3, new {
                approval = new { root = "assets", speech = Array.Empty<string>(), neutral = new[] { "hold", "wave" } }, final = true
            });
            Check((bool)Reply("autonomousActivated", 3)["final"]);
            void Frame(int seq) => Wire.Autonomous.AcceptFrame(JObject.FromObject(new {
                frameSeq = seq, mouth = new { a = .7f, i = 0, u = 0, e = 0, o = 0, open = .7f },
                neutral = new { owner = 1, generation = 0, selectionSeq = 1, poseId = "hold", gestureId = "wave" }
            }), Wire.NowMs);
            void Event(string op, int sectionIndex) => Wire.Autonomous.AcceptEvent(JObject.FromObject(new {
                owner = 1, generation = 0, sectionIndex, op, clipId = "talk"
            }), Wire.NowMs);
            Event("begin", 0);
            Event("play", 0);
            Event("cancel", 0);
            Frame(1);
            host.Update(.016f);
            Check(AutonomousDriver.Speech == null && AutonomousDriver.A == .7f && AutonomousDriver.Pose == "hold");
            Check((string)Reply("autonomousGestureStarted", null)["gestureId"] == "wave");
            Event("begin", 1);
            Event("play", 1);
            Event("end", 1);
            Wire.NowMs = 200;
            Frame(2);
            host.Update(.016f);
            Check(Wire.Replies.Count == 0 && AutonomousDriver.Gesture == null && AutonomousDriver.Speech == "talk");
            Check(AutonomousDriver.PlaySeq == 2 && AutonomousDriver.ClipMs == 200 + 75);
            Wire.NowMs = 320;
            host.Update(.016f);
            Check(AutonomousDriver.Gesture == null && AutonomousDriver.Speech == null && AutonomousDriver.Pose == "hold");
            Wire.NowMs = 500;
            host.Update(.016f);
            Check(AutonomousDriver.A == 0 && AutonomousDriver.Pose == null);
            Frame(3);
            host.Update(.016f);
            Check(AutonomousDriver.Gesture == null && AutonomousDriver.Pose == "hold" && Wire.Replies.Count == 0);
            // Initial entry after settling starts at zero. Replaying the same ID is a new edge.
            Wire.NowMs = 760;
            host.Update(.016f);
            Wire.NowMs = 2000;
            Event("begin", 2);
            Event("play", 2);
            host.Update(.016f);
            Check(AutonomousDriver.PlaySeq == 3 && AutonomousDriver.ClipMs == 0);
            Wire.NowMs = 2040;
            Event("begin", 3);
            Event("play", 3);
            host.Update(.016f);
            Check(AutonomousDriver.PlaySeq == 4 && AutonomousDriver.ClipMs == 75);
            Wire.NowMs = 2080;
            Event("play", 3);
            host.Update(.016f);
            Check(AutonomousDriver.PlaySeq == 4 && AutonomousDriver.ClipMs == 115);
            Event("begin", 4);
            host.Update(.016f);
            Check(AutonomousDriver.PlaySeq == 0);
            Wire.NowMs = 2100;
            Event("play", 4);
            host.Update(.016f);
            Check(AutonomousDriver.PlaySeq == 5 && AutonomousDriver.ClipMs == 75);
            Wire.NowMs = 2325;
            host.Update(.016f);
            Check(AutonomousDriver.PlaySeq == 0 && AutonomousDriver.Speech == null);
            Wire.Disconnected = true;
            host.Update(.016f);
            host.Update(.016f);
            Check(host.Exited && host.ExitCode != 0);
        }
        Check(AutonomousDriver.Disposed);
        Console.WriteLine("PASS autonomous idle, paged activation, events, neutral lifetime, expiry and disconnect");
    }

    static void Neutral()
    {
        using var host = new StageHost(Array.Empty<string>());
        Configure(host);
        Command(host, "autonomousActivate", 2, new {
            approval = new { root = "assets", speech = new[] { "talk" }, neutral = new[] { "hold", "wave" } }, final = true
        });
        Reply("autonomousActivated", 2);
        int frameSeq = 0;
        void Frame(int choice, int owner = 8, string gesture = "wave")
        {
            Wire.Autonomous.AcceptFrame(JObject.FromObject(new {
                frameSeq = ++frameSeq, mouth = new { a = .25f, i = 0, u = 0, e = 0, o = 0, open = .25f },
                neutral = new { owner, generation = 0, selectionSeq = choice, poseId = "hold", gestureId = gesture }
            }), Wire.NowMs);
        }
        void Step(int ms, int choice, int owner = 8, string gesture = "wave")
        {
            Wire.NowMs = ms;
            Frame(choice, owner, gesture);
            host.Update(.016f);
        }
        void Started(int choice, int owner)
        {
            var started = Reply("autonomousGestureStarted", null);
            Check((int)started["owner"] == owner && (int)started["selectionSeq"] == choice);
            Check((string)started["gestureId"] == "wave" && Wire.Replies.Count == 0);
        }
        Step(0, 1);
        Started(1, 8);
        Step(10, 1);
        Check(Wire.Replies.Count == 0 && AutonomousDriver.Gesture == "wave");
        Step(20, 2, 0);
        Started(2, 0);
        Step(30, 1);
        Check(Wire.Replies.Count == 0 && AutonomousDriver.Gesture == "wave");
        Step(40, 3, 0, null);
        Check(AutonomousDriver.Pose == "hold" && AutonomousDriver.Gesture == null);
        void Event(string op) => Wire.Autonomous.AcceptEvent(JObject.FromObject(new {
            owner = 9, generation = 1, sectionIndex = 0, op, clipId = "talk"
        }), Wire.NowMs);
        Event("begin");
        Event("play");
        Step(50, 4, 9);
        Check(AutonomousDriver.Speech == "talk" && AutonomousDriver.Gesture == null &&
            AutonomousDriver.Pose == null && AutonomousDriver.A == .25f && Wire.Replies.Count == 0);
        Event("cancel");
        Step(60, 4, 9);
        Check(AutonomousDriver.Speech == null && AutonomousDriver.Gesture == null &&
            AutonomousDriver.Pose == "hold" && Wire.Replies.Count == 0);
        Step(70, 5, 9);
        Started(5, 9);
        Step(380, 5, 9);
        Check(AutonomousDriver.Gesture == null && Wire.Replies.Count == 0);
        Step(390, 6, 9, "absent");
        Check(AutonomousDriver.Gesture == null && Wire.Replies.Count == 0);
        Frame(7);
        Frame(8, 0, null);
        host.Update(.016f);
        Check(AutonomousDriver.Gesture == null && Wire.Replies.Count == 0);
        Frame(9);
        Command(host, "stop", 3, new { });
        host.Update(.016f);
        Reply("stopped", 3);
        Check(Wire.Replies.Count == 0);
        Console.WriteLine("PASS neutral selection, standalone, same gesture, supersession, stop and speech arbitration");
    }

    static void Trace()
    {
        string path = Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".csv");
        using (var log = new AutonomousLogBuffer(path))
        {
            for (int i = 0; i < 7000; ++i) log.WriteLine(i + "," + new string('x', 360));
            log.Flush();
            Check(!File.Exists(path) && !File.Exists(path + ".partial"));
            log.WriteLine("last");
            AutonomousDriver.OnCompleteTrace = () => { Check(Wire.Replies.Count == 0); log.Complete(); };
            using var host = new StageHost(Array.Empty<string>());
            Configure(host);
            Command(host, "autonomousActivate", 2, new {
                approval = new { root = "assets", speech = Array.Empty<string>(), neutral = Array.Empty<string>() }, final = true
            });
            Reply("autonomousActivated", 2);
            Command(host, "stop", 3, new { });
            host.Update(.016f);
            Reply("stopped", 3);
            Check(host.Exited && host.ExitCode == 0 && !File.Exists(path + ".partial"));
            AutonomousDriver.OnCompleteTrace = null;
        }
        var data = File.ReadAllLines(path);
        Check(data.Length == 7001 && data[7000] == "last");
        for (int i = 0; i < 7000; ++i) Check(data[i] == i + "," + new string('x', 360));
        try { using var duplicate = new AutonomousLogBuffer(path); Check(false); }
        catch (IOException) { }
        File.Delete(path);
        using (var incomplete = new AutonomousLogBuffer(path)) incomplete.WriteLine("cancelled");
        Check(!File.Exists(path));
        bool rejected = false;
        try
        {
            using var excess = new AutonomousLogBuffer(path);
            var block = new string('a', 1024 * 1024);
            for (int i = 0; i < 17; ++i) excess.Write(block);
            excess.Complete();
        }
        catch (InvalidDataException) { rejected = true; }
        Check(rejected && !File.Exists(path) && !File.Exists(path + ".partial"));
        using (var interrupted = new AutonomousLogBuffer(path))
        {
            interrupted.WriteLine("test");
            // Another process claimed the staging path after activation.
            File.WriteAllText(path + ".partial", "reserved");
            AutonomousDriver.OnCompleteTrace = interrupted.Complete;
            using var host = new StageHost(Array.Empty<string>());
            Configure(host);
            Command(host, "autonomousActivate", 2, new {
                approval = new { root = "assets", speech = Array.Empty<string>(), neutral = Array.Empty<string>() }, final = true
            });
            Reply("autonomousActivated", 2);
            Command(host, "stop", 3, new { });
            host.Update(.016f);
            Reply("error", 3);
            Check(host.Exited && host.ExitCode != 0 && !File.Exists(path));
            Check(File.ReadAllText(path + ".partial") == "reserved");
            AutonomousDriver.OnCompleteTrace = null;
            File.Delete(path + ".partial");
        }
        Console.WriteLine("PASS isolated trace, 7001 rows before stopped, no partial, no overwrite, abort, overflow and save failure");
    }

    static void Main()
    {
        Expressions();
        Environment.SetEnvironmentVariable("STAGE_TEST_FRAME_TIMES", null);
        Environment.SetEnvironmentVariable("STAGE_TEST_CAPTURE_DIR", null);
        Autonomous();
        Neutral();
        Trace();
        AutonomousLifecycle();
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            host.Hide();
            Check(!(bool)Reply("previewState", null)["visible"] && !host.Visible);
            host.Update(1.25f);
            Check(StageMotion.LastDt == 1.25f && StageRenderer.Count == 2);
            Check(StageRenderer.Transfers == 0);
            Command(host, "preview", 2, new { visible = true });
            Check((bool)Reply("previewState", 2)["visible"] && host.Visible);
            host.EditView(new StageView(1, 4, 0));
            host.Update(.016f);
            var edit = Reply("viewChanged", null);
            host.EditView(new StageView(1, 9, 0));
            Command(host, "view", 3, new { view = edit["view"], revision = 2 });
            Check((int)Reply("viewState", 3)["revision"] == 2);
            var next = Reply("viewChanged", null);
            Check((int)next["baseRevision"] == 2 && (int)next["view"]["pan"]["x"] == 9);

            Command(host, "output", 4, new { enabled = true });
            Check(Wire.Replies.Count == 0);
            Sender.State = StageSenderState.Failed;
            host.Update(.016f);
            Check((string)Reply("error", 4)["code"] == "OUTPUT_CONFLICT" && host.Visible);
            Command(host, "output", 5, new { enabled = true });
            Sender.State = StageSenderState.Active;
            host.Update(.016f);
            Check((string)Reply("outputState", 5)["senderName"] == "test");
            Command(host, "output", 6, new { enabled = false });
            int transfers = StageRenderer.Transfers;
            host.Update(.016f);
            Check(Wire.Replies.Count == 0 && Sender.State == StageSenderState.Stopping &&
                transfers > 0 && StageRenderer.Transfers == transfers);
            Sender.State = StageSenderState.Off;
            host.Update(.016f);
            Check(!(bool)Reply("outputState", 6)["enabled"]);
            Command(host, "frame", 7, new { frame = new { logicalWidth = 1620, logicalHeight = 1920, pixelWidth = 1080, pixelHeight = 1280 } });
            Reply("frameState", 7);
            Check(host.Output.height == 1280);
            Command(host, "stop", 8, new { });
            host.Update(.016f);
            Reply("stopped", 8);
            Check(host.Exited && host.ExitCode == 0);
        }
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            Command(host, "output", 2, new { enabled = true });
            Wire.Disconnected = true;
            host.Update(.016f);
            Check(!host.Exited && Sender.State == StageSenderState.Stopping);
            Sender.State = StageSenderState.Off;
            host.Update(.016f);
            Check(host.Exited && host.ExitCode != 0 && Wire.Replies.Count == 0);
        }
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            Command(host, "output", 2, new { enabled = true });
            Sender.Error = "OUTPUT_RELEASE_FAILED";
            Sender.State = StageSenderState.Failed;
            host.Update(.016f);
            Check(Wire.Replies.Count == 0);
            host.Update(.016f);
            Check((string)Reply("error", null)["code"] == "OUTPUT_FAILED");
            Check(host.Exited && host.ExitCode != 0 && Wire.Replies.Count == 0);
        }
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            Command(host, "ping", 2, new { });
            Reply("pong", 2);
            Command(host, "output", 3, new { enabled = true });
            Sender.State = StageSenderState.Active;
            host.Update(.016f);
            Reply("outputState", 3);
            StageRenderer.FailRender = true;
            host.Update(.016f);
            StageRenderer.FailRender = false;
            Check(Wire.Replies.Count == 0);
            Check(!host.Visible && Sender.State == StageSenderState.Stopping);
            Wire.NowMs = 2001;
            host.Update(.016f);
            Check((string)Reply("error", null)["code"] == "RUNTIME_FAILED");
            Check(Debug.LastException is TimeoutException && host.Exited && host.ExitCode == 1 && Wire.Replies.Count == 0);
        }
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            Command(host, "output", 2, new { enabled = true });
            host.PreviewFailed(new Exception("Preview fault"));
            host.Update(.016f);
            Check(Wire.Replies.Count == 0);
            Check(!host.Visible && Sender.State == StageSenderState.Stopping);
            Sender.State = StageSenderState.Off;
            host.Update(.016f);
            Check((string)Reply("error", null)["code"] == "RUNTIME_FAILED");
            Check(host.Exited && host.ExitCode == 1 && Wire.Replies.Count == 0);
        }
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host, "missing");
            host.Update(.016f);
            Check((string)Reply("error", 1)["code"] == "MODEL_MISSING");
            Check(host.Exited && !host.Visible);
        }
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Wire.Disconnected = true;
            host.Update(.016f);
            Check(host.Exited && host.ExitCode == 1 && Wire.Replies.Count == 0);
        }
        var senderFault = new IOException("Sender disposal fault");
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            Sender.OnDispose = () =>
            {
                Check(!Wire.Disposed);
                throw senderFault;
            };
        }
        Check(ReferenceEquals(Debug.LastException, senderFault) && Wire.Disposed);
        CheckPendingTransfer();
        CheckTimings();
        Console.WriteLine("PASS controls, hidden rendering, output, faults, disconnect, sender disposal failure, missing model and QPC");
    }

    static void CheckPendingTransfer()
    {
        foreach (string outcome in new[] { "released", "failed", "timeout", "disconnect" })
        {
            using (var host = new StageHost(Array.Empty<string>()))
            {
                Configure(host);
                Command(host, "output", 2, new { enabled = true });
                Sender.State = StageSenderState.Active;
                host.Update(.016f);
                Reply("outputState", 2);
                // A pending model transfer keeps the sender active and the host responsive.
                Wire.NowMs = 10000;
                Command(host, "ping", 3, new { });
                Reply("pong", 3);
                Command(host, "preview", 4, new { visible = false });
                Check(!(bool)Reply("previewState", 4)["visible"]);
                Command(host, "output", 5, new { enabled = false });
                Wire.NowMs = 11999;
                Wire.Disconnected = outcome == "disconnect";
                host.Update(.016f);
                Check(!host.Exited && Wire.Replies.Count == 0 && Sender.State == StageSenderState.Stopping);
                if (outcome == "released")
                {
                    Sender.State = StageSenderState.Off;
                    host.Update(.016f);
                    Check(!(bool)Reply("outputState", 5)["enabled"] && !Sender.Unconfirmed);
                }
                else
                {
                    if (outcome == "failed")
                    {
                        Sender.Error = "OUTPUT_FAILED";
                        Sender.State = StageSenderState.Failed;
                        host.Update(.016f);
                    }
                    Wire.NowMs = 12001;
                    host.Update(.016f);
                    Check(host.Exited && host.ExitCode != 0);
                    if (!Wire.Disconnected)
                        Check((string)Reply("error", outcome == "failed" ? (int?)null : 5)["code"] == "OUTPUT_FAILED");
                    Check(Wire.Replies.Count == 0 && Sender.Unconfirmed == (outcome != "failed"));
                }
            }
            Check(StageRenderer.Disposed == (outcome == "released" || outcome == "failed"));
        }
    }

    static void CheckTimings()
    {
        string path = Path.Combine(AppContext.BaseDirectory, Guid.NewGuid().ToString("N"));
        Environment.SetEnvironmentVariable("STAGE_TEST_FRAME_TIMES", "relative.csv");
        try { using var bad = new StageEvidence(); throw new Exception("Accepted relative path"); }
        catch (InvalidDataException) { }
        Environment.SetEnvironmentVariable("STAGE_TEST_FRAME_TIMES", path);
        using (var host = new StageHost(Array.Empty<string>()))
        {
            Configure(host);
            Command(host, "output", 2, new { enabled = true });
            host.Hide();
            Sender.State = StageSenderState.Active;
            host.Update(.016f);
            Sender.State = StageSenderState.Off;
        }
        try { using var bad = new StageEvidence(); throw new Exception("Overwrote evidence"); }
        catch (IOException) { }
        string[] lines = File.ReadAllLines(path + "." + System.Diagnostics.Process.GetCurrentProcess().Id + ".render.csv");
        Check(lines.Length == 4 && lines[0] == "qpcTicks,qpcFrequency,outputActive,pixelWidth,pixelHeight,previewVisible");
        string[] first = lines[1].Split(','), last = lines[3].Split(',');
        Check(long.Parse(last[0]) > long.Parse(first[0]) && long.Parse(first[1]) > 0 && first[1] == last[1]);
        Check(lines[1].EndsWith(",0,1080,1920,1") && lines[3].EndsWith(",1,1080,1920,0"));
    }
}
