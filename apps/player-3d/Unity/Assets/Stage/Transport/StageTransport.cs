using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Input;

namespace RiggingLab.Stage3D.Transport
{
    // One connection per process. Neither socket I/O nor input ACKs wait for a render tick.
    public sealed class StageTransport : IDisposable
    {
        readonly Stopwatch clock = Stopwatch.StartNew();
        [DllImport("kernel32.dll")] static extern bool QueryPerformanceCounter(out long ticks);
        [DllImport("kernel32.dll")] static extern bool QueryPerformanceFrequency(out long frequency);

        readonly StageHandInbox hands = new StageHandInbox();
        readonly StageInputInbox input = new StageInputInbox();
        internal readonly StageAutonomousInbox Autonomous = new StageAutonomousInbox();
        readonly Queue<JObject> controls = new Queue<JObject>();
        readonly BlockingCollection<byte[]> outgoing = new BlockingCollection<byte[]>(128);
        readonly object gate = new object();
        readonly string session;
        readonly TcpClient client;
        readonly NetworkStream stream;
        readonly Thread reader, writer;
        readonly Action onDisconnectTimeout;
        long sent, received;
        bool disposed, stopReceived;
        volatile bool disconnected, ready, released, autonomous;

        public bool Disconnected => disconnected;
        public double NowMs => clock.Elapsed.TotalMilliseconds;
        public StageInputFrame ReadInput() => input.Read(NowMs);
        public StageHandFrame ReadHands() => hands.Read(NowMs);

        // The camera process timestamps capture with Windows QPC, not a process-local epoch.
        internal static long CounterUs()
        {
            if (!QueryPerformanceFrequency(out long frequency) || frequency <= 0 ||
                !QueryPerformanceCounter(out long ticks) || ticks < 0)
                throw new InvalidDataException("Hand clock unavailable");
            return ticks / frequency * 1000000 + ticks % frequency * 1000000 / frequency;
        }

        public StageTransport(string[] args, Action onDisconnectTimeout = null)
        {
            this.onDisconnectTimeout = onDisconnectTimeout;
            string Option(string key)
            {
                int index = Array.IndexOf(args, key);
                if (index < 0 || index != Array.LastIndexOf(args, key) || index + 1 >= args.Length)
                    throw new ArgumentException("Missing or duplicate " + key);
                return args[index + 1];
            }

            session = Option("-stageSession");
            string token = Environment.GetEnvironmentVariable("STAGE_TOKEN");
            if (!ushort.TryParse(Option("-stagePort"), NumberStyles.None, CultureInfo.InvariantCulture, out ushort port) ||
                port == 0 || string.IsNullOrWhiteSpace(session) || string.IsNullOrWhiteSpace(token))
                throw new ArgumentException("Invalid Stage IPC launch parameters");

            client = new TcpClient(AddressFamily.InterNetwork) { NoDelay = true, SendTimeout = 500 };
            try
            {
                client.Connect(IPAddress.Loopback, port);
                stream = client.GetStream();
                reader = new Thread(Receive) { IsBackground = true, Name = "Stage IPC reader" };
                writer = new Thread(Write) { IsBackground = true, Name = "Stage IPC writer" };
                Send(new JObject { ["type"] = "hello", ["token"] = token });
                writer.Start();
                reader.Start();
            }
            catch
            {
                outgoing.CompleteAdding();
                client.Close();
                throw;
            }
        }

        public bool TryRead(out JObject message)
        {
            lock (gate)
            {
                message = disconnected || controls.Count == 0 ? null : controls.Dequeue();
                return message != null;
            }
        }

        public void Send(JObject message)
        {
            lock (gate)
            {
                if (disconnected) return;
                var bytes = StageWire.Encode(message, session, sent + 1);
                if ((string)message["type"] == "ready") ready = true;
                if ((string)message["type"] == "autonomousActivated" && (bool)message["final"]) autonomous = true;
                if (!outgoing.TryAdd(bytes)) { Disconnect(); return; }
                sent++;
            }
        }

        void Write()
        {
            try
            {
                foreach (var bytes in outgoing.GetConsumingEnumerable())
                    stream.Write(bytes, 0, bytes.Length);
            }
            catch (Exception) { Disconnect(); }
        }

