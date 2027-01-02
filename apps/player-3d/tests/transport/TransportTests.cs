using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.Serialization;
using System.Text;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Transport;
using RiggingLab.Stage3D.Input;

static class TransportTests
{
    const string Session = "synthetic-session";
    const string Token = "synthetic-authentication";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static int rejected;

    static void Check(bool ok, string reason)
    {
        if (!ok) throw new Exception(reason);
    }

    static JObject Request(string type, int seq) => new JObject {
        ["type"] = type, ["v"] = 1, ["seq"] = seq, ["session"] = Session
    };

    static JObject Configure()
    {
        var message = Request("configure", 1);
        message["manifestPath"] = @"C:\synthetic\合成\model.stage3d.json";
        message["modelId"] = "synthetic-model";
        message["sha256"] = new string('a', 64);
        message["senderName"] = "RiggingLab-Stage-test-transport";
        message["previewVisible"] = false;
        message["revision"] = 0;
        message["frame"] = new JObject {
            ["logicalWidth"] = 1080, ["logicalHeight"] = 1920, ["pixelWidth"] = 720, ["pixelHeight"] = 1280
        };
        message["view"] = new JObject {
            ["coordinateSpace"] = "stage-frame-center-v2", ["zoomScale"] = 1,
            ["pan"] = new JObject { ["x"] = -0.25, ["y"] = 1 }
        };
        return message;
    }

    static JObject Input(int seq)
    {
        var m = Request("input", seq);
        m["sampleSeq"] = seq;
        m["observedMs"] = seq * 10;
        m["ageMs"] = 0;
        m["tracked"] = true;
        if (seq == 5)
        {
            m["motionMirror"] = true;
            m["trackedStance"] = false;
            m["blinkCalibration"] = new JObject {
                ["leftMin"] = .01, ["leftMax"] = .95, ["rightMin"] = .03, ["rightMax"] = .8
            };
        }
        var calibration = new JObject { ["revision"] = seq, ["valid"] = true };
        foreach (var key in new[] { "headDeg", "positionM", "leftEyeDeg", "rightEyeDeg" })
        {
            m[key] = new JObject { ["x"] = 1, ["y"] = 2, ["z"] = 0 };
            calibration[key] = m[key];
        }
        m["calibration"] = calibration;
        var names = new[] { "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "eyeBlink_L", "eyeBlink_R",
            "mouthSmile_L", "mouthSmile_R", "mouthStretch_L", "mouthStretch_R", "mouthLowerDown_L",
            "mouthLowerDown_R", "mouthUpperUp_L", "mouthUpperUp_R" };
        m["weights"] = new JArray(names.Select(n => new JObject { ["name"] = n, ["value"] = 0.4 }));
        return m;
    }

    static string Line(JObject message) => message.ToString(Formatting.None) + "\n";

    sealed class Connection : IDisposable
    {
        readonly TcpClient peer;
        readonly StreamReader reader;
        readonly NetworkStream socket;
        int expectedSeq;
        public readonly StageTransport child;

        public Connection(Action timeout = null)
        {
            var server = new TcpListener(IPAddress.Loopback, 0);
            server.Start();
            try
            {
                string port = ((IPEndPoint)server.LocalEndpoint).Port.ToString();
                child = new StageTransport(new[] { "-stagePort", port, "-stageSession", Session }, timeout);
                peer = server.AcceptTcpClient();
                peer.NoDelay = true;
                peer.ReceiveTimeout = 3000;
                socket = peer.GetStream();
                reader = new StreamReader(socket, Utf8);
                Check((string)Receive("hello")["token"] == Token, "hello token");
            }
            finally { server.Stop(); }
        }

        public void Write(byte[] data) => socket.Write(data, 0, data.Length);
        public void Send(string text) => Write(Utf8.GetBytes(text));

        public JObject Receive(string type, int reply = 0)
        {
            var result = JObject.Parse(reader.ReadLine() ?? throw new EndOfStreamException());
            Check((int)result["v"] == 1 && (string)result["session"] == Session &&
                (int)result["seq"] == ++expectedSeq && (string)result["type"] == type, "response envelope " + type);
            Check(reply == 0 ? result["replyTo"] == null : (int)result["replyTo"] == reply, "replyTo");
            return result;
        }

