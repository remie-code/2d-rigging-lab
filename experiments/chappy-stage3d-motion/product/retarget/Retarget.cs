using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using RiggingLab.Stage3D.Motion;
using RiggingLab.Stage3D.Runtime;
using UnityEditor;
using UnityEngine;

public static class Retarget
{
    static string work;
    const string Bundle = "19a2b2ff893a9809820a04d23bafbf2c694444863ded37aaac038930be6971a6";

    public static void Run()
    {
        try
        {
            work = Directory.GetParent(Application.dataPath).Parent.FullName;
            var avatar = new StageAvatar(Path.Combine(work,"model","model.stage3d.json"), "remie-v1.8-furisode", Bundle);
            var actor = avatar.Actor.transform;
            foreach (var skin in actor.GetComponentsInChildren<SkinnedMeshRenderer>())
            {
                var mesh = new Mesh();
                skin.BakeMesh(mesh, false);
                var points = mesh.vertices.Select(v => skin.transform.position + skin.transform.rotation * v).ToArray();
                Debug.Log($"SKINHEIGHT {skin.name} {points.Min(v=>v.y)} {points.Max(v=>v.y)} {skin.transform.lossyScale}");
                UnityEngine.Object.DestroyImmediate(mesh);
            }
            var source = JObject.Parse(File.ReadAllText(Path.Combine(work, "plan.json")));
            var original = StageMotionLibrary.Load((JObject)source["original"], avatar.Model, avatar.Bindings, actor);
            var motion = new StageMotion(actor, avatar.Bindings, avatar.Model.motion);
            using var player = new StageAutonomous(42);
            var body = player.Activate((JObject)source["body"], true, avatar.Model, avatar.Bindings, actor, motion);
            var results = new JObject {
                ["original"] = original.Capabilities, ["body"] = body,
                ["playback"] = Play(player, avatar.Bindings, original.Calibration, (JArray)source["cases"])
            };
            File.WriteAllText(Path.Combine(work, "results.json"), results.ToString());
            EditorApplication.Exit(0);
        }
        catch (Exception e) { Debug.LogException(e); EditorApplication.Exit(1); }
    }

    static JArray Play(StageAutonomous player, StageBindings rig, StageCalibrationBindings profile, JArray cases)
    {
        var head = rig.Bones["Head"];
        var wrist = rig.Bones["Hand.R"];
        var tip = rig.Fingers["Index3.R"];
        var contact = profile.Calibration.contacts.chinRight.headPointM;
        var goal = new Vector3(contact[0], contact[1], contact[2]);
        var inbox = new StageAutonomousInbox();
        var rows = new JArray();
        var key = new GameObject("Key").AddComponent<Light>();
        key.type = LightType.Directional;
        key.transform.rotation = Quaternion.Euler(30, 145, 0);
        var cam = new GameObject("Review").AddComponent<Camera>();
        cam.enabled = cam.allowHDR = false;
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(.229f, .224f, .271f, 1);
        int frame = 0, section = 0, selection = 0;
        double Now() => frame * 1000.0 / 30;
        void Tick(JObject neutral)
        {
            var wire = JObject.FromObject(new {
                frameSeq = frame + 1, mouth = new { a = 0, i = 0, u = 0, e = 0, o = 0, open = 0 }
            });
            wire["neutral"] = neutral;
            inbox.AcceptFrame(wire, Now());
            player.Tick(inbox, Now(), 1f / 30);
            if (player.FrameSequence != ++frame) throw new InvalidDataException("Stale frame");
        }
        foreach (JObject test in cases)
        {
            string id = (string)test["id"], kind = (string)test["kind"];
            int frames = (int)Math.Ceiling((double)test["durationMs"] * 30 / 1000);
            for (int i = 0; i < 45; i++) Tick(null);
            JObject neutral = null;
            if (kind == "speech")
            {
                var entry = JObject.FromObject(new { owner = 1, generation = 1, sectionIndex = section++, op = "begin" });
                inbox.AcceptEvent(entry, Now());
                entry["op"] = "play";
                entry["performanceId"] = test["performanceId"];
                entry["attentionTargetId"] = test["attentionTargetId"];
                entry["clipId"] = id;
                inbox.AcceptEvent(entry, Now());
            }
            else
            {
                neutral = JObject.FromObject(new { owner = 1, generation = 1, selectionSeq = ++selection,
                    poseId = kind == "temporary" ? "listen-tilt" : id });
                if (kind == "temporary")
                {
                    for (int i = 0; i < 45; i++) Tick(neutral);
                    neutral["selectionSeq"] = ++selection;
                    neutral["gestureId"] = id;
                }
            }
            float feet = 0, error = 0, index = 0, handTravel = 0, headTurn = 0;
            var start = wrist.position;
            var gaze = head.rotation;
            int held = 0;
            float peak = id == "cinema-chin" ? .8f : 1f;
            for (int i = 0; i < frames; i++)
            {
                Tick(neutral);
                bool applied = kind == "speech" ? player.PlaySeq == section && Math.Abs(player.ClipMs - i * 1000.0 / 30) < .01
                    : kind == "temporary" ? player.GestureId == id && player.PoseId == "listen-tilt" : player.PoseId == id;
                if (!applied) throw new InvalidDataException($"Missing {id} at {i}");
                feet = Mathf.Max(feet, player.FootSlipMm);
                handTravel = Mathf.Max(handTravel, Vector3.Distance(start, wrist.position) * 1000);
                headTurn = Mathf.Max(headTurn, Quaternion.Angle(gaze, head.rotation));
                if (player.Contact >= peak - .00001f)
                {
                    held++;
                    error = Mathf.Max(error, player.WristErrorMm);
                    index = Mathf.Max(index, Vector3.Distance(tip.position, head.position + head.rotation * goal) * 1000);
                }
                if (id == "wonder-ponder-v1" && i == 108 || id == "cinema-chin" && i == 180 ||
                    id == "wave-right" && i == 30 || id == "listen-tilt" && i == 29 ||
                    id == "cinema-lean" && i == 180)
                {
                    Debug.Log($"INDEX {id} {(Quaternion.Inverse(wrist.rotation) * (tip.position - wrist.position)).ToString("F7")}");
                    Capture(cam, id, head.root);
                }
            }
            rows.Add(JObject.FromObject(new { id, frames, held, feet, error, index, handTravel, headTurn }));
        }
        return rows;
    }

