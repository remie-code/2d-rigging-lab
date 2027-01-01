using System;
using Newtonsoft.Json.Linq;

namespace RiggingLab.Stage3D.Input
{
    internal sealed class AutonomousFrame
    {
        internal readonly long Sequence;
        internal readonly double ReceivedMs;
        internal readonly float[] Vowels;
        internal readonly JObject Neutral, Gaze;

        internal AutonomousFrame(JObject frame, double receivedMs)
        {
            Sequence = (long)frame["frameSeq"];
            ReceivedMs = receivedMs;
            var mouth = frame["mouth"];
            Vowels = new[] { (float)mouth["a"], (float)mouth["i"], (float)mouth["u"], (float)mouth["e"], (float)mouth["o"] };
            Neutral = frame["neutral"] as JObject;
            Gaze = frame["gaze"] as JObject;
        }
    }

    // Reader-thread state. Fold every event in wire order, including cancellations between renders.
    internal sealed class StageAutonomousInbox
    {
        const double FrameTimeoutMs = 250;
        readonly object gate = new object();
        long owner = -1, generation, section, playSeq;
        bool played, ended;
        string clipId;
        double startedMs;
        AutonomousFrame latest;

        internal void AcceptFrame(JObject frame, double receivedMs)
        {
            lock (gate)
            {
                if (latest != null && (long)frame["frameSeq"] <= latest.Sequence) return;
                latest = new AutonomousFrame(frame, receivedMs);
            }
        }

        internal void AcceptEvent(JObject e, double receivedMs)
        {
            long nextOwner = (long)e["owner"], nextGeneration = (long)e["generation"], nextSection = (long)e["sectionIndex"];
            string op = (string)e["op"];
            lock (gate)
            {
                if (op == "begin")
                {
                    if ((nextOwner, nextGeneration, nextSection).CompareTo((owner, generation, section)) <= 0) return;
                    (owner, generation, section) = (nextOwner, nextGeneration, nextSection);
                    played = ended = false;
                    clipId = null;
                    return;
                }
                if (owner != nextOwner || generation != nextGeneration || section != nextSection) return;
                if (op == "cancel") { ended = true; clipId = null; }
                else if (op == "end") ended = true;
                else if (op == "play" && !played && !ended)
                {
                    played = true;
                    playSeq++;
                    clipId = (string)e["clipId"];
                    startedMs = receivedMs;
                }
            }
        }

        internal (AutonomousFrame frame, string clipId, double elapsedMs, long playSeq) Read(double nowMs)
        {
            lock (gate)
            {
                var frame = latest != null && nowMs - latest.ReceivedMs <= FrameTimeoutMs ? latest : null;
                return (frame, clipId, Math.Max(0, nowMs - startedMs), playSeq);
            }
        }
    }
}
