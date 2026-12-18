# Wave 2 E　小窓と共通設定窓の独立レビュー

**W2合格。長文と実窓寸法の2件を修正後に再検証した。** [比較条件](w0-e.md)・[検出試験](w1-e.md)・[再現手順](../../../../../experiments/player-stage-phase5/screens/README.md)。以下の試行名は追跡外の `apps/runtime-player/local/Phase5/screens/` 以下。実装画面の状態は合成し、実窓の寿命は別の隔離試験で確認した。

## 製品画面と操作

[ビルド](../../../../../experiments/player-stage-phase5/screens/build.mjs)は製品のelectron-vite設定で新規ディレクトリへ出力。[撮影](../../../../../experiments/player-stage-phase5/screens/capture.mjs)はcontrolとsettingsの各HTMLと資産をオフラインのChromiumに渡す。[模擬IPC](../../../../../experiments/player-stage-phase5/screens/renderer-bridge.mjs)が人物・受信・接続・出力の状態を供給し、操作を記録する。

- `node --test experiments/player-stage-phase5/screens/renderer.test.mjs` を独立再実行。実装担当の `renderer-CnMzMJ` と独立試行 `renderer-jhsN1t` で13件のPNG・測定結果・対照表・共有用画像が全ファイル一致。2倍の `main.png` は左右の `1.png` と `2.png` を余白付きで並べたもの。両窓を画素単位で照合した。2倍は共有時の読みやすさのために選んだ。
- [小窓案](../../../screens/player-stage-phase5/main.png)と同じ順で人物・接続・本人の正面合わせ・出力を確認できる。反転を設定へ移し、停止ボタンと正面の静止時間・保存先を表示。長文・待受失敗・一時ポート・両出力異常でもStage表示は右端に残る。人物画像と頭文字は試験用。正面合わせ、姿の往復、手動停止・開始、再試行と窓操作の呼出先を照合した。
- `3.png` は[設定案](../../../screens/player-stage-phase5/characters.png)の共通部分を評価。左ナビと下端のStage表示、人物と衣装の階層、使用中の印が読み取れる。現時点では「登録・詳細」が既存画面の入口。人物追加とモデル追加を分ける管理画面など、設定の全機能はW3で確認する。

## 長い同名の人物と衣装

独立にメモリ上で名簿を62人に拡張した。人物名は「長い名前」12回にAを90字、衣装名は「LongOutfit」10回に「上着・衣装」6回を付けた。初回の `build-oX6Tdl` では440 DIP幅の窓で本文が本人2948、相方2890に広がり、姿とStageの操作が外へ出た。[グリッド幅の修正](../../../../../apps/runtime-player/src/styles/player.css)後の `build-lqXqL9` で両役の100・125・150%を確認した。

本文は440に収まり、人物名は本人154、相方212の幅で省略。[一覧](../../../../../apps/runtime-player/src/control/selection/character-picker.tsx)は幅394で全文を折り返し、横あふれなし。本人183件、相方は3Dを除く122件の操作名がすべて区別できた。End・Homeで末尾・先頭へ移動し、Escと末尾選択の両方で起点へ復帰した。選択応答を300ms遅らせても待機中と完了後にフォーカスを維持した。

## 隔離した実窓

[実窓試験](../../../../../experiments/player-stage-phase5/screens/windows.test.mjs)は実装担当が実行し、レビューでは手順と残った設定を照合した。Windowsの起動用シェルとElectron本体のPIDを区別し、ロックの所有者は本体と照合。閉じる前にページエラーを検査する。初回完走の `build-erqXKR` で両試験スロットの自動受信・待受・両出力OFF、モデル未選択、終了後のロック不在を確認した。保存幅が424、高さが本人324・相方248だったため内寸の実測を依頼し、`build-Sa27us` で同じ差が判明した。

[Windowsの窓枠修正](../../../../../apps/runtime-player/src/main/window-management/browser-window-options.ts)後、`build-91cH9w/window-metrics.json` の8件を独立照合した。Windows 100%で初回と同じスロットの再起動後ともに、外枠・内容・表示域・文書寸法が一致。本人440×332、相方440×256、設定1000×656。小窓の初期位置は本人(740,350)、相方(740,388)のまま復元された。両スロットの保存寸法、停止設定、未選択、ロック不在も一致。再撮影 `renderer-bHIVAQ` も独立試行と同一だった。

再撮影用の `build-XOzUI2` と実窓試験用の `build-91cH9w` でmain・preload・rendererの20ファイルのSHA-256が一致した。最終の模擬IPCは正面合わせの送出時に種別、プロファイルID、3D校正の世代を検査する。

実行担当が両役の設定窓の再利用と閉じ直し、最小化・復帰、Stage窓の存続、本人終了後の相方継続、終了コード0・本体PID消失を確認。実窓の125・150%、実モデルでの描画継続、録測、外部接続と性能は未確認。W4の隔離試験に残す。通常版には触れていない。
