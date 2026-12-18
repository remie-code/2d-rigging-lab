# Wave 0 F　配信枠と送信の引継ぎ

[合意](../../../architecture/stage-phase3-decisions.md)・[実施計画](../../orchestration/player-stage-phase3-plan.md)・[CPUでの計算例](../../../../../experiments/player-stage-phase3/frame/frame.mjs)・[試験](../../../../../experiments/player-stage-phase3/frame/frame.test.mjs)。

## 検証結果

**Wave 0 F 合格。独立レビュー1回、要修正差分なし。** 純関数をGnome `fproof`、試験を別のGnome `ftest` が担当し、Review-Sylph `freview` が既存の2D fit・変換と3Dカメラ、試験、引継ぎ条件を独立照合した。5件を再実行して全件合格。独自の1万例でも旧Spout2の計算との差は最大約1.46×10⁻¹¹、表示座標の往復誤差は最大約5.06×10⁻¹²。幅・画素数の上限、保存先案、旧Spout2を移行の基準とする選択は今回の設計判断。

Node v24.19.0でリポジトリ直下から `node --test experiments/player-stage-phase3/frame/frame.test.mjs`。5件中5件が合格。合成した2点を顔の両端に見立てた。旧設定の倍率1.25、pan (185,−320) をv2へ移すと (320,−80)。傾ける前の右端は旧Spout2と同じ (1010,280)。首を中心に約36.87°回すと、枠中心からの右端は (680,−510) に動く。

| 論理幅 | 出力画素 | 傾いた顔の右端の出力x | 右端の余白 | 両端の距離 | 両端の出力y |
|---:|---:|---:|---:|---:|---:|
| 1080 | 1080×1920 | 1220相当 | 140見切れ | 300相当 | 270・450 |
| 1260 | 1260×1920 | 1310相当 | 50見切れ | 300相当 | 270・450 |
| 1440 | 1440×1920 | 1400 | 40 | 300 | 270・450 |
| 1620 | 1620×1920 | 1490 | 130 | 300 | 270・450 |
| 1620 | 1080×1280 | 993.33 | 86.67 | 200 | 180・300 |

最終行の出力を高さ1920に揃えると直前の行と一致する。ほかに寸法・不正値の判定、縦横それぞれでfitが決まる旧2D、Browser相当の1280×960と405×800での帯・ドラッグ・拡縮、501×1200の小数境界を確認した。3Dは幅1080・1620・3840で同じ5点を比較。ワールド位置 (−0.12,1.45,0) からカメラに0.5近づくと、論理位置は (602.467,−362.467) から (696.623,−456.623) へ動く。どの幅でも同じ変化になる。

## AとCに渡す座標

Stageがモデルの種類にかかわらず次の `frame` を一つ持ち、StageとモデルIDの組ごとに `view` を持つ。例は左右に各270を足して出力画素数を縦横とも2/3にした状態。

```json
{
  "frame": {"logicalWidth":1620,"logicalHeight":1920,"pixelWidth":1080,"pixelHeight":1280},
  "view": {"coordinateSpace":"stage-frame-center-v2","zoomScale":1,"pan":{"x":0,"y":0}}
}
```

