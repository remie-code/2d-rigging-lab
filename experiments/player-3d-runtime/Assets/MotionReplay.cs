using System;
using System.Collections;
using System.Globalization;
using System.IO;
using UnityEngine;

// Offline Wave 2 and 3. One sampled pose per player frame at most.
// No input sockets, sender, animation controller or live clock involved.
public sealed partial class MotionReplay : MonoBehaviour
{
    public GameObject subject;
    public bool dynamics;
    public bool looseHair;
    public bool pendulum;
    string Wave => dynamics ? "[Wave3]" : "[Wave2]";
    string directory;
    IEnumerator steps;
    Camera cameraRig;
    Texture2D pixels;
    GameObject actor;
    BodyDriver body;
    FaceDriver face;
    HairDriver hair;
    TieDriver tie;
    TieProfile profile;
    HairRear rear;
    MotionSample neutral;

    void Start()
    {
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        Application.targetFrameRate = 30;
        QualitySettings.vSyncCount = 0;
        var folder = looseHair ? "dynamics-hair" : dynamics ? "dynamics" : "motion";
        bool holding = pendulum && Array.IndexOf(Environment.GetCommandLineArgs(), "-pendulum-hold") >= 0;
        if (pendulum) folder = holding ? "pendulum-hold" : "dynamics-pendulum";
        if (dynamics && Array.IndexOf(Environment.GetCommandLineArgs(), "-" + folder + "-preview") >= 0)
            folder += "-preview";
        directory = Path.GetFullPath(Path.Combine(Application.dataPath, "../..", folder));
        subject.SetActive(false);
        cameraRig = GetComponent<Camera>();
        cameraRig.enabled = false;
        cameraRig.cullingMask = dynamics ? ~(1 << TieProfile.ReferenceLayer) : ~0;
        if (looseHair)
        {
            cameraRig.cullingMask &= ~(1 << HairRear.ReferenceLayer);
            rear = new HairRear(directory, pendulum, holding);
        }
        cameraRig.backgroundColor = new Color(.39f, .43f, .48f, 1);
        cameraRig.transform.SetPositionAndRotation(new Vector3(0, 1.33f, 2), Quaternion.Euler(0, 180, 0));
        cameraRig.fieldOfView = 28.6f;
        cameraRig.aspect = 720f / 840;
        cameraRig.farClipPlane = 5;
        cameraRig.allowMSAA = true;
        cameraRig.targetTexture = new RenderTexture(720, 840, 24, RenderTextureFormat.ARGB32,
            RenderTextureReadWrite.sRGB) { antiAliasing = 2 };
        pixels = new Texture2D(720, 840, TextureFormat.RGB24, false);
        Debug.Log(Wave + " fixed camera (0,1.33,2) looking -Z FOV 28.6 720x840");
        steps = holding ? Hold() : Replay();
    }

    void LateUpdate()
    {
        if (steps == null) return;
        try
        {
            if (steps.MoveNext()) return;
            steps = null;
            Debug.Log(Wave + " completed");
            Application.Quit();
        }
        catch (Exception ex)
        {
            steps = null;
            Debug.LogException(ex);
            Application.Quit(1);
        }
    }

    void ResetDrivers(int segment)
    {
        profile?.Dispose();
        profile = null;
        if (actor)
        {
            actor.SetActive(false);
            Destroy(actor);
        }
        actor = Instantiate(subject);
        actor.SetActive(true);
        body = new BodyDriver(actor.transform, neutral);
        face = new FaceDriver(actor.transform, neutral);
        if (dynamics)
        {
            hair = new HairDriver(actor.transform, original: !looseHair, pendulum: pendulum);
            rear?.Reset(subject, neutral, segment);
            tie = new TieDriver(actor.transform);
            if (segment == 5) profile = new TieProfile(subject, actor, neutral, directory);
        }
    }

