import { runPowerShellScript } from "./powershell-exec.mjs";

const WINDOW_IDENTITY_PINVOKES = [
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);',
  '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
];

export function isWindowTarget(target) {
  return Number.isInteger(target?.pid) && target.pid > 0 && target.pid <= 0x7fffffff &&
    typeof target.hwnd === "string" && /^-?[1-9]\d{0,18}$/.test(target.hwnd) &&
    typeof target.processStartedAt === "string" && /^[1-9]\d{0,18}$/.test(target.processStartedAt);
}

export function parseWindowTargetStdout(stdout, title) {
  const [kind, detail = ""] = stdout.trim().split(/\r?\n/, 2);
  if (kind === "TARGET_OK") {
    const [pidText, hwnd, processStartedAt] = detail.split(":");
    const target = { title, pid: Number(pidText), hwnd, processStartedAt, key: detail };
    if (isWindowTarget(target)) return { target: Object.freeze(target) };
  }
  if (kind === "TARGET_MISSING") return { error: { kind: "notFound", message: "Selected window is absent" } };
  if (kind === "TARGET_AMBIGUOUS") return { error: { kind: "ambiguous", message: "Multiple windows have the selected title" } };
  return { error: { kind: "failed", message: "Could not identify the selected window" } };
}

export async function resolveWindowTarget(title, options = {}) {
  if (typeof title !== "string" || !title) throw new TypeError("Expected a non-empty window title");
  const encodedTitle = Buffer.from(title, "utf8").toString("base64");
  const { selection } = options;
  const processName = Buffer.from(selection?.processName ?? "", "utf8").toString("base64");
  const pin = isWindowTarget(selection) ? [selection.pid, selection.hwnd, selection.processStartedAt].join(":") : "";
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedTitle}'))`,
    "$sig = @'",
    "using System;",
    "using System.Collections.Generic;",
    "using System.Runtime.InteropServices;",
    "using System.Text;",
    "public static class EyesNative {",
    ...WINDOW_IDENTITY_PINVOKES,
    '  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback, IntPtr data);',
    '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int capacity);',
    "  private delegate bool EnumWindow(IntPtr hwnd, IntPtr data);",
    "  public static IntPtr[] FindVisibleWindows(string title) {",
    "    var matches = new List<IntPtr>();",
    "    var text = new StringBuilder(title.Length + 2);",
    "    bool completed = EnumWindows(delegate(IntPtr hwnd, IntPtr data) {",
    "      if (!IsWindowVisible(hwnd)) return true;",
    "      if (GetWindowText(hwnd, text, text.Capacity) > 0 &&",
    "          String.Equals(text.ToString(), title, StringComparison.InvariantCultureIgnoreCase)) matches.Add(hwnd);",
    "      return true;",
    "    }, IntPtr.Zero);",
    '    if (!completed) throw new InvalidOperationException("Could not enumerate top-level windows");',
    "    return matches.ToArray();",
    "  }",
    "}",
    "'@",
    "Add-Type -TypeDefinition $sig",
    "$matchesByTitle = @([EyesNative]::FindVisibleWindows($title))",
    `$wanted = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${processName}'))`,
    `$pin = '${pin}'`,
    "if ($wanted) {",
    "  $filtered = @()",
    "  foreach ($candidate in $matchesByTitle) {",
    "    [uint32]$idOfWindow = 0",
    "    [void][EyesNative]::GetWindowThreadProcessId($candidate, [ref]$idOfWindow)",
    "    $p = Get-Process -Id $idOfWindow -ErrorAction SilentlyContinue",
    "    if ($p -and $p.ProcessName -eq $wanted) {",
    "      $key = @($p.Id,$candidate.ToInt64(),$p.StartTime.ToFileTimeUtc()) -join ':'",
    "      if ($key -eq $pin) { $filtered = @($candidate); break }",
    "      $filtered += $candidate",
    "    }",
    "  }",
    "  $matchesByTitle = $filtered",
    "}",
    "if ($matchesByTitle.Count -eq 0) { Write-Output 'TARGET_MISSING'; exit }",
    "if ($matchesByTitle.Count -gt 1) { Write-Output 'TARGET_AMBIGUOUS'; exit }",
    "$window = $matchesByTitle[0]",
    "[uint32]$ownerId = 0",
    "[void][EyesNative]::GetWindowThreadProcessId($window, [ref]$ownerId)",
    "if ($ownerId -eq 0) { Write-Output 'TARGET_MISSING'; exit }",
    "$proc = Get-Process -Id $ownerId -ErrorAction SilentlyContinue",
    "if (-not $proc -or ($wanted -and $proc.ProcessName -ne $wanted)) { Write-Output 'TARGET_MISSING'; exit }",
    "$hwnd = $window.ToInt64()",
    "$startedAt = $proc.StartTime.ToFileTimeUtc()",
    "Write-Output 'TARGET_OK'",
    'Write-Output "$($proc.Id):${hwnd}:$startedAt"',
  ].join("\n");
  const result = await runPowerShellScript(script, { timeoutMs: 3000, ...options });
  if (result.aborted) return { error: { kind: "aborted", message: "Window resolution cancelled" } };
  if (result.timedOut) return { error: { kind: "timeout", message: "Window resolution timed out" } };
  if (result.code !== 0) return { error: { kind: "failed", message: result.stderr.trim().slice(0, 500) || "Window resolution failed" } };
  return parseWindowTargetStdout(result.stdout, title);
}