- 論理幅 W は1080～3840の整数、論理高さ H は1920。中心が原点で右下が正。上下は±960、左右は±W/2。幅が奇数なら両端は半単位になる。pan は有限の論理量、倍率 z は正の有限数で小数を保持する。手操作は従来の0.1～12倍。中央寄せは pan をゼロにし、リセットは加えて倍率を1にする。
- 出力の2辺は1～4096の整数、積は8,294,400以下、`pixelWidth × H = pixelHeight × W`。これは割当量を抑える暫定上限で、RGBA8一枚が最大33,177,600バイト。GPUの可否と速度は未測定。表示範囲を変更するときは、例えば出力高さ1280なら論理幅を3刻みにする。画素数は論理比を最大公約数で約分した整数対の倍数から選ぶ。端数の独立丸め・縦横の伸縮はしない。割当失敗や不正値は理由を返し、前の有効な設定を維持する。
- 2Dは[既存fit](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/stage-viewport.ts)を1080×1920の固定基準で計算。読込時のモデル境界の中心を B、寸法を b, h とし、`s = min(1080 × .84 / max(1,b), 1920 × .84 / max(1,h))`、論理位置は `z × s × (点 − B) + pan`。拡張前の幅ではクリップせず、最終枠だけで切る。追跡中も B と s は不変。顔が動くたびに境界を取り直さない。
- 3Dは[採用版の正面透視カメラ](../../../../../experiments/player-3d-runtime/Assets/LiveStage.cs)に合わせ、モデルごとの基準カメラと縦画角を固定。試験値は位置 (0,1.33,2)、yaw 180°、縦画角28.6°。aspect=W/Hで投影したクリップ座標 (X,Y,Z,w) を `(zX + 2 pan.x w/W, zY − 2 pan.y w/H, Z, w)` にしてからクリップ・透視除算する。Y反転はUnityの描画先補正と二重にしない。ズームでカメラを移動させず、前傾時の遠近感と奥行きの異なる点への共通の移動量を保つ。3Dの基準値はモデル固有で、試験値を全モデルへ固定しない。
- 幅 A、高さ D の表示面に `k=min(A/W,D/H)`、`表示座標=(A/2,D/2)+k×論理位置`。Spout2は画素寸法そのもの。Browserとプレビューはそれぞれの表示面に枠全体を中央配置し、外を必ず透明にクリップ。たとえば1620×1920を1920×1080で見ると幅911.25、左右各504.375が帯になる。Browser推奨寸法は出力画素数。窓のリサイズやDPIで配信構図を変更しない。ローカルの枠線・操作部品は配信に含めない。
- ポインタはCSSから表示面に一度だけ直し、開始点が帯なら操作を始めない。ドラッグは表示差分/kをpanに加算。カーソルの論理位置 P は上式の逆、拡縮後は `pan' = P − (P − pan) × z'/z`。閉じたプレビューの再表示時も同じ設定を使う。

## 旧2Dからの移行

[旧送信寸法](../../../../../apps/runtime-player/src/preload/spout2-contract.ts)と[旧変換](../../../../../apps/runtime-player/src/runtimes/two-d/renderer/stage-view-transform.ts)を基準とする。旧左上原点では中心 C=(540,960) も倍率 z で拡大する。新しい中心原点では `pan2=pan1+(z−1)×C` とすると全点で `z×(C+点)+pan1=C+z×点+pan2`。旧Browserやプレビューは窓ごとにfitが異なるため、任意の旧窓の見え方まで同時には復元できない。

- Stage別 `outputs/frame.json` に `{version:1,frame}` を独立保存する案。ファイルが存在しない時だけ論理・画素とも1080×1920から開始。既存ファイルの破損・欠損フィールドは未設定と混同せず、元ファイルを保護し警告と再読込を用意する。BrowserとSpout2の有効設定は保持する。
- [Stage選択の保存](../../../../../apps/runtime-player/src/main/stage/framing/stage-framing-store.ts)の全モデルと移行待ちの transform、[旧ウィンドウ設定](../../../../../apps/runtime-player/src/main/window-state/window-state-document.ts)の transform は、`stage-viewport-px-v1` だけを読込時に変換する。v2は再変換しない。未選択モデルも対象。再出力で同じIDなら継承し、別のIDには流用しない。読み取り不能を既定値で上書きせず、既存の保護・再試行経路を保つ。
- [Stage Motion](../../../../../apps/runtime-player/src/main/stage-motion/stage-motion-transform.ts)が有効な2Dでは表示用panに `(表示倍率−保存倍率)×C` と従来のX/Yオフセットを加え、旧Spout2の動きを保つ。これは各サンプルに適用し、手動の保存値には書き戻さない。Wave 1に移行前後の動的比較を含める。

## 同じ送信名の受け渡し

AがStage別の `RiggingLab-Stage-<slotName>`、世代、出力希望を保持する。2DはFの[既存ヘルパー](../../../../../apps/runtime-player/native/spout2/README.md)経由、3DはCがUnityから直接送る。どちらも同じ画素数・上下向き・ストレートαのRGBA8、DXGI 28。2Dの下から上の乗算済みRGBAは現行のヘルパーで一度だけ反転・変換する。3Dは[既存の独立受信結果](../player-3d-feasibility/w4-spout-3d.md)に合わせる。

