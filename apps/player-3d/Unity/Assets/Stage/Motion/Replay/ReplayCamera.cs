#if STAGE_MOTION_REPLAY
using System;
using System.IO;
using UnityEngine;
using Object = UnityEngine.Object;

namespace RiggingLab.Stage3D.Motion
{
    // Match the reviewed offline capture, independent of the live Stage's framing and alpha output.
    internal sealed class ReplayCamera : IDisposable
    {
        readonly Camera camera;
        readonly Texture2D pixels;
        readonly string view;

        internal ReplayCamera(bool rear, bool close = false)
        {
            view = rear ? "rear" : "frames";
            camera = new GameObject(view).AddComponent<Camera>();
            camera.enabled = false;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(.39f, .43f, .48f, 1);
            camera.allowHDR = false;
            camera.allowMSAA = true;
            camera.transform.SetPositionAndRotation(
                rear ? new Vector3(0, 1.18f, -2.25f) : new Vector3(0, 1.33f, 2),
                rear ? Quaternion.identity : Quaternion.Euler(0, 180, 0));
            camera.fieldOfView = rear ? 30 : 28.6f;
            camera.aspect = 6f / 7;
            camera.farClipPlane = 5;
            int width = rear ? 480 : 720, height = rear ? 560 : 840;
            if (close)
            {
                width = 1200;
                height = 848;
                camera.aspect = (float)width / height;
                camera.fieldOfView = 22;
                camera.transform.position = new Vector3(0, 1.322f, 2);
                camera.backgroundColor = new Color(.248f, .248f, .248f, 1);
            }
            camera.targetTexture = new RenderTexture(width, height, 24, RenderTextureFormat.ARGB32,
                RenderTextureReadWrite.sRGB) { antiAliasing = close ? 4 : 2 };
            pixels = new Texture2D(width, height, TextureFormat.RGB24, false);
        }

        internal void Capture(string directory, string id)
        {
            var previous = RenderTexture.active;
            try
            {
                camera.Render();
                RenderTexture.active = camera.targetTexture;
                pixels.ReadPixels(new Rect(0, 0, pixels.width, pixels.height), 0, 0, false);
            }
            finally { RenderTexture.active = previous; }
            var path = Path.Combine(directory, view, id + ".jpg");
            using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write);
            var bytes = pixels.EncodeToJPG(97);
            stream.Write(bytes, 0, bytes.Length);
        }

        public void Dispose()
        {
            var texture = camera.targetTexture;
            camera.targetTexture = null;
            Object.Destroy(texture);
            Object.Destroy(pixels);
            Object.Destroy(camera.gameObject);
        }
    }
}
#endif
