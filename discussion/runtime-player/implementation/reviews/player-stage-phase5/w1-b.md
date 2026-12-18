# Wave 1 B　共有名簿・姿の復元

**合格、独立レビュー4回。** [Wave 0の条件](w0-b.md)と[合意事項](../../../architecture/stage-phase5-decisions.md)に対し、Gnome が実装と隔離試験、Review-Sylph が実装と試験の静的照合を担当。未解消の指摘なし。以下のパスは `apps/runtime-player/src/` 基準。

## 実装と裁量

- `main/characters/character-registry.ts` と `main/stage/selection/character-edit.ts` で人物単独の追加、モデル追加、改名、解除、参照修復、画像設定を扱う。名簿 v1／v2 は新形式が必要な保存時に原本を退避し、空名簿も許す v3 に移行。旧 v1 からの初回3D登録は従来の v2 移行を維持。同種・同 packageId の移転は旧フォルダー消失時もIDを保ち、別の実体への置換を拒否。解除でモデル実体を削除しない。
- `main/stage/{framing/stage-framing-store,selection/stage-selection,stage-character}.ts` が slot 別の選択 v1 を読み、v2 の recent に人物×種別の表示成功IDを保持。欠落中の名簿で履歴を消さず、明示解除のみ整理。廃止した参照を旧移行から再登録しない。構図、校正、割当の所有先を維持。
- `main/stage/stage-model.ts` と `main/runtime-export-loader/{runtime-export-load-workflow,runtime-export-bridge-handlers}.ts` が読込・表示・終了中の利用を SQLite の共有ロックで保護。人物解除は全対象を検査。自Stageのみ使用する最終モデルは表示IDの明示確認、保存、終了、名簿更新、slot整理の順に解除。別Stageの選択や設定には書き込まない。
- `preload/character-bridge*` と `main/stage/selection/character-bridge-handlers.ts` で名簿・選択を別々に通知。別プロセスの名簿変更は750ms間隔で監視。ダイアログ後も送信元を検証。画像は任意画像や既存のStage撮影PNGを選択し、32 MiB以下の入力から最長辺192px以内のPNGを名簿に保存。

## レビューと再現条件

1. 別Stageのモデル追加後の古い一覧による人物解除、一時的な名簿欠落、同じパスの別パッケージの旧移行、同一パスを含む人物の自己ロック競合を修正。
2. 使用権取得失敗、表示終了中に遅れて解決するダイアログ、旧移行再試行前に同じパスの別モデルを表示する順序、名簿とslotの片方だけが保存に失敗する場合を修正。Aの試験で判明した旧要求の失効遅れ、Stage再生成後の送信元照合も修正。
3. 表示中のAからBへの切替で使用権を取得できず、再試行時にBが既に解除済みなら、Aの表示・入出力・使用ロックを維持するよう修正。
4. 前回の残件と回帰試験を確認し承認。レビュー担当は試験を再実行せず、実装担当の実行結果と試験内容を照合した。

## 検証結果

`apps/runtime-player` で導入済みの `node ../../node_modules/vitest/vitest.mjs run -c vitest.config.ts` に次を指定。B は再実行の重複を除いて **9ファイル168件合格**。全件一括実行ではなく、追加のたびに対象を再実行した。

| 対象 | 結果 |
|---|---|
| `src/main/characters/character-registry.test.ts` と `registry-writer.fixture.mjs`。別プロセス競合・異常終了、移行、画像保存と再読込・解除 | 31件合格。一時ディレクトリでのジャンクション作成のみ昇格あり |
| `src/main/stage/selection` 配下の4試験、`stage/framing/stage-framing-store`、`stage/stage-model`、`runtime-export-loader/runtime-export-bridge-handlers`、`src/preload/character-bridge` の各試験 | 137件合格。最後の修正で関連2ファイル35件を再実行 |
| Aの `src/main/runtime-player-main.test.ts -t "keeps an uncommitted autonomous model"` | 1件合格、Bの件数外 |
| `node ../../node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | 合格 |

受信とChannel開始をテスト用に置換し、通常設定・実モデルは使用していない。Electron の画像変換はモックで検証。実画像の変換・表示はEの隔離試験に引き継ぐ。小窓・管理画面・モデル内差分と管理権限の設定窓限定は Wave 2〜3 の対象。
