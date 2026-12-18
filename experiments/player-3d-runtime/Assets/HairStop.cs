using System.Collections;
using System.IO;
using System.Linq;
using UnityEngine;

// Offline stimulus only. Both actors receive the same measured prefix.
// After the stop, leave all transforms untouched except those owned by the hair.
public sealed partial class MotionReplay
{
    const int LeadFrames = 26;
    const int HoldSteps = 180;

    IEnumerator Hold()
    {
        Directory.CreateDirectory(Path.Combine(directory, "frames"));
        var calibration = File.ReadAllLines(Path.Combine(directory, "neutral.csv"));
        neutral = MotionSample.Read(calibration[0].Split(','), calibration[1].Split(','));
        var lines = File.ReadAllLines(Path.Combine(directory, "input.csv"));
        var header = lines[0].Split(',');
        var samples = lines.Skip(1).Where(r => r.Split(',')[1] == "2")
            .Select(r => MotionSample.Read(header, r.Split(','), 1)).ToArray();
        using var output = new StreamWriter(Path.Combine(directory, "held.csv"));
        bool first = true;
        foreach (int stop in new[] { 156, 288 })
        {
            ResetDrivers(2);
            if (first)
            {
                output.WriteLine("stop,index,offset,stamp,variant," + body.CsvHeader + "," + face.CsvHeader
                    + "," + tie.CsvHeader + "," + hair.CsvHeader);
                first = false;
            }
            void Record(int index, double offset)
            {
                string prefix = $"{stop},{index},{offset:F6},{samples[index].time:R},";
                output.WriteLine(prefix + "loose," + rear.HeldRow);
                output.WriteLine(prefix + "pendulum," + body.CsvRow + "," + face.CsvRow + "," + tie.CsvRow
                    + "," + hair.CsvRow);
            }
            void Shot(int frame)
            {
                string key = $"{stop}-{frame:D3}";
                int mask = cameraRig.cullingMask;
                cameraRig.cullingMask = 1 << HairRear.ReferenceLayer;
                Capture("loose-" + key);
                cameraRig.cullingMask = mask;
                Capture("pendulum-" + key);
                rear.CapturePair(key);
            }
            float previous = 0;
            int next = 0;
            for (int i = 0; i <= stop; i++)
            {
                var s = samples[i];
                float dt = s.time - previous;
                previous = s.time;
                body.Apply(s, dt);
                face.Apply(s, dt);
                hair.Apply(dt);
                tie.Apply(dt);
                rear.Apply(s, dt);
                if (i == stop) break;
                float stamp = samples[stop].time + (next - LeadFrames) / 20f;
                if (next < LeadFrames && samples[i + 1].time > stamp)
                {
                    Record(i, (next - LeadFrames) / 20.0);
                    yield return null;
                    Shot(next++);
                }
            }
            if (next != LeadFrames) throw new InvalidDataException("Missing approach frames");
            // 3 s of video followed by a numerical reference after 12 s at rest.
            for (int step = 0; step <= 720; step++)
            {
                if (step > 0)
                {
                    hair.Apply(1f / 60);
                    rear.AdvanceHair(1f / 60);
                }
                if (step <= HoldSteps || step == 720) Record(stop, step / 60.0);
                if (step <= HoldSteps && step % 3 == 0)
                {
                    yield return null;
                    Shot(next++);
                }
            }
        }
        rear.Dispose();
    }
}
