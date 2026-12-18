using System;
using UnityEngine;

// Local preview only. The sender reads the model texture before OnGUI.
public sealed class RuntimePanel
{
    public const int Height = 96;

    internal readonly struct Layout
    {
        public readonly int Left, Right, Gap, Size, Badge, Sender, ModeWidth, SendWidth;
        public int StatusWidth => Right - Left - Badge - Gap - Sender;
        public int QuitWidth => Right - Left - 3 * Gap - 2 * ModeWidth - SendWidth;

        public Layout(int width)
        {
            int inset = width < 440 ? 6 : 14;
            Left = Math.Max(inset, (width - 760) / 2);
            Right = width - Left;
            Gap = width < 440 ? 5 : 8;
            Size = width < 360 ? 13 : width < 440 ? 15 : 16;
            Badge = width < 440 ? 54 : 76;
            Sender = width < 560 ? 0 : 128;
            int available = Right - Left - 3 * Gap;
            ModeWidth = available / 4;
            SendWidth = available / 3;
        }
    }

    static readonly Color Ink = new Color32(21, 29, 43, 255);
    static readonly Color Text = new Color32(241, 246, 255, 255);
    static readonly Color Muted = new Color32(163, 177, 197, 255);
    static readonly Color Slate = new Color32(52, 66, 88, 255);
    static readonly Color Mint = new Color32(109, 226, 199, 255);
    static readonly Color Blue = new Color32(165, 199, 255, 255);
    static readonly Color Amber = new Color32(255, 206, 127, 255);
    static readonly Color Coral = new Color32(255, 153, 145, 255);

    GUIStyle type;
    readonly GUIContent content = new GUIContent();

    internal static bool CanCalibrate(bool live, bool tracking, bool calibrating) =>
        live && tracking && !calibrating;

    internal static bool Error(string status) =>
        status.Contains("失敗") || status.Contains("エラー") || status.Contains("途絶") ||
        status.Contains("中断") || status.Contains("読み込めず");

    static void Fill(Rect rect, Color color, float radius = 0)
    {
        if (Event.current.type == EventType.Repaint)
            GUI.DrawTexture(rect, Texture2D.whiteTexture, ScaleMode.StretchToFill, true, 0, color, 0, radius);
    }

    void Label(Rect rect, string text, int size, Color color, TextAnchor align = TextAnchor.MiddleCenter)
    {
        if (Event.current.type != EventType.Repaint) return;
        content.text = text;
        type.alignment = align;
        type.normal.textColor = color;
        type.fontSize = size;
        if (align == TextAnchor.MiddleLeft)
        {
            while (type.fontSize > 12 && type.CalcSize(content).x > rect.width) type.fontSize--;
            type.wordWrap = true;
        }
        GUI.Label(rect, content, type);
        type.wordWrap = false;
    }

    void Button(Rect rect, string caption, int size, Action action, bool active = false)
    {
        bool hover = action != null && rect.Contains(Event.current.mousePosition);
        Color background = active ? Mint : Slate;
        if (hover) background = Color.Lerp(background, Color.white, .14f);
        if (action == null) background = Color.Lerp(Slate, Ink, .55f);
        Fill(rect, background, 7);
        Label(rect, caption, size, action == null ? Muted : active ? Ink : Text);
        // Keep the control IDs stable if tracking drops between press and release.
        bool enabled = GUI.enabled;
        GUI.enabled = enabled && action != null;
        bool clicked = GUI.Button(rect, GUIContent.none, GUIStyle.none);
        GUI.enabled = enabled;
        if (clicked) action?.Invoke();
    }

    public void Draw(string status, bool live, bool tracking, bool calibrating, bool sending,
                     Action toggleMode, Action calibrate, Action toggleSender, Action quit)
    {
        if (Screen.width < 40 || Screen.height < Height) return;
        if (type == null)
        {
            type = new GUIStyle
            {
                font = Font.CreateDynamicFontFromOSFont(
                    new[] { "Meiryo", "メイリオ", "Yu Gothic", "游ゴシック", "MS Gothic" }, 16),
                clipping = TextClipping.Clip
            };
        }
        int y = Screen.height - Height;
        var ui = new Layout(Screen.width);
        Fill(new Rect(0, y, Screen.width, Height), Ink);
        Fill(new Rect(0, y, Screen.width, 1), Slate);
        var badge = new Rect(ui.Left, y + 9, ui.Badge, 27);
        Fill(badge, live ? Mint : Blue, 6);
        Label(badge, live ? "ライブ" : "再生", ui.Size - 1, Ink);

        var message = new Rect(badge.xMax + ui.Gap, y + 1, ui.StatusWidth, 43);
        Color tone = Error(status) ? Coral : calibrating || (live && !tracking) ? Amber : Text;
        Label(message, status, ui.Size, tone, TextAnchor.MiddleLeft);
        if (ui.Sender != 0)
            Label(new Rect(ui.Right - ui.Sender, y + 1, ui.Sender, 43),
                  sending ? "Spout2 送信中" : "Spout2 停止中", 15, sending ? Mint : Muted, TextAnchor.MiddleRight);

        int x = ui.Left;
        Button(new Rect(x, y + 45, ui.ModeWidth, 40), live ? "記録を再生" : "ライブへ", ui.Size, toggleMode);
        x += ui.ModeWidth + ui.Gap;
        Button(new Rect(x, y + 45, ui.ModeWidth, 40), calibrating ? "校正中" : "正面校正", ui.Size,
               CanCalibrate(live, tracking, calibrating) ? calibrate : null);
        x += ui.ModeWidth + ui.Gap;
        Button(new Rect(x, y + 45, ui.SendWidth, 40), sending ? "Spout2 を停止" : "Spout2 を開始",
               ui.Size, toggleSender, sending);
        x += ui.SendWidth + ui.Gap;
        Button(new Rect(x, y + 45, ui.QuitWidth, 40), "終了", ui.Size, quit);
    }
}