        public JObject Control(string type)
        {
            JObject command = null;
            Check(SpinWait.SpinUntil(() => child.TryRead(out command), 3000), "control timeout " + type);
            Check((string)command["type"] == type, "control ordering");
            return command;
        }

        public void Ready()
        {
            var data = Utf8.GetBytes(Line(Configure()));
            int split = Array.IndexOf(data, (byte)0xe5) + 1; // Inside the first Japanese character.
            Check(split > 0, "split position");
            Write(data.Take(split).ToArray());
            Check(!child.TryRead(out _), "incomplete message");
            Write(data.Skip(split).ToArray());
            Check(JToken.DeepEquals(Control("configure"), Configure()), "UTF-8 configure");
            child.Send(new JObject { ["type"] = "ready", ["replyTo"] = 1, ["enabled"] = false });
            Receive("ready", 1);
        }

        public void CheckClosed()
        {
            Check(SpinWait.SpinUntil(() => child.Disconnected, 3000), "disconnect timeout");
            Check(!child.TryRead(out _), "control after disconnect");
        }

        public void Eof()
        {
            peer.Close();
            CheckClosed();
        }

        public void Dispose()
        {
            child.Dispose();
            reader.Dispose();
            peer.Dispose();
        }
    }

    static void RoundTrip()
    {
        using var c = new Connection();
        c.Ready();
        var preview = Request("preview", 2);
        preview["visible"] = true;
        c.Send(Line(preview) + Line(Input(3)) + Line(Request("ping", 4)) + Line(Input(5)));
        c.Receive("inputAck", 3);
        c.Receive("inputAck", 5);
        var input = c.child.ReadInput();
        Check(input.IsNewSample && input.Sample.SampleSeq == 5 && input.Sample.MotionMirror && !input.Sample.TrackedStance &&
            input.Sample.Calibration.Revision == 5 &&
            input.ReceivedMs >= 0 && input.ReceivedMs <= c.child.NowMs, "latest input and calibration");
        Check(!c.child.ReadInput().IsNewSample, "duplicate input");
        var eyes = input.Sample.BlinkCalibration;
        Check(eyes.LeftMin == .01f && eyes.LeftMax == .95f && eyes.RightMin == .03f && eyes.RightMax == .8f,
            "asymmetric blink calibration with motion mirror");
        c.Control("preview");
        Check((int)c.Control("ping")["seq"] == 4, "main-thread heartbeat");
        c.child.Send(new JObject { ["type"] = "pong", ["replyTo"] = 4 });
        c.Receive("pong", 4);

        var view = Request("view", 6);
        view["revision"] = 1;
        view["view"] = Configure()["view"];
        var frame = Request("frame", 7);
        frame["frame"] = Configure()["frame"];
        var output = Request("output", 8);
        output["enabled"] = false;
        c.Send(Line(view) + Line(frame) + Line(output));
        c.Control("view");
        c.Control("frame");
        c.Control("output");
        string ping = Line(Request("ping", 9));
        c.Send(ping.PadLeft(StageWire.MaxBytes + 1));
        c.Control("ping");
        c.child.Send(new JObject { ["type"] = "pong", ["replyTo"] = 9 });
        c.Receive("pong", 9);
        c.Send(Line(Request("stop", 10)));
        c.Control("stop");
        c.child.Send(new JObject { ["type"] = "stopped", ["replyTo"] = 10 });
        c.child.Dispose();
        c.Receive("stopped", 10);
    }

    static void Reject(Action<Connection> send, string code = "IPC_INVALID", bool ready = false)
    {
        using var c = new Connection();
        if (ready) c.Ready();
        send(c);
        var error = c.Receive("error");
        Check((string)error["code"] == code && (string)error["message"] == code &&
            !Line(error).Contains(Token) && error.Count == 6, "unexpected error or raw data");
        c.CheckClosed();
        rejected++;
    }

