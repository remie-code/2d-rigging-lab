# Wave 2 C　本人の小窓での受信と正面合わせ

**独立レビュー2回目で合格。** [実装基準](../../../screens/player-stage-phase5/ui-basis.md)・[入力設計](w0-c.md)・[受信と反転の検証](w1-c.md)を参照。Gnomeが実装と試験、別のReview-Sylphが実装・画像・試験を再確認した。パスは `apps/runtime-player/src` 基準。

## 操作と競合への対応

- `control/motion/tracking-strip.tsx` の TrackingStrip をAの小窓へ接続。受信開始・停止・再試行、待ち／受信中とfps／途絶／失敗、ポート競合と開始要求失敗を区別。未接続・追跡無効・モデル切替中は正面合わせを同じ位置に残し、理由を横に表示する。2Dは今回のみ、3Dは選択先に応じてプロファイルへの保存と一時校正を区別する。相方には表示せず入力APIも呼ばない。左右反転は設定に限定する。
- 初回レビューで、古いクリックが別の姿の校正に届く可能性を検出。`control/motion/tracking-status.ts` の `createLookForwardRequest` を小窓と旧設定の両方で使用し、`preload/input-profile-bridge-contract.ts` と `main/controllers/tracking/input-profile-bridge-handlers.ts` で種別・プロファイルID・3D世代を照合。切替中は以前の校正先へ書かない。
- 同時に開始すると受信を作り直す問題を `input-bridge-handlers.ts` で修正。設定済みの開始要求を共有し、手動停止後は再表示で再開しない。読込失敗から設定ファイルを修復した後は `input-preferences.ts` が状態を再取得し、自動再開しない。購読前後の古い応答、解除後の通知にも対応した。

## 確認した範囲

- [W1の入力・2Dコマンド](w1-c.md) に `src/control/motion` を追加してVitest 39ファイル283件と型検査に合格。独立レビューでは関連3ファイル35件を再実行した。
- `apps/runtime-player` で `node src/control/motion/tracking-strip.keyboard.mjs` を双方が実行し合格。オフラインのChromium・模擬IPCでTab／Shift+Tab・Space・Enter、実際の2D／3D要求、設定済み受信、再表示後の停止維持を確認した。
- Eが取得した `apps/runtime-player/local/Phase5/screens/renderer-w1SdbQ/` の `main.png` と `4.png` を原寸確認。通常の受信中と異常時の再試行で操作位置は同じ。受信408×54、正面合わせ408×76、主操作215×48 pxで文字の欠け・重なりなし。

実端末や通常版への接続は行っていない。W3のトラッキング設定でも同じ校正先照合を使用する。
