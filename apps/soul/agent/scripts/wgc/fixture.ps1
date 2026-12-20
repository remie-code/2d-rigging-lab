# Synthetic windows only. No activation, desktop screenshots, keyboard or mouse events.
param([switch]$Listed)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;

public class Pattern : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
    protected override bool ShowWithoutActivation { get { return true; } }

    string marker;
    Pattern(string title, Color color, bool listed = false) {
        Text = title;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = new Rectangle(32, 32, 640, 360);
        BackColor = color;
        ShowInTaskbar = listed;
        Show();
    }

    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        if (marker == null) {
            e.Graphics.FillRectangle(Brushes.White, 0, 0, Width / 4, Height / 4);
        } else {
            e.Graphics.Clear(Color.White);
            using (var font = new Font("Yu Gothic UI", 24, FontStyle.Bold, GraphicsUnit.Pixel)) {
                e.Graphics.DrawString(marker, font, Brushes.Black, new RectangleF(16, 16, Width - 32, Height - 32));
            }
        }
    }

    static void Inspect(string encoded, bool countInk = false) {
        using (var input = new MemoryStream(Convert.FromBase64String(encoded)))
        using (var bitmap = new Bitmap(input)) {
            if (countInk) {
                int ink = 0;
                for (int y = 0; y < bitmap.Height; y += 2)
                    for (int x = 0; x < bitmap.Width; x += 2)
                        if (bitmap.GetPixel(x, y).R < 80) ink++;
                Console.WriteLine(ink);
                return;
            }
            var main = bitmap.GetPixel(bitmap.Width / 2, bitmap.Height / 2);
            var mark = bitmap.GetPixel(bitmap.Width / 8, bitmap.Height / 8);
            Console.WriteLine("{0} {1} {2} {3} {4} {5} {6} {7}", bitmap.Width, bitmap.Height,
                main.R, main.G, main.B, mark.R, mark.G, mark.B);
        }
    }

    public static void Run(string title, bool listed) {
        SetProcessDPIAware();
        Pattern target = new Pattern(title, Color.Red, listed);
        Pattern cover = null;
        Action report = () => Console.WriteLine(target.Handle.ToInt64());
        var input = new Thread(() => {
            for (;;) {
                var line = Console.ReadLine();
                if (line == null) { Application.Exit(); return; }
                if (line.StartsWith("ink ")) { Inspect(line.Substring(4), true); continue; }
                if (line.StartsWith("inspect ")) { Inspect(line.Substring(8)); continue; }
                target.Invoke(new Action(() => {
                    switch (line) {
                        case "green": target.BackColor = Color.Lime; break;
                        case "red": target.BackColor = Color.Red; break;
                        case "cover": cover = new Pattern(title, Color.Blue); cover.TopMost = true; break;
                        case "uncover": cover.Close(); cover = null; break;
                        case "resize": target.Size = new Size(800, 600); break;
                        case "large": target.Size = new Size(1280, 720); break;
                        case "minimize": ShowWindow(target.Handle, 7); break;
                        case "restore": ShowWindow(target.Handle, 4); break;
                        case "replace":
                            var old = target;
                            target = new Pattern(title, Color.Blue);
                            old.Close();
                            break;
                        default:
                            if (!line.StartsWith("marker ")) throw new InvalidOperationException();
                            target.marker = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(line.Substring(7)));
                            break;
                    }
                    target.Refresh();
                    report();
                }));
            }
        });
        input.IsBackground = true;
        report();
        input.Start();
        Application.Run();
    }
}
'@
[Pattern]::Run("Soul WGC fixture $PID  ", $Listed.IsPresent)