1. 切替開始時に旧世代のフレーム・非同期読込を無効化。BrowserがONなら[セッションのclearRuntimeExport](../../../../../apps/runtime-player/src/main/broadcast-source/browser-source-session.ts)で絵・直近入力・差分を消し、再接続にも空状態を返す。URLを保ち、3D中は透明。2D復帰時は現世代の枠・変換・モデルを揃えてから描く。OFFの経路は起動しない。
2. 2Dは新規書き込みを止め、IPC切断、標準入力EOF、子のcloseまで待つ。3Dは出力停止指示と対応する `outputState(enabled=false,replyTo)`、終了指示、`stopped`、プロセス終了を待つ。単に3Dの送信をOFFにするときは解放確認後も描画を継続。強制終了や異常終了でも生存中の子が再発行できる状態では次に貸さない。
3. Stageから対象名の不在を照合。新側の送信を許可するまでUnityのreadyは描画のみ。2Dは最初の書き込み後の実名・寸法応答、3Dは指示に対応する `outputState(enabled=true,replyTo)` の実名・寸法を検証し、独立照合を通して送信中とする。変更後の画素寸法で再開する場合も旧サイズの遅延フレームを捨てる。プレビューは両出力OFFでも使え、閉じても送信は継続。2DのBrowser接続時の[既存のローカルライブ休止](../../../architecture/stage-phase2-decisions.md)と切断後の復帰を回帰確認する。
4. FがWave 1に用意する `inspectSpout2Sender(helperPath,name)` は同じヘルパーの `inspect NAME` を単発実行し、標準出力1行で `{state:"absent",name}` または `{state:"present",name,width,height,dxgiFormat}`。名簿と対象名の共有情報を照合し、存在時は[隔離受信機](../../../../../experiments/player-2d-spout/native/watch.cpp)と同様に実テクスチャ記述を確認する。アクティブ送信者へフォールバックしない。照会失敗・不整合・期限超過は不在と扱わず、次の送信を止め、他Stageと外部送信者をそのままにして再試行を提示する。

Klakのenabledや一覧、同名・同寸法だけでは競合時の所有者を確定できない。Cと共有した案はUnityからもSpout2 SDK 2.007.017を直接使い、SendTexture前後にGetNameを照合する。隔離版は[既存のビルド](../../../../../apps/runtime-player/native/spout2/build.ps1)と同じ `RiggingLabPhase2SenderList` と `RiggingLabPhase2Active`、専用名 `RiggingLab-Stage-test-<UUID>` を使う。Wave 2でCが実名・改名検出を確認し、Wave 4に同名を先取りされた場合や異常終了の試験を行う。未確認のまま正常と判定しない。切替中に最後の絵が受信側に残る時間・初回ゼロ画像・白黒背景の髪の縁・受信fpsも実受信で確認する。Wave 0ではこの経路を実行していない。

## Wave 1の編集範囲と後続確認

Fの対象は次の通り。`apps/runtime-player/src/` 起点で対応するテストも含む。Wave 3の共有ファイル統合はAが担当する。

| 対象 | 主なファイル |
|---|---|
| 共通契約と保存 | `preload/{runtime-player-bridge-contract,browser-source-status-contract,browser-source-transport-contract,spout2-contract,output-bridge-contract}.ts`、`main/window-state/window-state-document.ts`、`main/stage/framing/stage-framing-store.ts`、`main/outputs/` の枠保存・設定IPC |
| 描画・操作 | `runtimes/two-d/renderer/{stage-viewport,stage-view-transform,static-stage-canvas-renderer}.ts`、`stage/` のプレビュー、`main/stage-motion/{stage-motion-transform,stage-motion-transport}.ts` |
| 表示状態とBrowser | `main/stage/{runtime-player-stage,stage-output}.ts`、`main/broadcast-source/browser-source-session.ts`、`stage/browser-source/{browser-source-stage-renderer,browser-source-server-message}.ts`、`control/{browser-source-output-panel,outputs/output-panel}.tsx` |
| 送信 | `main/outputs/{output-manager,output-endpoint}.ts`、`main/outputs/spout2/{spout2-output,spout2-sender,spout2-inspect}.ts`、`outputs/spout2/spout2-renderer.ts`、`preload/spout2-preload.ts`、`../native/spout2/sender.cpp` |

Wave 1で実画像の傾き・透過・幅変更・画素変更・異比率表示・旧設定の読込保存を照合する。Wave 3で別モデルとの往復と同じURLへの復帰、Wave 4で出力4通りと解放の失敗、Wave 5で2D単独・3D併用時の負荷を確認する。この数値試験では実画像、実設定ファイル、GPU、Unity、OBSを使用していない。
