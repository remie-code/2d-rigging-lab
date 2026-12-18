using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

[Serializable]
internal sealed class LiveSettings
{
    public int version = 1;
    public bool live = true, sending, calibrated;
    public Vector3 head, position, leftEye, rightEye;

    public MotionSample Neutral(MotionSample fallback) => !calibrated ? fallback : new MotionSample {
        tracked = true, head = head, position = position, leftEye = leftEye, rightEye = rightEye
    };

    public static LiveSettings Load(string file)
    {
        if (!File.Exists(file)) return new LiveSettings();
        var saved = JsonUtility.FromJson<LiveSettings>(File.ReadAllText(file));
        if (saved == null || saved.version != 1 || !(saved.position.magnitude < 10)
            || !(saved.head.magnitude < 720 && saved.leftEye.magnitude < 720 && saved.rightEye.magnitude < 720))
            throw new InvalidDataException("Invalid saved calibration");
        return saved;
    }

    public void Save(string path)
    {
        var temp = path + ".tmp";
        File.WriteAllText(temp, JsonUtility.ToJson(this, true));
        if (File.Exists(path)) File.Replace(temp, path, null);
        else File.Move(temp, path);
    }
}

// Require an uninterrupted, reasonably still interval. Never overwrite a good
// reference on a tracking loss, timeout, or a failed attempt to hold still.
internal sealed class FrontCalibration
{
    MotionSample start;
    int count;
    Vector3 headDelta, position, left, right;

    public bool Add(MotionSample s, LiveSettings result)
    {
        if (!s.tracked) throw new InvalidDataException();
        start ??= s;
        var delta = new Vector3(Mathf.DeltaAngle(start.head.x, s.head.x),
            Mathf.DeltaAngle(start.head.y, s.head.y), Mathf.DeltaAngle(start.head.z, s.head.z));
        if (delta.magnitude > 8 || (s.position - start.position).magnitude > .04f ||
            !(s.position.magnitude < 10 && s.head.magnitude < 720 &&
              s.leftEye.magnitude < 720 && s.rightEye.magnitude < 720))
            throw new InvalidDataException();
        count++;
        headDelta += delta;
        position += s.position;
        left += s.leftEye;
        right += s.rightEye;
        if (count < 10 || s.time - start.time < .8f) return false;
        result.head = start.head + headDelta / count;
        result.position = position / count;
        result.leftEye = left / count;
        result.rightEye = right / count;
        result.calibrated = true;
        return true;
    }
}

// Sample times are measured from the start of each original recording.
// The live calibration is deliberately never used for these seven takes.
internal sealed class RecordedInput
{
    readonly List<MotionSample>[] clips = new List<MotionSample>[7];
    readonly int[] seconds = { 10, 10, 10, 10, 10, 15, 30 };
    public readonly MotionSample Neutral;
    int clip, next;
    double start;
    public int Segment => clip + 1;
    public float Time { get; private set; }

    public RecordedInput(string folder)
    {
        var reference = File.ReadAllLines(Path.Combine(folder, "neutral.csv"));
        Neutral = MotionSample.Read(reference[0].Split(','), reference[1].Split(','));
        for (int i = 0; i < clips.Length; i++) clips[i] = new List<MotionSample>();
        using var stream = File.OpenText(Path.Combine(folder, "input.csv"));
        var header = stream.ReadLine().Split(',');
        string row;
        while ((row = stream.ReadLine()) != null)
        {
            var sample = MotionSample.Read(header, row.Split(','), 1);
            clips[sample.segment - 1].Add(sample);
        }
        foreach (var list in clips)
            if (list.Count == 0) throw new InvalidDataException("Missing segment");
    }

    public void Restart(double now)
    {
        clip = next = 0;
        Time = 0;
        start = now;
    }

    public void Advance(double now, Action<MotionSample> reset, Action<MotionSample, float> apply)
    {
        // Avoid a large catch-up burst after system sleep.
        if (now - start > seconds[clip] + .5) Restart(now);
        while (true)
        {
            Time = (float)(now - start);
            var list = clips[clip];
            while (next < list.Count && list[next].time <= Time)
            {
                if (next == 0) reset(Neutral);
                var sample = list[next];
                apply(sample, sample.time - (next == 0 ? 0 : list[next - 1].time));
                next++;
            }
            if (now - start < seconds[clip]) return;
            // Drain the tail of this clip before resetting for the next one.
            start += seconds[clip];
            clip = (clip + 1) % clips.Length;
            next = 0;
        }
    }
}