    void Capture(string file)
    {
        var previous = RenderTexture.active;
        cameraRig.Render();
        RenderTexture.active = cameraRig.targetTexture;
        pixels.ReadPixels(new Rect(0, 0, pixels.width, pixels.height), 0, 0, false);
        RenderTexture.active = previous;
        File.WriteAllBytes(Path.Combine(directory, "frames", file + ".jpg"), pixels.EncodeToJPG(97));
    }

    IEnumerator Replay()
    {
        Directory.CreateDirectory(Path.Combine(directory, "frames"));
        var calibration = File.ReadAllLines(Path.Combine(directory, "neutral.csv"));
        var header = calibration[0].Split(',');
        neutral = MotionSample.Read(header, calibration[1].Split(','));
        using (var input = new StreamReader(Path.Combine(directory, "input.csv")))
        using (var output = new StreamWriter(Path.Combine(directory, "samples.csv")))
        using (var projection = dynamics ? new StreamWriter(Path.Combine(directory, "profile.csv")) : null)
        {
            string[] columns = input.ReadLine().Split(',');
            int segment = 0, index = 0;
            float previous = 0;
            string line;
            while ((line = input.ReadLine()) != null)
            {
                var fields = line.Split(',');
                var sample = MotionSample.Read(columns, fields, 1);
                if (sample.segment != segment)
                {
                    ResetDrivers(sample.segment);
                    if (segment == 0)
                    {
                        output.WriteLine("segment,time,tracked,dt," + string.Join(",", columns, 4, columns.Length - 4)
                            + "," + body.CsvHeader + "," + face.CsvHeader
                            + (dynamics ? "," + hair.CsvHeader + "," + tie.CsvHeader : ""));
                        if (dynamics) projection.WriteLine("segment,index,time," + tie.ProjectionHeader);
                    }
                    segment = sample.segment;
                    index = 0;
                    previous = 0;
                }
                float dt = sample.time - previous;
                previous = sample.time;
                body.Apply(sample, dt);
                face.Apply(sample, dt);
                hair?.Apply(dt);
                tie?.Apply(dt);
                rear?.Apply(sample, dt);
                profile?.Apply(sample, dt);
                output.WriteLine($"{segment},{fields[2]},{fields[3]},{dt:R},"
                    + string.Join(",", fields, 4, fields.Length - 4) + "," + body.CsvRow + "," + face.CsvRow
                    + (dynamics ? "," + hair.CsvRow + "," + tie.CsvRow : ""));
                bool side = profile != null && TieProfile.Requested(index);
                if (fields[0] == "1" || side)
                {
                    // Unity schedules skinned mesh updates after LateUpdate.
                    // Hold this exact sample through that phase before reading the camera.
                    yield return null;
                    if (fields[0] == "1") Capture($"{segment}-{index:D4}");
                    rear?.Capture(segment, index);
                    if (side) profile.Capture(index);
                    if (dynamics) projection.WriteLine($"{segment},{index},{fields[2]}," + tie.ProjectionRow);
                    if (segment == 7 && (index == 119 || index == 125 || index == 128 || index == 1301))
                    {
                        yield return null;
                        Capture($"hold-{segment}-{index:D4}");
                    }
                }
                index++;
            }
        }

        rear?.Dispose();
        if (dynamics) yield break;
        // Additional mean vowel poses have no measured timeline. Keep them separate.
        var vowels = File.ReadAllLines(Path.Combine(directory, "vowel-input.csv"));
        using (var output = new StreamWriter(Path.Combine(directory, "vowels.csv")))
        {
            output.WriteLine("label," + face.CsvHeader);
            string[] labels = { "neutral", "a", "i", "u", "e", "o" };
            for (int i = 0; i < labels.Length; i++)
            {
                ResetDrivers(i + 1);
                var sample = MotionSample.Read(header, vowels[i + 1].Split(','));
                for (int n = 1; n <= 60; n++)
                {
                    sample.time = n / 60f;
                    body.Apply(sample, 1f / 60);
                    face.Apply(sample, 1f / 60);
                }
                yield return null;
                Capture("vowel-" + labels[i]);
                output.WriteLine(labels[i] + "," + face.CsvRow);
            }
        }
    }
}
