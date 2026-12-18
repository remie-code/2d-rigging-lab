using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

public sealed class MotionSample
{
    public int segment;
    public float time;
    public bool tracked;
    public Vector3 head, position, leftEye, rightEye;
    public Dictionary<string, float> weights = new Dictionary<string, float>();

    // motion.py emits only numeric CSV rows and simple, unquoted channel names.
    public static MotionSample Read(string[] header, string[] fields, int offset = 0)
    {
        float Number(int i) => float.Parse(fields[i + offset], CultureInfo.InvariantCulture);
        Vector3 Vector(int i) => new Vector3(Number(i), Number(i + 1), Number(i + 2));
        var sample = new MotionSample {
            segment = int.Parse(fields[offset]), time = Number(1), tracked = fields[offset + 2] == "1",
            head = Vector(3), position = Vector(6), leftEye = Vector(9), rightEye = Vector(12)
        };
        for (int i = 15 + offset; i < header.Length; i++)
            sample.weights.Add(header[i], Number(i - offset));
        return sample;
    }
}