    static void InputWithoutRender()
    {
        using var c = new Connection();
        c.Ready();
        for (int seq = 2; seq <= 101; seq++)
        {
            c.Send(Line(Input(seq)));
            c.Receive("inputAck", seq);
        }
        var frame = c.child.ReadInput();
        Check(frame.IsNewSample && frame.Sample.SampleSeq == 101 && frame.Sample.Calibration.Revision == 101,
            "latest input after 100 ACKs");
        Check(frame.Sample.TrackedStance, "legacy input did not enable tracked stance by default");
        var eyes = frame.Sample.BlinkCalibration;
        Check(eyes.LeftMin == 0 && eyes.LeftMax == 1 && eyes.RightMin == 0 && eyes.RightMax == 1,
            "legacy input did not reset blink calibration");
        foreach (JToken value in new JToken[] { double.NaN, double.PositiveInfinity, new string('a', StageWire.MaxBytes) })
        {
            try { c.child.Send(new JObject { ["type"] = "test", ["invalid"] = value }); }
            catch (InvalidDataException) { rejected++; continue; }
            throw new Exception("Bad outbound message accepted");
        }
        c.Send(Line(Request("ping", 102)));
        Check((int)c.Control("ping")["seq"] == 102, "heartbeat must wait for a render tick");
    }

    static void HandRoundTrip()
    {
        using var c = new Connection();
        c.Ready();
        JObject Hand(int wire, long generation, long seq, long age = 0, bool mirror = false)
        {
            JObject Side() => new JObject {
                ["arm"] = new JArray(Enumerable.Repeat(JValue.CreateNull(), 3)),
                ["hand"] = new JArray(Enumerable.Repeat(JValue.CreateNull(), 21)),
                ["held"] = false, ["lastDetectedUs"] = null
            };
            var m = Request("handInput", wire);
            m["observation"] = new JObject {
                ["version"] = 1, ["generation"] = generation, ["seq"] = seq,
                ["captureUs"] = StageTransport.CounterUs(), ["ageUs"] = age, ["width"] = 640, ["height"] = 480,
                ["left"] = Side(), ["right"] = Side()
            };
            var observation = m["observation"];
            var left = observation["left"];
            left["arm"][2] = new JObject { ["x"] = 86, ["y"] = 120, ["score"] = .85 };
            left["hand"][0] = new JObject { ["x"] = 85, ["y"] = 121, ["score"] = 1.2 };
            left["held"] = mirror;
            left["lastDetectedUs"] = (long)observation["captureUs"] - (mirror ? 30000 : 0);
            m["motionMirror"] = mirror;
            return m;
        }
        void Ack(int wire, long generation, long seq)
        {
            var msg = c.Receive("handAck", wire);
            var ack = (JObject)msg["ack"];
            Check(msg.Count == 6 && ack.Count == 2 && (long)ack["generation"] == generation &&
                (long)ack["seq"] == seq, "independent hand ACK");
        }
        var first = Hand(2, 1, 100);
        c.Send(Line(first) + Line(Input(3)));
        Ack(2, 1, 100);
        c.Receive("inputAck", 3);
        var frame = c.child.ReadHands();
        Check(frame.State == HandInputState.Fresh && frame.IsNewSample && !c.child.ReadHands().IsNewSample,
            "fresh and consumed");
        var firstSide = frame.Observation.Left;
        Check(!firstSide.Held && firstSide.LastDetectedUs == frame.Observation.CaptureUs &&
            firstSide.Arm[2].Value.X == 86 && firstSide.Hand[0].Value.Y == 121 &&
            firstSide.Hand[0].Value.Score == 1.2, "fresh point coordinates and scores");
        var delayed = Line(Hand(4, 1, 101));
        c.Send(delayed.Substring(0, delayed.Length - 1));
        Thread.Sleep(140);
        c.Send("\n");
        Ack(4, 1, 101);
        Check(c.child.ReadHands().State == HandInputState.Stale, "QPC includes fragmented delivery");
        var stop = Request("handStop", 5);
        stop["generation"] = 1;
        c.Send(Line(stop) + Line(Hand(6, 1, 102)));
        Ack(6, 1, 102);
        Check(c.child.ReadHands().State == HandInputState.Stopped, "retired generation");
        var oldStop = Request("handStop", 8);
        oldStop["generation"] = 1;
        c.Send(Line(Hand(7, 2, 1, 120001, true)) + Line(oldStop) + Line(Input(9)));
        Ack(7, 2, 1);
        c.Receive("inputAck", 9);
        frame = c.child.ReadHands();
        Check(frame.MotionMirror && frame.State == HandInputState.Stale && frame.Observation.Generation == 2,
            "age lower bound and old stop");
        var invalid = Hand(10, 3, 1);
        invalid["observation"]["left"]["held"] = true;
        var badStop = Request("handStop", 11);
        badStop["generation"] = "2";
        var future = Hand(12, 3, 1);
        future["observation"]["captureUs"] = StageTransport.CounterUs() + 10000000;
        c.Send(Line(invalid) + Line(badStop) + Line(future) + Line(Input(13)));
        c.Receive("inputAck", 13);
        Check(c.child.ReadHands().Observation.Generation == 2 && c.child.ReadInput().Sample.SampleSeq == 13,
            "bad hand payload must not replace input or interrupt face");
        c.Send(Line(Hand(14, 2, 2, 0, true)) + Line(Hand(15, 2, 1, 0, true)));
        Ack(14, 2, 2);
        Ack(15, 2, 1);
        frame = c.child.ReadHands();
        Check(frame.Observation.Seq == 2 && frame.State == HandInputState.Fresh && !c.child.TryRead(out _),
            "hand recovery, order and no control backlog");
        Check(frame.MotionMirror && frame.Observation.Left.Held &&
            frame.Observation.Left.LastDetectedUs == frame.Observation.CaptureUs - 30000 &&
            frame.Observation.Left.Hand[0].Value.X == 85 && frame.Observation.Left.Arm[2].Value.Y == 120,
            "held point coordinates and timestamps after recovery");
        using var replacement = new Connection();
        replacement.Ready();
        Check(replacement.child.ReadHands().State == HandInputState.Waiting, "new model session");
        Console.WriteLine("PASS: independent hand ACK, age, malformed input, stop, mirror and reconnect.");
    }

