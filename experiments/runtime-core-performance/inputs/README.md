# Wave 0 の共通入力

Node 24.19.0、リポジトリ直下の PowerShell で確認した。Player や UDP 受信を起動せず、既存ファイルだけを読み取る。実モデル、録画、生成物は Git に追加しない。

```powershell
$inputs = 'experiments/runtime-core-performance/inputs'
node --test "$inputs/inputs.test.mjs"
# 初回だけ。既存の w0 があれば別の新しい名前を指定する。
node "$inputs/generate.mjs" w0
# ローカル検証。別名で生成し w0 とバイト比較する。生成物は local/check-<UUID>/ に残る。
$env:CHECK_LOCAL_INPUTS = '1'
node --test "$inputs/inputs.test.mjs"
Remove-Item Env:CHECK_LOCAL_INPUTS
```

CI では個人データを必要としない最初のテストコマンドだけを使う。sample.json は形式を検証する架空の2フレームで、負荷や造形の評価には使わない。生成は新しい local/ 直下のディレクトリを排他的に作り、既存の名前やパス指定を拒否する。

## 読み出し

```js
import { readInput } from "./inputs/read.mjs";
const { modelId, frames, config, inputId, settingsId } =
  await readInput(new URL("./inputs/local/w0/self.json", import.meta.url));
```

上は experiments/runtime-core-performance/ 直下からの例。chappy.json も同じ形式。各モデルを新規インスタンス、既定バリアント、既定物理で開始する。frameIndex は0始まりの連番。先頭の deltaTimeMs は0、以降は前フレームからの経過ミリ秒。parameterValues を Stage の authoredParameterValues にそのまま渡し、状態を次フレームに引き継ぐ。代表フレームも先頭から順に評価する。readInput は構造、順序、有限値を検証し、モデル照合は呼び出し側で行う。inputId と settingsId はそれぞれ frames と config を JSON.stringify した UTF-8 の SHA-256。config.modelSha256 は manifest と model をこの順に持つオブジェクトの同じハッシュ。テクスチャは含まない。

## 本人 self-r2242

RIGGING_ROOT の既定値は C:/workspace/remie/rigging。second-rigging-6-sol/runtime-export を使用する。%APPDATA%/@private-2d-rigging-lab/runtime-player/slots/tracking-default/startup-state/runtime-player-startup.json の lastRuntimeExportDirectory が一致するため、同スロットの input-profiles/ifacialmocap/profiles.json の有効な校正と、モデル識別子に対応する保存済み割当を復元する。校正、解決した割当、各録画のハッシュを記録する。母音推定は有効。録画に手動の中立姿勢取得の記録はないため sessionNeutral は null。身体追従と母音推定の状態は先頭で新規作成する。

experiments/player-tracking-recorder/recordings/1.json から 7.json の全5,699件を現行の parseIFacialMocapFrame、normalizeIFacialMocapParsedFrame、createRuntimeParameterFrame に通した。区間の開始番号は 0、600、1200、1800、2400、3000、3899。公称95秒の各区間を休憩なしで連結し、各区間の記録時刻にそれまでの公称時間を加える。最初から最後の受信まで94,990.6512 ms。区間境界でも状態を保持する。実行時の描画負荷による最新入力への集約はこの列では再現しない。

trackingStatus が0の受信は677件。1252–1799、1935–1991、2094–2151、4067–4080 が該当し、復帰は 1800、1992、2152、4081。最初の復帰は区間境界をまたぐ。受信した値を同じ処理に渡し、補間や破棄を加えない。無受信や実機の再接続の試験は含まない。顔の左右角は 1242、2738、開口は 4955 が代表例。

## チャッピー chappy-r844

astra-chan/exports/astra-chan-runtime の直接入力対象と既定値を使う。実会話や録画は使わず、Player 同梱の動作を SpeechMotionPlayback で60 Hz、10秒、両端を含む601件にした。0 で glance-game を開始し、113 で顔を横に向け、180 で動作中に shared-laughter-partner-v1 を開始する。305 で笑いが最大になり、600 で笑いは0に戻る。最後の顔の角度には戻り動作がわずかに残る。Stage の移動・拡縮、音声、ランダムな自律選択は含めず、モデルの入力値だけを評価する。
