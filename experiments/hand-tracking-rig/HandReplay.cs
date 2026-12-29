using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Runtime;
using UnityEngine;
using UnityEditor.SceneManagement;

public static class HandReplay
{
    const string Hash = "06e4373006af55d616f5fad2583c287c715a849290508161ccb7da830d28ece9";
    static readonly string[] Segments = { "talk", "raise", "wave", "gestures", "both", "touch", "return", "free" };

    public static void Run()
    {
        var project = Directory.GetParent(Application.dataPath);
        if (!project.Parent.FullName.Equals(@"C:\workspace\remie\private\hand-tracking\product\B", StringComparison.OrdinalIgnoreCase)
            || !Guid.TryParseExact(project.Name, "N", out _)) throw new InvalidDataException("Use replay.ps1");
        string path = project.FullName;
        EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        bool furisode = File.Exists(Path.Combine(path, "furisode"));
        var avatar = new StageAvatar(Path.Combine(path, "fingers", "model.stage3d.json"), null,
            furisode ? "19a2b2ff893a9809820a04d23bafbf2c694444863ded37aaac038930be6971a6" : Hash);
        var sleeves = furisode ? new[] { "L", "R" }.Select(side => {
            var arm = avatar.Bindings.Bones["LowerArm." + side];
            var root = arm.Find("Sode" + side + "_1");
            var end = root.GetComponentsInChildren<Transform>().Single(t => t.name == "Sode" + side + "_End");
            return (side, root, end, wrist: avatar.Bindings.Bones["Hand." + side]);
        }).ToArray() : null;
        int checks = HandTests.Run(path, avatar);
        int frames = 0;
        if (Directory.Exists(Path.Combine(path, Segments[0])))
        {
            var camera = new GameObject("Comparison camera").AddComponent<Camera>();
            camera.enabled = false;
            camera.transform.SetPositionAndRotation(new Vector3(0, 1.34f, 2), Quaternion.Euler(0, 180, 0));
            camera.fieldOfView = 24;
            camera.aspect = 16f / 9;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(.33f, .40f, .51f);
            camera.allowHDR = false;
            camera.targetTexture = new RenderTexture(960, 540, 24);
            var key = new GameObject("Key").AddComponent<Light>();
            key.type = LightType.Directional;
            key.transform.rotation = Quaternion.Euler(30, 145, 0);
            key.shadows = LightShadows.None;
            var pixels = new Texture2D(960, 540, TextureFormat.RGB24, false);
            // Bake every draw because all frames are rendered within one Editor tick.
            var meshes = new Dictionary<SkinnedMeshRenderer, Mesh>();
            foreach (var skin in avatar.Actor.GetComponentsInChildren<SkinnedMeshRenderer>())
            {
                var copy = new GameObject("Baked " + skin.name);
                copy.transform.SetParent(skin.transform, false);
                var mesh = new Mesh();
                mesh.MarkDynamic();
                copy.AddComponent<MeshFilter>().sharedMesh = mesh;
                copy.AddComponent<MeshRenderer>().sharedMaterials = skin.sharedMaterials;
                meshes.Add(skin, mesh);
                skin.enabled = false;
            }
            var restore = HandTests.RestorePoint(avatar);
            bool firstPair = File.Exists(Path.Combine(path, "first-pair"));
            foreach (var segment in Segments)
            {
                restore();
                foreach (var shape in avatar.Bindings.Shapes)
                    avatar.Bindings.ShapeRenderers[shape.Key].SetBlendShapeWeight(shape.Value, 0);
                var dir = Path.Combine(path, segment);
                var output = Directory.CreateDirectory(Path.Combine(dir, "right")).FullName;
                var motion = new StageMotion(avatar.Actor.transform, avatar.Bindings, avatar.Model.motion);
                var inbox = new StageHandInbox();
                var face = new Face();
                int frame = 0, drawn = 0;
                using var sleeveLog = furisode ? new StreamWriter(Path.Combine(dir, "sleeve.csv")) : null;
                sleeveLog?.WriteLine("frame,side,dropM,angleFromDownDeg,wristY,elbowY");
                foreach (string line in File.ReadLines(Path.Combine(dir, "right.jsonl")))
                {
                    var row = StageJson.ReadObject(line);
                    long now = (long)row["tUs"];
                    if ((int)row["frame"] != frame || now != (long)Math.Round(frame * 1e6 / 60))
                        throw new InvalidDataException("Invalid timeline");
                    foreach (JObject payload in (JArray)row["observations"])
                    {
                        var sample = payload["observation"];
                        long stamp = (long)sample["captureUs"];
                        if (stamp > now || (long)sample["ageUs"] != 0 || (bool)payload["motionMirror"] ||
                            !inbox.Accept(payload, stamp / 1000d)) throw new InvalidDataException("Invalid hand replay");
                        motion.ObserveHands(inbox.Read(stamp / 1000d));
                    }
                    motion.Tick(face.Read(row["face"] as JObject, now), inbox.Read(now / 1000d), 1f / 60);
                    if (furisode)
                    {
                        foreach (var sleeve in sleeves)
                        {
                            var delta = sleeve.end.position - sleeve.root.position;
                            double angle = Vector3.Angle(delta, Vector3.down);
                            if (double.IsNaN(angle) || delta.sqrMagnitude < 1e-6f) throw new InvalidDataException("Sleeve geometry");
                            sleeveLog.WriteLine(FormattableString.Invariant($"{frame},{sleeve.side},{-delta.y},{angle},{sleeve.wrist.position.y},{sleeve.root.parent.position.y}"));
                        }
                        if (frame % 10 != 0 && frame != 601) { frame++; continue; }
                    }
                    foreach (var entry in meshes) entry.Key.BakeMesh(entry.Value, false);
                    // Prime the camera without advancing observation, face or pose state.
                    if (frames == 0 && frame == 0)
                    {
                        camera.Render();
                        RenderTexture.active = camera.targetTexture;
                        pixels.ReadPixels(new Rect(0, 0, 960, 540), 0, 0, false);
                        RenderTexture.active = null;
                        foreach (var entry in meshes) entry.Key.BakeMesh(entry.Value, false);
                    }
                    camera.Render();
                    RenderTexture.active = camera.targetTexture;
                    pixels.ReadPixels(new Rect(0, 0, 960, 540), 0, 0, false);
                    RenderTexture.active = null;
                    using var file = new FileStream(Path.Combine(output, frame.ToString("D8") + ".png"), FileMode.CreateNew);
                    var png = pixels.EncodeToPNG();
                    file.Write(png, 0, png.Length);
                    drawn++;
                    frame++;
                    if (firstPair && frame == 2) break;
                }
                if (frame == 0) throw new InvalidDataException("Empty segment");
                if (furisode && (frame != 602 || drawn != 62)) throw new InvalidDataException("W2 length mismatch");
                frames += drawn;
                Debug.Log("Rendered " + segment + " " + drawn + " images over " + frame + " ticks");
                if (firstPair) break;
            }
        }
        File.WriteAllText(Path.Combine(path, "done"), $"PASS: {checks} motion checks, {frames} draws");
    }

