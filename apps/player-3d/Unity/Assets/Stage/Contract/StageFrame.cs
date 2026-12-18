using System;
using System.IO;
using UnityEngine;

namespace RiggingLab.Stage3D.Contract
{
    [Serializable]
    public struct StageFrame
    {
        public int logicalWidth, logicalHeight, pixelWidth, pixelHeight;

        public StageFrame(int width, int pixelsX, int pixelsY)
        {
            logicalWidth = width;
            logicalHeight = 1920;
            pixelWidth = pixelsX;
            pixelHeight = pixelsY;
            Validate();
        }

        public void Validate()
        {
            if (logicalWidth < 1080 || logicalWidth > 3840 || logicalHeight != 1920 ||
                pixelWidth < 1 || pixelHeight < 1 || pixelWidth > 4096 || pixelHeight > 4096 ||
                pixelWidth * pixelHeight > 8294400 || pixelWidth * logicalHeight != pixelHeight * logicalWidth)
                throw new InvalidDataException("Invalid frame dimensions or aspect ratio");
        }

        public float Aspect => (float)logicalWidth / logicalHeight;

        public Rect Contain(float width, float height)
        {
            float scale = Mathf.Min(width / logicalWidth, height / logicalHeight);
            var size = new Vector2(logicalWidth, logicalHeight) * scale;
            return new Rect((new Vector2(width, height) - size) * .5f, size);
        }
    }

    [Serializable]
    public struct StageView
    {
        public const string Space = "stage-frame-center-v2";
        public string coordinateSpace;
        public float zoomScale;
        public Vector2 pan;

        public StageView(float zoom, float x, float y)
        {
            coordinateSpace = Space;
            zoomScale = zoom;
            pan = new Vector2(x, y);
            Validate();
        }

        public void Validate()
        {
            if (coordinateSpace != Space || !(zoomScale > 0 && zoomScale <= float.MaxValue) ||
                !(Mathf.Abs(pan.x) <= float.MaxValue && Mathf.Abs(pan.y) <= float.MaxValue))
                throw new InvalidDataException("Invalid view coordinates or zoom");
        }

        public void ZoomAt(Vector2 anchor, float zoom)
        {
            zoom = Mathf.Clamp(zoom, .1f, 12f);
            pan = anchor - (anchor - pan) * (zoom / zoomScale);
            zoomScale = zoom;
        }

        // Apply the same translation at all depths, before homogeneous clipping.
        public Matrix4x4 Project(StageFrame frame, Matrix4x4 projection)
        {
            Validate();
            var clip = Matrix4x4.identity;
            clip.m00 = clip.m11 = zoomScale;
            clip.m03 = pan.x / frame.logicalWidth * 2f;
            clip.m13 = -pan.y / frame.logicalHeight * 2f;
            return clip * projection;
        }
    }
}