    static void ParentLoss()
    {
        int released = 0, stalled = 0, full = 0;
        // A stopped writer cannot consume queued bytes. Build just that state
        // without racing a real worker or depending on the size of a TCP buffer.
        var type = typeof(StageTransport);
        var blocked = (StageTransport)FormatterServices.GetUninitializedObject(type);
        const BindingFlags flags = BindingFlags.NonPublic | BindingFlags.Instance;
        using var pending = new BlockingCollection<byte[]>(1);
        pending.Add(new byte[] { 1 });
        void Set(string field, object value) => type.GetField(field, flags).SetValue(blocked, value);
        Set("gate", new object());
        Set("session", Session);
        Set("outgoing", pending);
        Set("onDisconnectTimeout", (Action)(() => Interlocked.Increment(ref full)));
        type.GetMethod("Disconnect", flags).Invoke(blocked, new object[] { "IPC_INVALID" });
        Check(blocked.Disconnected && pending.IsAddingCompleted, "queue overflow did not disconnect");
        using (var normal = new Connection(() => Interlocked.Increment(ref released)))
        {
            normal.Ready();
            normal.Eof();
        }
        using var hung = new Connection(() => Interlocked.Increment(ref stalled));
        hung.Ready();
        hung.Eof();
        Thread.Sleep(100);
        Check(stalled == 0, "shutdown grace omitted");
        Check(SpinWait.SpinUntil(() => Volatile.Read(ref stalled) == 1, 5000), "missing shutdown fallback");
        Thread.Sleep(100);
        Check(Volatile.Read(ref full) == 1, "send overflow launched more than one shutdown fallback");
        Check(Volatile.Read(ref released) == 0, "normal cleanup triggered fallback");
    }

