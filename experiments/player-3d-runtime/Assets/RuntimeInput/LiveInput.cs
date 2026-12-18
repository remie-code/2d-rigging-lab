using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Threading;

// Receive only. Timestamp before parsing, independently of the Unity frame rate.
public sealed class LiveInput : IDisposable
{
    const int Capacity = 8;
    readonly Queue<MotionSample> pending = new Queue<MotionSample>(Capacity);
    readonly Stopwatch clock = new Stopwatch();
    readonly Socket socket;
    readonly Thread receiver;
    volatile bool stopping;
    SocketException failure;
    int invalid;

    public int InvalidCount => Volatile.Read(ref invalid);

    public LiveInput(int port, bool loopbackOnly)
    {
        if (port < 1 || port > 65535) throw new ArgumentOutOfRangeException(nameof(port));
        receiver = new Thread(Receive) { IsBackground = true, Name = "iFacialMocap UDP" };
        socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
        try
        {
            socket.ExclusiveAddressUse = true;
            socket.Blocking = false;
            socket.Bind(new IPEndPoint(loopbackOnly ? IPAddress.Loopback : IPAddress.Any, port));
            clock.Start();
            receiver.Start();
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    void Receive()
    {
        // Read whole datagrams so an oversized packet cannot pass as a valid prefix.
        var buffer = new byte[65535];
        EndPoint source = new IPEndPoint(IPAddress.Any, 0);
        try
        {
            while (!stopping)
            {
                if (!socket.Poll(20000, SelectMode.SelectRead)) continue;
                int length;
                try { length = socket.ReceiveFrom(buffer, ref source); }
                catch (SocketException ex) when (ex.SocketErrorCode == SocketError.WouldBlock)
                {
                    continue;
                }
                float time = (float)clock.Elapsed.TotalSeconds;
                if (!LivePacket.TryParse(buffer, length, time, out var sample))
                {
                    Interlocked.Increment(ref invalid);
                    continue;
                }
                lock (pending)
                {
                    if (pending.Count == Capacity) pending.Dequeue();
                    pending.Enqueue(sample);
                }
            }
        }
        catch (SocketException ex)
        {
            lock (pending) failure = ex;
        }
        finally
        {
            socket.Dispose();
        }
    }

    public bool TryRead(out MotionSample sample)
    {
        lock (pending)
        {
            if (!stopping && failure != null) throw failure;
            sample = !stopping && pending.Count > 0 ? pending.Dequeue() : null;
            return sample != null;
        }
    }

    public void Dispose()
    {
        stopping = true;
        receiver.Join();
        lock (pending) pending.Clear();
    }
}
