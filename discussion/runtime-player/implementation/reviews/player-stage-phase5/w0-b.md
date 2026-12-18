# Wave 0 B　キャラクターと姿

**判定は設計の条件付き承認（1回）**。[計画](../../orchestration/player-stage-phase5-plan.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[小窓](../../../screens/player-stage-phase5/main.png)・[設定](../../../screens/player-stage-phase5/characters.png) を、Gnome が調査し Review-Sylph が独立に既存実装・試験と照合した。以下の保護条件を Wave 1 で検証する。今回は静的確認のみで、ソース変更・試験実行・通常設定の参照なし。パスは `apps/runtime-player/src/` 基準。

## 操作の移行

| 既存の入口 | 行き先・例外 |
|---|---|
| `control/selection/character-selection-panel.tsx` の人物・モデル選択、Show on Stage | 小窓の人物欄から別衣装まで選ぶ。本人は2D／3Dを一手で往復。設定の姿ごとに使用中・切替・同じIDの再読込。相方は共有3Dを登録できるが再生不可。 |
| 要求・表示・保存、各種 Retry | 通常は表示中の姿のみ。読込中、未登録で表示中、未反映、未保存を区別。失敗した選択・登録、Stage設定の保存、共有一覧の読込をそれぞれ再試行。取消時は入力を保持。 |
| 人物・姿の登録、Refresh Shared List | 設定で「キャラクターを追加」と人物配下の「モデルを追加」を分け、登録だけで表示を変えない。人物・姿の改名／登録解除、参照変更、一覧更新を各行から操作。人物画像は main の選択ダイアログで任意画像や D の Stage 撮影 PNG を読み、検証・縮小して保存。未設定・画像不良は名前と代替アイコンで区別。 |
| `control/overview-page.tsx` の Open Runtime Export・復元再試行と `control/live-controller-page.tsx` の Variants | 設定のキャラクターに2D直接オープン、復元再試行、フォルダー・描画数・メッシュ数・エラー詳細、差分の単一／複数選択・既定値復帰・利用不可理由。3Dプレビューの再表示は既存Stageへ。 |

## 保存・競合の条件

- `main/characters/character-registry.ts` の共有名簿 v1（2D）／v2 は読取だけで変換しない。人物単独・最後の解除後の空名簿を許す新形式に移る際は旧版の原本を退避。破損・退避不一致では上書きしない。SQLite の書込排他内で最新状態と対象の編集履歴・revision を照合し、無関係な更新を保って一括置換する。
- 人物ID・登録モデルIDと実体の組（種別、実パス、packageId）を区別。2Dフォルダーか3Dの `model.stage3d.json` と対応bundleを検証し、旧パス消失時も同種・同packageIdの移転なら登録IDを維持。別物は追加へ案内し重複を拒否。構図・割当・入力プロファイル別の3D校正を改名・移転で変更しない。モデル実体は削除しない。
- `main/stage/{selection/stage-selection,framing/stage-framing-store,stage-character}.ts` で各slotの旧選択・構図・移行途中の値を保持し、旧選択から判明する人物×種別の組だけ補う。以後は表示成功時の `remember` でのみ直近IDを更新。未保存編集も組別に保持し再試行する。復元時は所属・種別を照合し、欠損時に別人物へ自動切替しない。
- `main/runtime-export-loader/runtime-export-load-workflow.ts` の直列化はプロセス内だけ。読込から表示・保存・3D終了まで両プロセスで対象モデルの使用を保護し、失敗・取消・終了時に解放する。解除・移転では他Stageの使用、読込中、人物配下の全対象を停止前に検査し、操作中の割込みも防ぐ。競合時は理由付きで拒否。自Stageだけで使用する最後の姿も明示確認で表示終了後に解除できるようにし、`main/stage/stage-model.ts` の保存・出力・Unity終了に失敗したら登録を残す。
- `stage-selection.ts` の `migrate` は選択済みでも旧起動情報から再登録し得る。解除・移動元を名簿の同一更新に記録し、旧移行の自動登録時に排他下で照合する。該当履歴だけ移行済みにし、明示的な再登録は許す。旧packageId未確定のまま別実体に構図を渡さない。他slotは書き換えず、中断で残った解除済みIDは未選択として扱う。

## 接続と再現条件

B は上記 main 関連ファイルと `main/stage/selection/`、`main/variant-controller/`、`main/runtime-export-loader/runtime-export-bridge-handlers.ts`、`preload/character-bridge*`、`control/selection/`、対応試験を担当。A の窓・メインフレーム検査をダイアログ後にも適用。読取・切替・再試行は両窓、管理操作は旧画面移行後に設定窓限定。Stage の描画用読取は維持。名簿の変更と各Stageの状態を別々に通知し、別プロセスの変更も再取得して古い応答を無視する。W2 に CharacterPicker、CharacterIdentity、W3 に CharacterPage を A へ接続。移行先は E と共有済み。

既存の `character-registry.test.ts`、`stage-selection.test.ts`、`stage-{character,three-d}.integration.test.ts`、`character-bridge-handlers.test.ts`、`character-selection-panel.test.ts` を基に隔離データで検証する。2プロセスで同時表示・解除と選択の競合・異常終了、最終解除後の両slot再起動と旧移行再試行、旧版・破損・保存失敗、同一人物の2着と3D往復、差分操作中の交換、遅延応答、画像失敗、同名・長文・大量登録、キーボード到達を含める。
