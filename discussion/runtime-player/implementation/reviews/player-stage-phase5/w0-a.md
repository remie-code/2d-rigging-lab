# Wave 0 A　共通UIと統合の独立レビュー

**判定は設計合格。レビューは1回、要修正の差分はなし。** [実装基準](../../../screens/player-stage-phase5/ui-basis.md)を[計画](../../orchestration/player-stage-phase5-plan.md)、[合意事項](../../../architecture/stage-phase5-decisions.md)、[画面案8枚](../../../screens/player-stage-phase5/_map.md)、[移行表](../../../screens/player-stage-phase5/migration.md)と照合した。以下のコード参照は `apps/runtime-player/src/` 基準。

## 設計適合と根拠

- 8案を目視確認。小窓の各行の高さは本人332、相方256 DIPに収まり、共通幅440。本人の正面合わせを専用行に置き、合意後に移した全体反転はトラッキングだけに置く。設定は1000×656、縮小目安820×560で作業域を優先。旧寸法を復元する `main/window-management/browser-window-options.ts` から小窓だけ変更し、Stageの位置と寸法は維持する方針。
- 左ナビと下端を保ち、人物追加とモデル追加、本人の校正と部位調整、相方の目盛両端の説明、姿別構図と共通配信枠、各出力の操作、診断の要約と詳細を区別。プレビューをStageに集約する。文字・色・線アイコン、長文の省略と全文表示、一覧内スクロール、キー移動・操作・フォーカス復帰を共通化する。
- 一時通知と継続中の異常を分け、適用前の失敗、反映後の未保存、最新の保存完了を別々に示す。再試行先は対象ごとに残し、配信枠は明示適用まで下書きを保つ。
- `main/stage/runtime-player-stage.ts` の起動枠ごとの制御を一つに保つ。`control/control-window-app.tsx` の初回復元は小窓に限定。設定窓は一つだけ作り、再表示や再購読で復元・自動開始を繰り返さない。設定を閉じても稼働し、小窓を閉じると `main/window-management/control-window-recovery.ts` の終了処理に合流する。
- `main/stage/selection/character-bridge-handlers.ts` と `main/outputs/output-bridge-handlers.ts` の既存の送信元検査を基に、読取・操作ごとに生存窓、送信元、現在のメインフレーム、許可範囲を検証。選択ダイアログ後の再検査と旧窓の解除を含む。購読を初期取得に先行させ、古い応答や解除後の通知で表示を戻さない。
- `main/controllers/autonomous/channel-bridge-handlers.ts` は現行の初期取得・開閉結果・通知に認証付きURLを含む。[Dの設計](w0-d.md)と同じく、Wave 2からChannelとBrowser Sourceの小窓向け3経路をmainで要約し、詳細通知は `sendControlEvent` の第4引数で設定窓に限定する。
- Aが窓、共通IPC、preloadと組み立てを担当。[B](w0-b.md)は名簿・選択、Cは入力設定と反転、Dは待受・出力、Eは独立検証を担当する。AがCの自動受信を一度呼び、Dが待受を一度開始。終了時にはAの `disposeOutputs` がDの `channel?.dispose()` を待ち、再呼出しも同じ終了処理を使う。両窓で共通の選択状態を各窓の親から渡す接続点も確認した。

## テスト適合と未実施

実装基準内のリンク12件の参照先と画像8種を確認した。Wave 0は静的な設計照合のみ。実装、テスト実行、実装画面の取得、実環境の確認は行っていない。後続の判定では次を検証する。

1. Wave 1で `main/runtime-player-main.test.ts` の既存の終了モックに加え、Channel開放とUDP受信開始を置き換える。自動開始の有無・回数、失敗、手動停止後の再表示、起動中断と解放を確認する。名簿と出力の既存IPC試験に、別窓・子フレーム・失効済み送信元の拒否、設定窓の再生成と旧窓の遅い解除を加える。
2. Wave 2〜4で両窓の同時操作、遅い初期取得、未保存のままの再表示、認証付きURLの非開示、最小化・終了を確認する。表示倍率を変え、長文、大量登録、異常表示、キーボード操作の前後で主操作とナビの位置、全文への到達、再試行と保存表示を比較する。

## 裁量と残差分

寸法・配色・行高、旧操作に限るWave 2までの両窓許可、部品名は実装上の裁量。Wave 3で設定変更の権限を絞り、実装画像で寸法と配色を再評価する。Wave 0の設計に未解消の差分はない。
