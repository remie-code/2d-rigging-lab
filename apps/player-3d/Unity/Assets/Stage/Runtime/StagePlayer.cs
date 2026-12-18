using System;
using System.Globalization;
using System.IO;
using RiggingLab.Stage3D.Contract;
using UnityEngine;
using UnityEngine.Rendering;

namespace RiggingLab.Stage3D.Runtime
{
    public sealed class StagePlayer : MonoBehaviour
    {
        StageAvatar avatar;
        StageRenderer stage;
        StageFrame frame;
        StageView view;
        string snapshot;
        bool dragging, ready;
#if STAGE_HOST
        StageHost host;
        StageWheel wheel;
#endif

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Launch()
        {
#if STAGE_MOTION_REPLAY
            if (Array.IndexOf(Environment.GetCommandLineArgs(), "-stageMotionReplay") >= 0) return;
#endif
            new GameObject("Stage3D").AddComponent<StagePlayer>();
        }

        void Start()
        {
            try
            {
                Debug.Log($"[Stage3D] {SystemInfo.graphicsDeviceName} {SystemInfo.graphicsDeviceType} {QualitySettings.activeColorSpace} {Application.unityVersion}");
                if (SystemInfo.graphicsDeviceType != GraphicsDeviceType.Direct3D11 ||
                    QualitySettings.activeColorSpace != ColorSpace.Linear || GraphicsSettings.currentRenderPipeline)
                    throw new InvalidOperationException("Expected D3D11 Linear Built-in");
                QualitySettings.vSyncCount = 0;
                Application.targetFrameRate = 60;
                var args = Environment.GetCommandLineArgs();
#if STAGE_HOST
                if (Array.IndexOf(args, "-stagePort") >= 0)
                {
                    SetBackground();
                    host = new StageHost(args);
                    Application.wantsToQuit += HidePreview;
                    return;
                }
#endif
                string Option(string name, string fallback = null)
                {
                    int i = Array.IndexOf(args, name);
                    if (i < 0) return fallback;
                    if (i + 1 >= args.Length) throw new ArgumentException("Missing value for " + name);
                    return args[i + 1];
                }
                snapshot = Option("-stageSnapshot");
                bool reference = Array.IndexOf(args, "-stageReference") >= 0;
                if (Application.isBatchMode && snapshot == null || reference && !Application.isBatchMode)
                    throw new ArgumentException("Batch mode requires -stageSnapshot and is required for -stageReference");
                if (snapshot != null && (!Path.IsPathFullyQualified(snapshot) || Path.GetExtension(snapshot) != ".png"))
                    throw new ArgumentException("Expected absolute .png path for -stageSnapshot");
                var size = Option("-stageFrame", "1080,1080,1920").Split(',');
                var pose = Option("-stageView", "1,0,0").Split(',');
                if (size.Length != 3 || pose.Length != 3) throw new ArgumentException("Expected frame W,PX,PY and view Z,X,Y");
                int Dimension(int i) => int.Parse(size[i], NumberStyles.None, CultureInfo.InvariantCulture);
                float Coordinate(int i) => float.Parse(pose[i], NumberStyles.Float, CultureInfo.InvariantCulture);
                frame = new StageFrame(Dimension(0), Dimension(1), Dimension(2));
                view = new StageView(Coordinate(0), Coordinate(1), Coordinate(2));
                var path = Option("-stageModel") ?? throw new ArgumentException("Missing -stageModel");
                avatar = new StageAvatar(path, Option("-stageModelId"), Option("-stageSha256"));
                stage = new StageRenderer(avatar.Model.camera);
                if (reference) frame = new StageFrame(1920, 1280, 1280);
                stage.SetFrame(frame);
                if (reference) stage.UseReferenceCamera();
                else stage.SetView(frame, view);
                if (snapshot == null) SetBackground();
            }
            catch (Exception e) { Fail(e); }
        }

        void SetBackground()
        {
#if STAGE_HOST
            if (!Application.isBatchMode) wheel = new StageWheel();
#endif
            var background = gameObject.AddComponent<Camera>();
            background.cullingMask = 0;
            background.clearFlags = CameraClearFlags.SolidColor;
            background.backgroundColor = new Color(.12f, .14f, .17f, 1);
        }

#if STAGE_HOST
        bool HidePreview()
        {
            if (host.Exited) return true;
            dragging = false;
            host.Hide();
            return false;
        }
#endif

        void LateUpdate()
        {
#if STAGE_HOST
            if (host != null)
            {
                host.Update(Time.unscaledDeltaTime);
                if (host.Exited)
                {
                    enabled = false;
                    Application.Quit(host.ExitCode);
                }
                return;
            }
#endif
            try
            {
                stage.Render();
                if (ready) return;
                if (snapshot != null) stage.Snapshot(snapshot);
                ready = true;
                Debug.Log($"[Stage3D] READY {avatar.Model.modelId} {avatar.Model.sha256} {stage.Output.width}x{stage.Output.height}");
                if (snapshot != null) Application.Quit();
            }
            catch (Exception e) { Fail(e); }
        }

        void OnGUI()
        {
            if (Screen.width <= 0 || Screen.height <= 0) return;
#if STAGE_HOST
            if (host != null)
            {
                try { if (host.Visible) DrawPreview(host.Frame, host.View, host.Output); }
                catch (Exception e) when (!(e is ExitGUIException)) { host.PreviewFailed(e); }
                return;
            }
#endif
            if (ready && snapshot == null) DrawPreview(frame, view, stage.Output);
        }

        void DrawPreview(StageFrame frame, StageView view, RenderTexture output)
        {
            var rect = frame.Contain(Screen.width, Screen.height);
            var e = Event.current;
#if STAGE_HOST
            if (wheel != null && wheel.Apply(frame, ref view)) SetView(view);
#endif
            if (e.type == EventType.Repaint)
            {
                // Preview-only matte marks the frame edge without changing output alpha.
                GUI.color = new Color(.39f, .43f, .48f, 1);
                GUI.DrawTexture(rect, Texture2D.whiteTexture);
                GUI.color = Color.white;
                GUI.DrawTexture(rect, output);
                return;
            }
            bool inside = rect.Contains(e.mousePosition);
            float scale = frame.logicalHeight / rect.height;
            if (e.type == EventType.MouseDown && e.button == 0) dragging = inside;
            if (e.type == EventType.MouseUp) dragging = false;
            if (e.type == EventType.MouseDrag && dragging)
                view.pan += e.delta * scale;
            else if (e.type == EventType.ScrollWheel && inside)
            {
#if STAGE_HOST
                if (wheel?.Active == true) return;
#endif
                view.ZoomAt((e.mousePosition - rect.center) * scale, view.zoomScale * Mathf.Pow(1.1f, -e.delta.y / 3));
            }
            else return;
            SetView(view);
            e.Use();
        }

        void SetView(StageView view)
        {
#if STAGE_HOST
            if (host != null) host.EditView(view);
            else
#endif
            {
                stage.SetView(frame, view);
                this.view = view;
            }
        }

        void OnApplicationFocus(bool focused)
        {
            if (!focused) dragging = false;
        }

        void Fail(Exception e)
        {
            enabled = false;
            Debug.LogError("[Stage3D] FAILED " + e);
            Application.Quit(1);
        }

        void OnDestroy()
        {
#if STAGE_HOST
            Application.wantsToQuit -= HidePreview;
            wheel?.Dispose();
            host?.Dispose();
#endif
            stage?.Dispose();
            avatar?.Dispose();
        }
    }
}