    static void Autonomous()
    {
        JObject Frame(int seq, long frameSeq) {
            var request = Request("autonomousFrame", seq);
            request["frame"] = JObject.FromObject(new {
                frameSeq, mouth = new { a = .2, i = .3, u = 0, e = 0, o = .1, open = .6 },
                neutral = new { owner = 1, generation = 0, selectionSeq = 1, poseId = "idle", gestureId = (string)null },
                gaze = new { x = .1, y = .5, strength = 1 }
            });
            return request;
        }
        JObject Event(int seq, string op, int section = 1, int owner = 1) {
            var message = Request("autonomousEvent", seq);
            var e = JObject.FromObject(new { owner, generation = 1, sectionIndex = section, op });
            if (op == "play") {
                e["clipId"] = "clip";
                e["performanceId"] = "move";
                e["attentionTargetId"] = "game";
            }
            message["event"] = e;
            return message;
        }
        void Activate(Connection peer, bool final = true)
        {
            var activate = Request("autonomousActivate", 2);
            activate["approval"] = JObject.FromObject(new { root = @"C:\models", speech = new string[0], neutral = new string[0] });
            activate["final"] = final;
            peer.Send(Line(activate));
            peer.Control("autonomousActivate");
            peer.child.Send(new JObject { ["type"] = "autonomousActivated", ["replyTo"] = 2, ["final"] = final });
            peer.Receive("autonomousActivated", 2);
        }
        Reject(peer => {
            Activate(peer, false);
            peer.Send(Line(Frame(3, 1)));
        }, ready: true);
        Reject(peer => {
            Activate(peer);
            var old = Event(3, "begin");
            old["session"] = "previous-child";
            peer.Send(Line(old));
        }, ready: true);
        Reject(peer => {
            Activate(peer);
            peer.Send(Line(Request("stop", 3)) + Line(Frame(4, 1)));
        }, ready: true);
        using (var previous = new Connection())
        {
            previous.Ready();
            Activate(previous);
            previous.Send(Line(Frame(3, 77)) + Line(Event(4, "begin")) + Line(Event(5, "play")));
            previous.Receive("autonomousFrameAck", 3);
            previous.Receive("autonomousEventAck", 4);
            previous.Receive("autonomousEventAck", 5);
            Check(previous.child.Autonomous.Read(previous.child.NowMs).clipId == "clip", "expected live performance");
            previous.Send(Line(Event(6, "cancel")).Substring(0, 20));
            previous.Eof();
        }
        using var c = new Connection();
        c.Ready();
        Activate(c);
        var inbox = c.child.Autonomous;
        var empty = inbox.Read(c.child.NowMs);
        Check(empty.frame == null && empty.playSeq == 0 && empty.clipId == null, "restarted child inherited input");
        c.Send(Line(Frame(3, 5)) + Line(Frame(4, 4)) + Line(Event(5, "begin")) + Line(Event(6, "play")) +
            Line(Event(7, "end")) + Line(Event(8, "cancel")));
        c.Receive("autonomousFrameAck", 3);
        c.Receive("autonomousFrameAck", 4);
        for (int i = 5; i <= 8; ++i) c.Receive("autonomousEventAck", i);
        var current = inbox.Read(c.child.NowMs);
        Check(!c.child.TryRead(out _) && current.clipId == null && current.frame.Sequence == 5 &&
            current.frame.Vowels.SequenceEqual(new[] { .2f, .3f, 0, 0, .1f }), "same-tick cancellation and latest frame");
        Check(inbox.Read(current.frame.ReceivedMs + 251).frame == null, "stale mouth");
        var tagged = Frame(9, 6);
        tagged["frame"]["gaze"]["epoch"] = 9007199254740991L;
        c.Send(Line(tagged));
        c.Receive("autonomousFrameAck", 9);
        Check((long)inbox.Read(c.child.NowMs).frame.Gaze["epoch"] == 9007199254740991L, "optional gaze epoch");
        foreach (var epoch in new JToken[] { -1, .5, 9007199254740992L, JValue.CreateNull(), "1" })
        {
            tagged["frame"]["gaze"]["epoch"] = epoch;
            var encoded = Utf8.GetBytes(Line(tagged));
            try { StageWire.Decode(encoded, encoded.Length - 1, Session, 9); throw new Exception("Accepted bad gaze epoch"); }
            catch (InvalidDataException) { rejected++; }
        }
        void Send(string op, int ms, int section = 1, int owner = 1) =>
            inbox.AcceptEvent((JObject)Event(1, op, section, owner)["event"], ms);
        Send("begin", 100);
        Send("play", 101);
        Check(inbox.Read(101).clipId == null, "duplicate begin after cancel");
        Send("begin", 102, 2);
        Send("play", 103, 2);
        Send("play", 107, 2);
        Send("end", 109, 2);
        Send("cancel", 110);
        Send("begin", 111, 5, 0);
        Check(inbox.Read(113).clipId == "clip" && inbox.Read(113).elapsedMs == 10, "preserve tail after end");
        Send("cancel", 114, 2);
        Send("begin", 115, 3);
        Send("end", 116, 3);
        Send("play", 117, 3);
        Check(inbox.Read(117).clipId == null, "end closes play");
        Reject(peer => peer.Send(Line(Frame(2, 1))), ready: true);
        Reject(peer => peer.Send(Line(Event(2, "play"))), ready: true);
        foreach (var bad in new[] { "frameSeq", "mouth", "gaze", "neutral" })
        {
            var message = Frame(2, 1);
            if (bad == "frameSeq") message["frame"][bad] = -1;
            if (bad == "mouth") message["frame"][bad]["open"] = .1;
            if (bad == "gaze") message["frame"][bad]["x"] = 1.1;
            if (bad == "neutral") message["frame"][bad]["selectionSeq"] = .5;
            var bytes = Utf8.GetBytes(Line(message));
            try { StageWire.Decode(bytes, bytes.Length - 1, Session, 2); throw new Exception("Accepted bad " + bad); }
            catch (InvalidDataException) { rejected++; }
        }
        Console.WriteLine("PASS autonomous activation, ACKs, expiry, event ordering and cancellation");
    }

