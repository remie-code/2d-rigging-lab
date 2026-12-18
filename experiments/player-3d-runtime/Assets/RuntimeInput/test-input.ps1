# pwsh -File after motion.py. No Unity or device access. No configurable network endpoints.
$ErrorActionPreference = 'Stop'
$sources = foreach ($file in '../MotionSample.cs', 'LivePacket.cs', 'LiveInput.cs') {
    $code = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot $file)
    # Keep the actual MotionSample.Read implementation, using Numerics vectors in this test assembly.
    "namespace InputTest { " + $code.Replace('using UnityEngine;', 'using System.Numerics;') + "`n}"
}
$tests = @'
namespace InputTest
{
    using System;
    using System.Net;
    using System.Net.Sockets;
    using System.Text;
    using System.Threading;

    public static class Tests
    {
        static void Check(bool ok, string message)
        {
            if (!ok) throw new Exception(message);
        }

        public static bool Compare(string raw, int segment, float time, string[] header, string line)
        {
            byte[] packet = Convert.FromBase64String(raw);
            var expected = MotionSample.Read(header, line.Split(','), 1);
            Check(LivePacket.TryParse(packet, packet.Length, time, out var sample), "rejected recording");
            Check(segment == expected.segment && sample.time == expected.time && sample.tracked == expected.tracked
                && sample.head == expected.head && sample.position == expected.position
                && sample.leftEye == expected.leftEye && sample.rightEye == expected.rightEye, "pose mismatch");
            Check(sample.weights.Count == expected.weights.Count, "channel count");
            foreach (var pair in expected.weights)
                Check(sample.weights[pair.Key] == pair.Value, "weight mismatch " + pair.Key);
            return sample.tracked;
        }

        const string Valid = "trackingStatus-1|jawOpen-42|=head#1,-2,3,0.1,0,0|leftEye#0,1,2|rightEye#0,-1,2|";

        public static void Malformed()
        {
            foreach (string bad in new[] {
                "", "foo", Valid.Replace("trackingStatus-1|", ""), Valid.Replace("Status-1", "Status-2"),
                Valid.Replace("1,-2", "1,NaN"), Valid.Replace("0.1", "1e60"), Valid.Replace("-42", "-101"),
                Valid.Replace("-42", "--5"), Valid.Replace("jawOpen-42|", ""), Valid + "jawOpen-42|",
                Valid + "trackingStatus-0|", Valid + "leftEye#0,1,2|", Valid.Replace("rightEye#0,-1,2|", ""),
                Valid.Replace("leftEye#0,1,2", "leftEye#0,1"), Valid + "junk", Valid + "\0"
            })
            {
                var bytes = Encoding.ASCII.GetBytes(bad);
                Check(!LivePacket.TryParse(bytes, bytes.Length, 0, out var s) && s == null, "accepted bad packet");
            }
        }

        // Fixed ports and loopback on BOTH ends. Only synthetic packets are sent.
        static LiveInput Listen() => new LiveInput(51848, true);
        static void Send(Socket socket, byte[] data) =>
            socket.SendTo(data, new IPEndPoint(IPAddress.Loopback, 51848));

        static void Await(Func<bool> ready)
        {
            for (int i = 0; i < 200; i++)
            {
                if (ready()) return;
                Thread.Sleep(5);
            }
            throw new Exception("loopback timeout");
        }

        public static void Loopback()
        {
            using var sender = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
            sender.ExclusiveAddressUse = true;
            sender.Bind(new IPEndPoint(IPAddress.Loopback, 51849));
            byte[] active = Encoding.ASCII.GetBytes(Valid);
            byte[] lost = Encoding.ASCII.GetBytes(Valid.Replace("Status-1", "Status-0"));
            using (var input = Listen())
            {
                bool conflict = false;
                try { using var duplicate = Listen(); }
                catch (SocketException) { conflict = true; }
                Check(conflict && !input.TryRead(out _), "port conflict or idle");

                Send(sender, active);
                Send(sender, new byte[] { 0xff });
                Send(sender, Array.Empty<byte>());
                Send(sender, new byte[5000]);
                Await(() => input.InvalidCount == 3);
                Thread.Sleep(40);
                Send(sender, lost);
                Send(sender, active);
                MotionSample first = null, second = null, third = null;
                Await(() => input.TryRead(out first));
                Await(() => input.TryRead(out second));
                Await(() => input.TryRead(out third));
                Check(first.tracked && !second.tracked && third.tracked && input.InvalidCount == 3,
                    "status changes or invalid count");
                Check(first.time >= 0 && second.time - first.time >= .03f && third.time >= second.time,
                    "receive timestamp");
                Check(!input.TryRead(out _), "queue drained");
                Send(sender, lost);
                for (int i = 0; i < 8; i++) Send(sender, active);
                Send(sender, new byte[] { 0xff });
                Await(() => input.InvalidCount == 4);
                for (int i = 0; i < 8; i++)
                    Check(input.TryRead(out var recent) && recent.tracked, "stale backlog");
                Check(!input.TryRead(out _), "queue limit");
                input.Dispose();
                Check(!input.TryRead(out _), "post-dispose read");
            }
            using (var restarted = Listen())
            {
                Check(restarted.InvalidCount == 0 && !restarted.TryRead(out _), "old state leaked");
                Send(sender, active);
                Await(() => restarted.TryRead(out var s) && s.tracked && s.weights["jawOpen"] == .42f);
            }
            using var idle = Listen();
        }
    }
}
'@
Add-Type -TypeDefinition (($sources -join "`n") + "`n" + $tests)
[InputTest.Tests]::Malformed()
$recordings = Join-Path $PSScriptRoot '../../../player-tracking-recorder/recordings'
$csv = [IO.File]::OpenText((Join-Path $PSScriptRoot '../../local/motion/input.csv'))
try {
    $header = $csv.ReadLine().Split(',')
    $count = $tracked = 0
    foreach ($segment in 1..7) {
        $take = Get-Content -Raw -Encoding UTF8 (Join-Path $recordings "$segment.json") | ConvertFrom-Json
        if ($take.index -ne $segment - 1 -or !$take.frames.Count) { throw "Bad segment $segment" }
        foreach ($frame in $take.frames) {
            $count++
            if ([InputTest.Tests]::Compare($frame.raw, $segment, ($frame.ms / 1000), $header, $csv.ReadLine())) {
                $tracked++
            }
        }
    }
    if (!$csv.EndOfStream -or $count -ne 5699 -or $tracked -ne 5022) { throw 'Unexpected data set' }
    Write-Output "PASS offline segments=7 samples=$count tracked=$tracked lost=$($count - $tracked)"
} finally {
    $csv.Dispose()
}
[InputTest.Tests]::Loopback()
Write-Output 'PASS synthetic UDP 127.0.0.1:51849 -> 127.0.0.1:51848, conflict, invalid, timing, loss, restart, stop'
