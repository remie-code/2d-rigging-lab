using System;
using System.IO;
using RiggingLab.Stage3D.Contract;
using UnityEngine;

static class StageFrameTests
{
    static void Equal(Vector2 actual, Vector2 expected)
    {
        if (!(Vector2.Distance(actual, expected) < .002f))
            throw new Exception($"Expected {expected}, got {actual}");
    }

    static void Invalid(Action check)
    {
        try { check(); }
        catch (InvalidDataException) { return; }
        throw new Exception("Invalid frame or view accepted");
    }

    public static void Run()
    {
        Invalid(() => new StageFrame(1079, 1079, 1920));
        Invalid(() => new StageFrame(3841, 3841, 1920));
        Invalid(() => new StageFrame(1620, 1080, 1279));
        Invalid(() => new StageFrame(1920, 3000, 3000));
        Invalid(() => new StageView(0, 0, 0));
        Invalid(() => new StageView(1, float.NaN, 0));

        var wide = new StageFrame(1620, 1080, 1280);
        var rect = wide.Contain(1920, 1080);
        Equal(rect.size, new Vector2(911.25f, 1080));
        Equal(rect.center, new Vector2(960, 540));
        Equal(wide.Contain(405, 800).size, new Vector2(405, 480));
        var view = new StageView(1.25f, 320, -80);
        var anchor = new Vector2(-222, 333);
        var pinned = (anchor - view.pan) / view.zoomScale;
        view.ZoomAt(anchor, 2);
        Equal(pinned * view.zoomScale + view.pan, anchor);

        foreach (var frame in new[] { new StageFrame(1080, 1080, 1920), wide, new StageFrame(3840, 3840, 1920) })
        {
            var projection = Matrix4x4.Perspective(28.6f, frame.Aspect, .3f, 5);
            var matrix = view.Project(frame, projection);
            foreach (float z in new[] { 1.5f, 2f, 3f })
            {
                var point = new Vector2(.12f, -.19f);
                var clip = matrix * new Vector4(point.x, -point.y, -z, 1);
                var logical = new Vector2(clip.x * frame.logicalWidth, -clip.y * frame.logicalHeight) / (2 * clip.w);
                var expected = point * (960 * view.zoomScale / (z * Mathf.Tan(14.3f * Mathf.Deg2Rad))) + view.pan;
                Equal(logical, expected);
            }
        }
        Debug.Log("[Stage3D] PASS frame, view, projection and containment");
    }
}