    static void Main()
    {
        Environment.SetEnvironmentVariable("STAGE_TOKEN", Token);
        RoundTrip();
        InputWithoutRender();
        HandRoundTrip();
        Autonomous();
        ParentLoss();

        void Bad(Action<JObject> mutate)
        {
            var message = Configure();
            mutate(message);
            Reject(c => c.Send(Line(message)));
        }
        Bad(m => m["session"] = "old");
        Bad(m => m["seq"] = 2);
        Bad(m => m["v"] = 2);
        Bad(m => m["replyTo"] = 1);
        Bad(m => m.Remove("view"));
        Bad(m => m["frame"]["logicalHeight"] = "1920");
        Bad(m => m["view"]["pan"]["x"] = false);
        Bad(m => m["senderName"] = "RiggingLab-Stage-not-test");
        Bad(m => m["senderName"] = "RiggingLab-Stage-test-\0x");
        Bad(m => m["senderName"] = "RiggingLab-Stage-test-" + new string('字', 90));
        Bad(m => m["senderName"] = "RiggingLab-Stage-test-" + new string('a', 255));
        Reject(c => c.Write(new byte[] { 0xc0, 0xaf, 10 }));
        Reject(c => c.Send("\uFEFF" + Line(Configure())));
        Reject(c => c.Send(Line(Configure()).Replace("\"seq\":1", "\"seq\":1,\"seq\":1")));
        Reject(c => c.Send(Line(Configure()).Replace("-0.25", "1e400")));
        Reject(c => c.Send(Line(Configure()).Replace("-0.25", "NaN")));
        Reject(c => c.Send(Line(Configure()).PadLeft(StageWire.MaxBytes + 2)));
        Reject(c => c.Send(Line(Request("ping", 1))));
        Reject(c => c.Send(Line(Configure()) + Line(Input(2))));
        Reject(c => c.Send(Line(Request("stop", 1))), ready: true);
        Reject(c => c.Send(Line(Request("unknown", 2))), ready: true);
        Reject(c => c.Send(Line(Request("stop", 2)) + Line(Request("ping", 3))), ready: true);
        var invalid = Input(2);
        invalid["weights"][0]["value"] = 2;
        Reject(c => c.Send(Line(invalid)), "INPUT_INVALID", true);
        var invalidDirection = Input(2);
        invalidDirection["motionMirror"] = "true";
        Reject(c => c.Send(Line(invalidDirection)), "INPUT_INVALID", true);
        foreach (var value in new JToken[] { 1, "false", JValue.CreateNull() })
        {
            var badStance = Input(2);
            badStance["trackedStance"] = value;
            Reject(c => c.Send(Line(badStance)), "INPUT_INVALID", true);
        }
        foreach (var value in new JToken[] { .01, .01001, 1.1, "0.95", JValue.CreateNull() })
        {
            var badBlink = Input(2);
            badBlink["blinkCalibration"] = Input(5)["blinkCalibration"];
            badBlink["blinkCalibration"]["leftMax"] = value;
            Reject(c => c.Send(Line(badBlink)), "INPUT_INVALID", true);
        }
        var unknown = Input(2);
        unknown["blinkCalibration"] = Input(5)["blinkCalibration"];
        unknown["blinkCalibration"]["unexpected"] = .2;
        Reject(c => c.Send(Line(unknown)), "INPUT_INVALID", true);
        Console.WriteLine($"PASS: loopback, input/ACK, render heartbeat, stop, EOF, shutdown fallback and {rejected} rejections.");
    }
}
