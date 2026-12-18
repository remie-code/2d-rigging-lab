# Wave 1 F　2Dの配信枠と実画像

**独立レビュー2回目で合格。** [合意](../../../architecture/stage-phase3-decisions.md)と[Wave 0の座標・引継ぎ条件](w0-f.md)に沿って、旧幅で切れた片目が、同じ倍率・姿勢で枠を左右に広げると収まることを実モデルで確認した。本人の普段の設定や配信環境は変更していない。

## 操作と移行

ControlのOverview → Outputs → Stage Frameで、Extra width per sideを **+270** にすると論理幅は1620になる。Output resolutionの **Full** なら1620×1920画素、**2/3** なら1080×1280画素。Apply Frameで確定し、OBSでは表示高さを揃えて比較する。変更した直後にOBSで配置を調整する場合がある。各モデルで繰り返す操作は不要。Discardは未適用の変更を破棄し、Reload Frameは保存済みの設定を読み直す。

- [設定部品](../../../../../apps/runtime-player/src/control/outputs/stage-frame-controls.tsx)は幅17段階と解像度4段階。変更前後の画素数を確認できる。選択肢にない有効な保存値も維持する。未確定の編集はOverviewを離れると破棄される。
- [設定の保存](../../../../../apps/runtime-player/src/main/outputs/output-frame-settings.ts)はStage別の `outputs/frame.json`。未設定時は論理・画素とも1080×1920。破損時は既定値と警告を表示し、再読込まで元ファイルを保護する。[適用処理](../../../../../apps/runtime-player/src/main/outputs/output-frame.ts)は送信中のSpout2だけを再起動し、失敗時は以前の枠での再開を試みる。保存前にも外部変更を照合するが、照合から置換までの間の外部書込は排除できない。
- 旧2Dの位置・倍率は **旧Spout2の構図を優先** する。[旧設定の共通読込](../../../../../apps/runtime-player/src/main/window-state/window-state-document.ts)がウィンドウ、モデル別構図、移行保留値を左上原点v1から中心原点v2へ一度だけ変換。旧Browserやプレビューが異なる比率だった場合、従来の見え方から変わる。[Stage Motion](../../../../../apps/runtime-player/src/main/stage-motion/stage-motion-transform.ts)と[自律の発話中の拡縮](../../../../../apps/runtime-player/src/main/stage-motion/stage-motion-runtime.ts)も従来の投影を保つよう表示時だけ補正する。
- [2D描画](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts)は基準枠でfitし、[共通の座標](../../../../../apps/runtime-player/src/shared/stage-frame.ts)で表示面に収め、最終出力の帯を透明にする。ドラッグ開始・拡縮の対象は枠内。枠線はプレビューだけ。Browserの推奨値は出力画素数を示す。
- 公開URLは維持。内部WebSocketはv2とし、旧版からの接続を拒否して再読込を案内する。**更新前からOBSに開いたままのBrowser Sourceは一度再読込する。** 旧版のページは切断後も最終画像を表示し続ける場合がある。新版での通常のモデル切替に再読込を要求しない。3D中の透明化と復帰はWave 3の確認対象。

## 実画像での照合

[試験手順と制約](../../../../../experiments/player-stage-phase3/frame/real/README.md)。Windows、Electron 42.4.1、ANGLE D3D11、RTX 4070 SUPER。Remie 2D rev 2242の複製と試験専用プロファイルを用いた。入力は再現用の固定値で、本人の収録や保存設定は使っていない。旧倍率1.75、pan (−171,260) はv2の (234,980) に移行。正面から顔Z=30、顔X=30、身体Z=10に変更し、傾き後の姿勢を固定した。