    // The whole sweep runs in a single Editor update. Force a new skin for each
    // sample, otherwise Camera.Render can reuse the first pose of that update.
    static void Capture(Camera camera, string id, Transform root)
    {
        var skins = root.GetComponentsInChildren<SkinnedMeshRenderer>();
        var copies = new GameObject("Snapshot");
        foreach (var skin in skins)
        {
            var copy = new GameObject(skin.name);
            copy.transform.SetParent(copies.transform);
            copy.transform.SetPositionAndRotation(skin.transform.position, skin.transform.rotation);
            var mesh = new Mesh();
            skin.BakeMesh(mesh, false);
            copy.AddComponent<MeshFilter>().sharedMesh = mesh;
            copy.AddComponent<MeshRenderer>().sharedMaterials = skin.sharedMaterials;
            skin.enabled = false;
        }
        Shot(camera, id + "-front", 0, 1.33f, 1f, 540, 960);
        Shot(camera, id + "-side", 60, 1.33f, .82f, 640, 720);
        Shot(camera, id + "-full", 0, .87f, 1.94f, 540, 960);
        foreach (var mesh in copies.GetComponentsInChildren<MeshFilter>())
            UnityEngine.Object.DestroyImmediate(mesh.sharedMesh);
        UnityEngine.Object.DestroyImmediate(copies);
        foreach (var skin in skins) skin.enabled = true;
    }

    static void Shot(Camera camera, string name, float angle, float level, float height, int width, int pixels)
    {
        var target = new Vector3(0, level, 0);
        camera.transform.position = target + Quaternion.Euler(0, angle, 0) * Vector3.forward * 2;
        camera.transform.LookAt(target);
        camera.aspect = (float)width / pixels;
        camera.fieldOfView = 2 * Mathf.Atan(height / 4) * Mathf.Rad2Deg;
        var rt = RenderTexture.GetTemporary(width, pixels, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB, 4);
        var previous = RenderTexture.active;
        camera.targetTexture = rt;
        camera.Render();
        RenderTexture.active = rt;
        var pic = new Texture2D(width, pixels, TextureFormat.RGB24, false);
        pic.ReadPixels(new Rect(0, 0, width, pixels), 0, 0);
        File.WriteAllBytes(Path.Combine(work, name + ".jpg"), pic.EncodeToJPG(95));
        RenderTexture.active = previous;
        camera.targetTexture = null;
        RenderTexture.ReleaseTemporary(rt);
        UnityEngine.Object.DestroyImmediate(pic);
    }
}
