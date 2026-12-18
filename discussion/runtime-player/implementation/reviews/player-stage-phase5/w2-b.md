# Wave 2 B　小窓の人物と姿

**合格、独立レビュー2回。** [実装基準](../../../screens/player-stage-phase5/ui-basis.md)と[移行表](../../../screens/player-stage-phase5/migration.md)、[Wave 1の保存仕様](w1-b.md)に照らし、Gnome が実装・試験、Review-Sylph がソースと試験の静的照合、E が隔離画面での確認を担当した。

## 接続と動作

- `apps/runtime-player/src/control/selection/` に `index.ts`、`use-character-selection.ts`、`character-display.ts`、`character-picker.tsx`、`character-picker.css`、`character-picker.test.ts` を追加。A の各窓で選択状態の購読を初期取得より先に開始し、遅い旧応答・閉じた窓への通知を破棄する。小窓と設定左上には表示中の人物と登録画像を使用。画像未設定・破損時は頭文字などで識別する。
- 本人の2D／3Dは同じ人物・種別の直近の姿に戻る。初回や直近の衣装が解除された場合は同人物・同種別の先頭候補を使う。相方は2Dのみ。同名の人物・衣装は番号で区別し、一覧で全文を折り返す。
- `main/stage/selection/character-bridge-handlers.ts` と同試験、`stage-character.test-support.ts` を更新。新設の編集操作は設定窓に限定し、ダイアログ後も送信元を再検証。読取・切替・再試行は両窓で利用できる。旧登録操作を設定窓に絞り、管理画面とモデル内差分を統合するのは Wave 3。

## 指摘と検証

1. 別Stageで解除されたIDの再試行は一覧更新と別の姿の選択へ案内。直近の解除で残りの衣装まで無効になる問題、読込中のフォーカス復帰、読込・移行失敗を未保存と誤る表示も修正。通常時は現在の姿に絞り、失敗時のみ選択欄に対象と段階を示す。
2. Review-Sylph が4件の解消と両窓への接続、権限の試験を確認。Player単体の型検査と、人物選択・IPC・Stage統合の限定試験 **5ファイル73件が合格**。
3. E の初回撮影で選択中の3Dが暗く、長文で小窓が横に広がった。B は選択色と下線の不透明度を維持し、A は親の幅を修正。再撮影 `build-Cj1ZRp`／`renderer-dwN4fZ` で選択中の3Dが明瞭になった。62人、本人183件・相方122件の姿で100／125／150%の両役6条件を確認。小窓440、選択一覧394 CSS pxで横にはみ出さず、End／Home、Esc、末尾の選択、応答待ち300msと完了時のフォーカス復帰が合格。画像は隔離したダミー登録での確認。
