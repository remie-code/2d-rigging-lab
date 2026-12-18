# Wave 0 E　操作の移行と比較手順の独立レビュー

**設計合格。初稿と補記後の2回を照合した。** [移行表](../../../screens/player-stage-phase5/migration.md)に、[計画](../../orchestration/player-stage-phase5-plan.md)と[合意事項](../../../architecture/stage-phase5-decisions.md)に沿った担当・行き先・例外・比較条件が揃った。W0は文書の静的確認のみ。実装、アプリ起動、撮影、録測再生、性能測定、通常環境の参照・更新は行っていない。

## 根拠と差分

- 旧コミット `13fb3996` の旧9ページ（`apps/runtime-player/src/control/control-window-shell.tsx`）と操作の接続先（`apps/runtime-player/src/control/control-window-app.tsx`）から操作を先に抽出。各画面と[トレイ](../../../../../apps/runtime-player/src/main/window-management/runtime-player-tray-menu.ts)を突き合わせた。小窓から反転を外し、本人のトラッキングへ移す。相方の3D登録と再生制限、未登録2Dの直接読込、単一・複数の差分、体Zの回転・位置、母音、揺れもの、自律動作を区別できる。
- 初稿から、描画要素数とメッシュ数の併記、[個別再校正](../../../../../apps/runtime-player/src/main/controllers/tracking/input-profiles/input-profile-calibration-start.ts)は保存済みの頭部位置に限り左右を前後に先行させること、3D校正の読取失敗時（旧コミット `13fb3996` の `apps/runtime-player/src/control/three-d-calibration-status.tsx`）に別プロファイルか一時既定へ案内することが明確になった。
- [Bの競合条件](w0-b.md)と[Dの例外](w0-d.md)も照合。自Stageの最終解除は明示的な表示終了後、他方で使用中は拒否する。透過解除、PNG保存・フォルダ、非定型の配信枠と復旧、3D中のBrowser透明化、待受と履歴、入力診断のコピー、3対象・10秒／30秒の計測に入口がある。

## 後続Waveでの再現条件

1. [8案](../../../screens/player-stage-phase5/_map.md)のうち `main.png` は左右を別窓として扱い、設定7案と合わせて9窓分を比較する。W1で各案の窓枠を基準に主要領域の相対位置と代表色を記録し、W2〜4で同じ役割・状態の候補画像との差、[UI基準](../../../screens/player-stage-phase5/ui-basis.md)からのずれ、重なり・欠けを自動集計する。仮の人物や値、合意後に移した反転は除外。文字・アイコン・優先順位は対照表でも独立確認する。窓の切り分けと測定点、倍率候補100／125／150%は検証上の裁量。
2. [隔離試験](../player-stage-phase4/w2-c.md)の録測1・2と保存プロファイルで、初回・再起動後の2D→3D→2Dを再現する。入力・割当・画像更新に加え、左右既知の入力で従来2Dと候補の値・描画を照合。共通反転と個別反転を組み合わせ、顔・体・視線の向きと非対称な造形、保存構図を確認する。
3. 二人同時・最小化・片側終了と接続解放を試す。静止3Dの5秒300回や静止2Dの保持画像は動作時の基準に使わない。[録測7の30秒比較](../player-stage-phase3/w5-f.md)を同条件で反復し、描画・送信・重複を除く受信・負荷を分け、旧版のばらつきを超えて再現する低下は再試験する。[OBSの白黒合成](../player-stage-phase4/w4-c.md)と専用受信機、Cockpit共通クライアントの観測範囲を区別し、未測定は明記する。
