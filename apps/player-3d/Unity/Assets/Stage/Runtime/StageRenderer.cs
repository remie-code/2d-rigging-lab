using System;
using System.IO;
using RiggingLab.Stage3D.Contract;
using RiggingLab.Stage3D.Format;
using UnityEngine;
using Object = UnityEngine.Object;

namespace RiggingLab.Stage3D.Runtime
{
    public sealed class StageRenderer : IDisposable
    {
        public RenderTexture Output { get; private set; }
        readonly Camera capture;
        readonly Light key;
        readonly Material resolve;
        RenderTexture large, transfer;

        public StageRenderer(StageCamera camera)
        {
            var shader = Resources.Load<Shader>("StageResolve");
            if (!shader || !shader.isSupported) throw new InvalidOperationException("Missing straight alpha shader");
            resolve = new Material(shader);
            key = new GameObject("Key").AddComponent<Light>();
            key.type = LightType.Directional;
            key.transform.rotation = Quaternion.Euler(30, 145, 0);
            key.shadows = LightShadows.None;
            capture = new GameObject("Capture").AddComponent<Camera>();
            capture.enabled = false;
            capture.clearFlags = CameraClearFlags.SolidColor;
            capture.backgroundColor = Color.clear;
            capture.allowHDR = capture.allowMSAA = false;
            capture.transform.SetPositionAndRotation(new Vector3(0, camera.heightM, camera.distanceM), Quaternion.Euler(0, 180, 0));
            capture.fieldOfView = camera.verticalFovDeg;
            capture.nearClipPlane = Mathf.Min(.3f, camera.distanceM / 4);
            capture.farClipPlane = camera.distanceM + 3;
        }

        static RenderTexture Allocate(int width, int height, int depth)
        {
            var texture = new RenderTexture(width, height, depth, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            if (texture.Create() && texture.width == width && texture.height == height) return texture;
            Object.Destroy(texture);
            throw new InvalidOperationException($"Cannot allocate render texture {width}x{height}");
        }

        public void SetFrame(StageFrame frame)
        {
            if (transfer) throw new InvalidOperationException("Release the sender before changing frame");
            frame.Validate();
            var next = Allocate(frame.pixelWidth, frame.pixelHeight, 0);
            RenderTexture source;
            try { source = Allocate(frame.pixelWidth * 2, frame.pixelHeight * 2, 24); }
            catch { Object.Destroy(next); throw; }
            capture.targetTexture = source;
            capture.aspect = frame.Aspect;
            Object.Destroy(large);
            Object.Destroy(Output);
            Output = next;
            large = source;
        }

        public void SetView(StageFrame frame, StageView view)
        {
            var perspective = Matrix4x4.Perspective(capture.fieldOfView, frame.Aspect, capture.nearClipPlane, capture.farClipPlane);
            capture.projectionMatrix = view.Project(frame, perspective);
        }

        // Orthographic reference only for comparing batch snapshots with Phase 1.
        public void UseReferenceCamera()
        {
            capture.ResetProjectionMatrix();
            capture.orthographic = true;
            capture.orthographicSize = .47f;
            capture.aspect = 1;
            capture.farClipPlane = 4.4f;
            capture.transform.position = new Vector3(0, 1.30f, 3);
            capture.transform.LookAt(new Vector3(0, 1.30f, 0));
        }

        public void Render()
        {
            var previous = RenderTexture.active;
            try
            {
                capture.Render();
                Graphics.Blit(large, Output, resolve);
            }
            finally { RenderTexture.active = previous; }
        }

        public RenderTexture PrepareTransfer()
        {
            if (!transfer) transfer = Allocate(Output.width, Output.height, 0);
            return transfer;
        }

        // Only the native sender needs D3D row order. Preview and snapshots
        // continue to use the unflipped straight-alpha output.
        public void CopyForSender()
        {
            var active = RenderTexture.active;
            bool write = GL.sRGBWrite;
            var filter = Output.filterMode;
            try
            {
                Output.filterMode = FilterMode.Point;
                GL.sRGBWrite = true;
                Graphics.Blit(Output, transfer, new Vector2(1, -1), new Vector2(0, 1));
            }
            finally
            {
                Output.filterMode = filter;
                GL.sRGBWrite = write;
                RenderTexture.active = active;
            }
        }

        public void ReleaseTransfer()
        {
            Object.Destroy(transfer);
            transfer = null;
        }

        public void Snapshot(string file)
        {
            var previous = RenderTexture.active;
            var pixels = new Texture2D(Output.width, Output.height, TextureFormat.RGBA32, false);
            try
            {
                RenderTexture.active = Output;
                pixels.ReadPixels(new Rect(0, 0, Output.width, Output.height), 0, 0);
                var bytes = pixels.EncodeToPNG();
                using var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write);
                stream.Write(bytes, 0, bytes.Length);
            }
            finally
            {
                RenderTexture.active = previous;
                Object.Destroy(pixels);
            }
        }

        public void Dispose()
        {
            if (capture)
            {
                capture.targetTexture = null;
                Object.Destroy(capture.gameObject);
            }
            if (key) Object.Destroy(key.gameObject);
            ReleaseTransfer();
            Object.Destroy(large);
            Object.Destroy(Output);
            Object.Destroy(resolve);
        }
    }
}
