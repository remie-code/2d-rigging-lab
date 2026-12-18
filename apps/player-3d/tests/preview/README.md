# Wave 3　隔離した Unity プレビューの操作試験

[プレビュー実装](../../Unity/Assets/Stage/Runtime/StagePlayer.cs)と[構図の変換](../../Unity/Assets/Stage/Contract/StageFrame.cs)を、起動元が受け取る `viewChanged` と比較する。Windows x64、PowerShell 7、Node.js を使う。このツールは Unity を起動しない。

## CPU 試験

リポジトリ直下で次を実行する。窓や GPU は使わない。

~~~powershell
.\apps\player-3d\tests\preview\test.ps1
~~~

製品名・専用 DLL の名簿キー、セッションの完全一致、PID を固定しての実行パス不一致の拒否を検査する。[Node 試験](expect.test.mjs)では縦と横のどちらで収まる場合も確認し、出力解像度の独立性、非中央での拡大と縮小、倍率制限、誤った構図の拒否を検査する。

負のスクリーン座標と符号付き16ビットの境界で往復変換を検査し、範囲を超える座標は拒否する。125%、150%、175% に相当するクライアント寸法では奇数幅の半ピクセルも含めて計算する。これらは CPU 上の模擬値で、モニターをまたいだ実機の動きは別途確認が必要。

## 統合試験からの呼び出し

呼び出し例は [preview-session.mjs](../preview-session.mjs)。自分で起動した隔離版 Stage3D 子の PID、実行ファイルの絶対パス、起動引数 `-stageSession` の値を別々の引数で渡す。セッションは小文字の16進32桁。子の認証トークンは不要。起動引数やセッション、失敗時のコマンド全文を記録しない。

~~~js
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expectedView, assertView } from "./expect.mjs";

const { stdout } = await promisify(execFile)("pwsh", [
  "-NoProfile", "-File", scriptPath, "-PlayerProcessId", String(pid),
  "-Executable", executable, "-Session", session, "-Action", "Wheel",
  "-OffsetX", "16", "-OffsetY", "-12"
], { windowsHide: true, timeout: 10000 });
const expected = expectedView(currentView, frame, JSON.parse(stdout));
assertView(receivedView, expected);
~~~

[window.ps1](window.ps1) は成功時に JSON を1行返す。操作の送信成功だけでは構図の変更を証明できない。親側で同じ子・期待したリビジョンの通知を待ち、[expect.mjs](expect.mjs)で内容を照合する。

| Action | 追加引数と返却値 |
|---|---|
| Inspect | 入力を送らず `visible`、`clientWidth`、`clientHeight` などを返す。非表示中でも確認可能 |
| Drag | `-DeltaX 48 -DeltaY 24` が既定。左ボタンの押下・移動・解放を指定窓へ送り、`deltaX` と `deltaY` を返す |
| Wheel | `-Notches 1` が既定。正は拡大、負は縮小。ホイール1目盛りを120単位として送り、`notches` を返す |

全操作で `action`、`playerProcessId` と窓の左上を原点とする開始位置 `x,y` を返す。`-OffsetX` と `-OffsetY` で中央からの相対ピクセル数を指定できる。既定は両方ゼロ。窓の右と下が正。構図は配信枠の表示倍率から逆算し、倍率差 0.00001、論理座標差 0.005 以内を許す。

[Window.cs](Window.cs) は対象プロセスのハンドルを保持し、実行パス・セッション・`app.info` の隔離製品名を確認する。`StageSpout.dll` には隔離用キーが両方あり、通常キーがどちらもないことを要求する。コピーされた配布版でも同じ配置を使う。対象 PID の `UnityWndClass` が一つだけ存在する場合に限って操作する。非表示・最小化・クライアント範囲外では入力を送らない。

窓の DPI コンテキストに一時的に検査スレッドを合わせ、ホイールの位置だけを `ClientToScreen` で変換して指定窓へ `PostMessage` する。各メッセージの送信直前に所有 PID と窓クラスを再確認する。システムのマウスやキーボードの操作、窓の前面化は行わない。
