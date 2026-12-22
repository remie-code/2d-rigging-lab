using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Input;

namespace RiggingLab.Stage3D.Transport
{
    // One connection per process. Neither socket I/O nor input ACKs wait for a render tick.
    public sealed class StageTransport : IDisposable
    {
        readonly Stopwatch clock = Stopwatch.StartNew();
        readonly StageInputInbox input = new StageInputInbox();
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
        volatile bool disconnected, ready, released;

        public bool Disconnected => disconnected;
        public double NowMs => clock.Elapsed.TotalMilliseconds;
        public StageInputFrame ReadInput() => input.Read(NowMs);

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
            if (type == "input")
            {
                try
                {
                    int expectedFields = message["motionMirror"] == null ? 14 : 15;
                    if (message["blinkCalibration"] != null) ++expectedFields;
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
