using System.Globalization;
using System.Text;
using UnityEngine;

// The direct iPhone format recorded in Wave 0. Same axes and units as motion.py.
internal static class LivePacket
{
    static bool Number(string text, out float value) =>
        float.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value)
        && !float.IsNaN(value) && !float.IsInfinity(value);

    static bool Triple(string[] parts, int start, out Vector3 vector)
    {
        vector = default;
        if (!Number(parts[start], out float x) || !Number(parts[start + 1], out float y)
            || !Number(parts[start + 2], out float z)) return false;
        vector = new Vector3(x, y, z);
        return true;
    }

    internal static bool TryParse(byte[] bytes, int length, float time, out MotionSample sample)
    {
        sample = null;
        if (length < 1 || length > 4096 || length > bytes.Length) return false;
        for (int i = 0; i < length; i++)
            if (bytes[i] < 33 || bytes[i] > 126) return false;

        var frame = new MotionSample { time = time };
        bool head = false, left = false, right = false, status = false;
        foreach (string field in Encoding.ASCII.GetString(bytes, 0, length).Trim('|').Split('|'))
        {
            int hash = field.IndexOf('#');
            if (hash >= 0)
            {
                string[] numbers = field.Substring(hash + 1).Split(',');
                switch (field.Substring(0, hash))
                {
                    case "=head":
                    case "head":
                        if (head || numbers.Length != 6 || !Triple(numbers, 0, out frame.head)
                            || !Triple(numbers, 3, out frame.position)) return false;
                        head = true;
                        break;
                    case "leftEye":
                        if (left || numbers.Length != 3 || !Triple(numbers, 0, out frame.leftEye)) return false;
                        left = true;
                        break;
                    case "rightEye":
                        if (right || numbers.Length != 3 || !Triple(numbers, 0, out frame.rightEye)) return false;
                        right = true;
                        break;
                    default:
                        return false;
                }
                continue;
            }

            int dash = field.IndexOf('-');
            if (dash < 1 || !Number(field.Substring(dash + 1), out float value)) return false;
            string name = field.Substring(0, dash);
            if (name == "trackingStatus")
            {
                if (status || (value != 0 && value != 1)) return false;
                frame.tracked = value == 1;
                status = true;
                continue;
            }
            foreach (char c in name)
                if (!char.IsLetterOrDigit(c) && c != '_') return false;
            if (value < 0 || value > 100 || frame.weights.ContainsKey(name)) return false;
            frame.weights.Add(name, value / 100f);
        }
        if (!head || !left || !right || !status || frame.weights.Count == 0) return false;
        sample = frame;
        return true;
    }
}