        void Receive()
        {
            try
            {
                var buffer = new byte[8192];
                var line = new byte[StageWire.MaxBytes];
                int used = 0;
                while (!disconnected)
                {
                    int count = stream.Read(buffer, 0, buffer.Length);
                    double receivedMs = NowMs;
                    if (count == 0) { Disconnect(); return; }
                    for (int i = 0; i < count && !disconnected; i++)
                    {
                        if (buffer[i] == '\n')
                        {
                            var message = StageWire.Decode(line, used, session, ++received);
                            Dispatch(message, receivedMs);
                            used = 0;
                        }
                        else
                        {
                            if (used == line.Length) throw new InvalidDataException("Stage IPC line too long");
                            line[used++] = buffer[i];
                        }
                    }
                }
            }
            catch (IOException) { Disconnect(); }
            catch (ObjectDisposedException) { Disconnect(); }
            catch (Exception) { Disconnect("IPC_INVALID"); }
        }

        void Dispatch(JObject message, double receivedMs)
        {
            string type = (string)message["type"];
            if (stopReceived || (type != "configure" && !ready))
                throw new InvalidDataException("Invalid Stage IPC order");
            stopReceived = type == "stop";
            if (type == "autonomousEvent" || type == "autonomousFrame")
            {
                if (!autonomous) throw new InvalidDataException("Autonomous input before activation");
                if (type == "autonomousEvent") Autonomous.AcceptEvent((JObject)message["event"], receivedMs);
                else Autonomous.AcceptFrame((JObject)message["frame"], receivedMs);
                Send(new JObject { ["type"] = type + "Ack", ["replyTo"] = received });
                return;
            }
            if (type == "handInput" || type == "handStop")
            {
                DispatchHands(message, type == "handStop");
                return;
            }
            if (type == "input")
            {
                try
                {
                    int expectedFields = message["motionMirror"] == null ? 14 : 15;
                    if (message["blinkCalibration"] != null) ++expectedFields;
                    if (message["trackedStance"] != null) ++expectedFields;
                    if (message.Count != expectedFields) throw new InvalidDataException("Unexpected input fields");
                    input.Accept(message, receivedMs);
                }
                catch (Exception) { Disconnect("INPUT_INVALID"); return; }
                Send(new JObject { ["type"] = "inputAck", ["replyTo"] = received });
            }
            else
            {
                lock (gate)
                {
                    if (disconnected) return;
                    if (controls.Count >= 32) throw new InvalidDataException("Stage control queue full");
                    controls.Enqueue(message);
                }
            }
        }

        void DispatchHands(JObject message, bool stop)
        {
            // A bad hand payload must not tear down face input or the stage. The parent
            // handles missing hand ACKs independently. Do not echo any raw input.
            StageHandObservation sample;
            try
            {
                if (stop)
                {
                    if (message.Count == 5) hands.Stop(StageHandObservation.Integer(message["generation"], 1));
                    return;
                }
                if (message.Count != 6 || message["motionMirror"]?.Type != JTokenType.Boolean) return;
                double now = NowMs;
                sample = new StageHandObservation(message["observation"] as JObject, CounterUs());
                hands.Accept(sample, (bool)message["motionMirror"], now);
            }
            catch (InvalidDataException) { return; }
            catch (OverflowException) { return; }

            // Valid but late or superseded samples still release the producer's in-flight slot.
            Send(new JObject {
                ["type"] = "handAck", ["replyTo"] = received,
                ["ack"] = new JObject { ["generation"] = sample.Generation, ["seq"] = sample.Seq }
            });
        }

        void Disconnect(string error = null)
        {
            lock (gate)
            {
                if (disconnected) return;
                // Never relay parser exceptions. They may contain the token or a raw observation.
                if (error != null)
                    Send(new JObject { ["type"] = "error", ["code"] = error, ["message"] = error });
                // A full queue causes Send to disconnect synchronously under this lock.
                if (disconnected) return;
                disconnected = true;
                outgoing.CompleteAdding();
                // A dead parent can no longer enforce its child timeout. Give the
                // Unity thread time to release the sender before using the fallback.
                if (!disposed && onDisconnectTimeout != null)
                    new Thread(WatchShutdown) { IsBackground = true, Name = "Stage IPC shutdown" }.Start();
            }
        }

        void WatchShutdown()
        {
            Thread.Sleep(3000);
            if (!released) onDisconnectTimeout();
        }

        public void Dispose()
        {
            lock (gate)
            {
                if (disposed) return;
                disposed = true;
                Disconnect();
            }
            // Drain a final stopped/error reply, then interrupt either blocked socket operation.
            writer.Join(500);
            client.Close();
            reader.Join(250);
            if (writer.Join(250)) outgoing.Dispose();
            released = true;
        }
    }
}