| 条件 | 確認したこと |
|---|---|
| 正面・1080×1920 | 頭部右端に9画素の余白 |
| 傾き・1080×1920 | 右辺に不透明・半透明画素が432個。片目が切れた |
| 傾き・1620×1920 | 旧枠の外にあった虹彩の赤い148画素が現れ、頭部右端に77画素の余白。旧枠と重なる領域のRGBA平均絶対差は0.00044階調未満 |
| 同じ範囲・1080×1280 | 両目の周囲を別々に照合し、2/3で予想した位置からのずれは両方とも横・縦0画素。全体の平均絶対差は約0.51階調 |
| 異なる画面比率 | Browser描画アダプターで1600×1920、1600×1280、1080×1600、プレビュー描画で1600×1280を比較。透明帯への漏れは0画素 |
| Spout2・3寸法 | 同じ隔離名を再使用。起動前に不在、送信中に実名・寸法・DXGI 28、停止後に再び不在。独立受信した計6,566,400画素でストレートαと白黒合成が基準に全画素一致 |

初回は正面の顎より下の長い髪13画素も測定していた。頭部の余白は y=400～1019 に絞り、片目の欠けを虹彩の色でも別に検出した。長い髪まで含む全身の余白ではない。最終結果は `experiments/player-stage-phase3/frame/real/local/run-hy6RKD/` の `comparison.png`、`build.json`、`render.json`、`report.json` と対応する画像。実素材・画像・ビルドはGit対象外。受信機のframe番号は0で、静止画の照合に限る。OBSや配信中の受信速度を測っていない。

## 実装の分離と再検査

Gnomeのcoords・bridge・browser・spout・uiが各実装を担当。ctest・ftestが製品テスト、realが隔離実画像試験を担当。Review-Sylphのfreviewが別コンテキストで照合した。

1. 初回レビューで、Discard後も前の失敗値を再試行できる問題、旧Browserの部分的なメッセージ受理、再起動時に他送信者を名簿から除去し得るSDKの一括掃除を指摘。再読込と適用を分離し、旧接続を通信開始時に拒否。送信ヘルパーの明示的掃除とSDK内部の通常経路の掃除を抑止した。
2. 再レビューで3点の修正と試験を照合。SDK原本・隔離用中間ファイル、ビルド5点・RGBA 11点のハッシュ、PNG 14点と比較画像を確認し、CPU試験7件を独立再実行して合格。最終の隔離ヘルパーはSHA-256 `D188E0AD00BB08F508472A304A167B6A45BDFA90CCFF025A8BC3AD940670DA99`。

Player全体を `apps/runtime-player` から次のコマンドで再検査した。初回の制限環境で一時ファイル保存が拒否され、保存できる条件で再実行した。A担当のIPC修正とプレビューの追加試験を含む最終結果は **196ファイルすべて合格、1,559件合格、2件スキップ**。スキップは外部モデルの指定が必要な自律動作の実データ試験。型検査・隔離先へのビルドも成功した。設定UIは選択・適用・破棄・再読込のイベントと表示をCPUで検査し、通常のControlウィンドウは操作していない。

```powershell
node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts --no-cache --minWorkers=2 --maxWorkers=4 --reporter=dot
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json --pretty false
$local = (Resolve-Path -LiteralPath ../../experiments/player-stage-phase3/frame/real/local).Path
$output = Join-Path $local ("player-w1-f-" + [Guid]::NewGuid().ToString())
node node_modules/electron-vite/bin/electron-vite.js build --outDir $output
```

最初の検証では相対パスを渡したため、rendererだけ `src` 起点で解決されて `apps/experiments/` 以下に9ファイルが出た。該当9件のみmain・preloadと同じ隔離先に移した。上記の絶対パスで再ビルドし、同じ隔離先にmain 1件、preload 4件、renderer 9件が揃うこと、renderer 9件のSHA-256がすべて初回と一致することを確認した。

## 後続への引継ぎ

[送信ヘルパーのビルド条件](../../../../../apps/runtime-player/native/spout2/README.md)に沿い、Wave 3の配布前に通常版も再ビルドする。旧版はinspectに非対応のため配布時検査で拒否する。SDKの原本は変えず、通常・隔離の両ビルドで既知ハッシュと対象件数を確認した中間ファイルだけを使用する。SDK同梱LICENSEとSpoutDX.cppの個別通知の年次差を配布時に確認する。Wave 4では、他Stageが起動中の同名割込み、名簿満杯やロック失敗が重なる場合のSDK内の登録失敗分岐、強制終了後の残留名簿、切替直後の受信画像を重点的に確認する。Wave 5までに実機での連続送受信、操作と負荷を確かめる。
