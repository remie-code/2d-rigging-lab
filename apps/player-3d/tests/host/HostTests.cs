using System;
using System.IO;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Output;
using RiggingLab.Stage3D.Runtime;
using RiggingLab.Stage3D.Transport;

static class HostTests
{
    static StageTransport Wire => StageTransport.Current;
    static StageSender Sender => StageSender.Current;
    static void Check(bool ok) { if (!ok) throw new Exception("Host assertion failed"); }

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
            Check((bool)ready["supportsHandTracking"] && (bool)ready["supportsMotionMirror"]);
        }
    }

    static void Main()
    {
        Environment.SetEnvironmentVariable("STAGE_TEST_FRAME_TIMES", null);
        Environment.SetEnvironmentVariable("STAGE_TEST_CAPTURE_DIR", null);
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