    sealed class Face
    {
        StageInputCalibration calibration;
        StageInputSample sample;
        long seq = -1, last = -1;

        public StageInputFrame Read(JObject row, long now)
        {
            bool update = row != null && (long)row["seq"] != seq;
            if (update)
            {
                long stamp = (long)row["t_us"];
                if (stamp > now || (long)row["seq"] <= seq) throw new InvalidDataException("Invalid face timeline");
                seq = (long)row["seq"];
                if ((bool)row["tracked"])
                {
                    var pose = row["pose"];
                    Vector3 V(string name) => new Vector3((float)pose[name]["x"], (float)pose[name]["y"], (float)pose[name]["z"]);
                    var h = V("headDeg"); var p = V("positionM"); var l = V("leftEyeDeg"); var r = V("rightEyeDeg");
                    calibration ??= new StageInputCalibration(1, true, h, p, l, r);
                    sample = new StageInputSample(seq, stamp / 1000d, true, h, p, l, r,
                        pose["weights"].ToDictionary(w => (string)w["name"], w => (float)w["value"]), calibration);
                    last = stamp;
                }
                else sample = null;
            }
            bool tracked = sample != null && now - last <= 100000;
            return new StageInputFrame(tracked ? StageInputState.Tracking : StageInputState.Untracked,
                tracked && update, last < 0 ? 0 : (now - last) / 1e6, sample);
        }
    }
}
