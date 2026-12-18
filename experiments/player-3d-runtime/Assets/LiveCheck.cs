using System.Collections;
using System.IO;
using UnityEngine;

// Created only by -wave4-test <numeric id>. Never reads a control file during
// normal operation. The captures come from this Unity player alone.
internal sealed class LiveCheck
{
    public readonly string Folder;
    public int HiddenFrames, Repaints;
    public bool Frozen { get; private set; }
    readonly double deadline;
    readonly string command, log;
    readonly StreamWriter rows;
    int last;

    public LiveCheck(string folder, double now)
    {
        Folder = folder;
        Directory.CreateDirectory(Folder);
        command = Path.Combine(Folder, "command.txt");
        log = Path.Combine(Folder, "events.txt");
        deadline = now + 35;
        rows = new StreamWriter(Path.Combine(folder, "motion.csv"));
    }

    public void Log(string text) => File.AppendAllText(log, text + "\n");

    public string Command(double now)
    {
        if (now >= deadline) return "quit";
        if (!File.Exists(command)) return "";
        var text = File.ReadAllText(command).Trim();
        File.Delete(command);
        return text;
    }

    public void Playing(int segment)
    {
        if (segment == last) return;
        last = segment;
        Log("PLAYING " + segment);
    }

    public void Sample(BodyDriver body, FaceDriver face)
    {
        if (body == null) return;
        if (!written)
        {
            rows.WriteLine("time," + body.CsvHeader + "," + face.CsvHeader);
            written = true;
        }
        rows.WriteLine(Time.realtimeSinceStartupAsDouble.ToString("F6") + "," + body.CsvRow + "," + face.CsvRow);
    }
    bool written;

    public IEnumerator Shot(RenderTexture output)
    {
        Frozen = true;
        for (int i = 0; i < 3; ++i) yield return new WaitForEndOfFrame();
        Log($"FRAME {Time.frameCount} fallback={HiddenFrames} gui={Repaints}");
        var previous = RenderTexture.active;
        RenderTexture.active = null;
        if (Repaints > 0)
        {
            var window = new Texture2D(Screen.width, Screen.height, TextureFormat.RGB24, false);
            window.ReadPixels(new Rect(0, 0, Screen.width, Screen.height), 0, 0);
            File.WriteAllBytes(Path.Combine(Folder, "window.png"), window.EncodeToPNG());
            Object.Destroy(window);
        }
        else Log("UI_UNAVAILABLE");
        RenderTexture.active = output;
        var pixels = new Texture2D(output.width, output.height, TextureFormat.RGBA32, false);
        pixels.ReadPixels(new Rect(0, 0, output.width, output.height), 0, 0);
        RenderTexture.active = previous;
        File.WriteAllBytes(Path.Combine(Folder, "sender.png"), pixels.EncodeToPNG());
        Object.Destroy(pixels);
        Log("SHOT");
    }

    public void Close()
    {
        rows.Dispose();
        Log("CLOSED");
    }
}
