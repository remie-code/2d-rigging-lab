# Wave 1 A　登録簿・3Dモデル検査・子プロセス通信の独立レビュー

**判定　2回目で合格。初回の要修正1件は解消。** [計画](../../orchestration/player-stage-phase3-plan.md)・[合意](../../../architecture/stage-phase3-decisions.md)・[A/Eの契約](w0-a.md)・[Wave 0の独立レビュー](w0-a-review.md)・[C](w0-c.md)・[F](w0-f.md)を基準に、`121fa4cd` からの登録簿差分、新しい実装と試験、共通DTOを直接確認した。対象はPlayerのNode境界まで。

## 初回差分と修正確認

[RuntimeSession](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-session.ts) は子の `error(code,message,replyTo?)` から原因を破棄し、起動時にはどの原因でもreadyの拒否としていた。要求番号のないエラーも未知の通知になる。任意の子の文言や観測値をログやUIに流さずに、Cの読込・描画・送信の原因をStageで区別できるよう修正を依頼した。

修正後は[エラー型](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-error.ts)でCと共有する12種類の原因を固定文に変換し、未知のコードは `RUNTIME_FAILED` とする。要求番号なしの通知と送信待ちの入力への拒否はセッションの失敗として終了する。出力ONに対する競合エラーは出力OFFの確認後に元の `OUTPUT_CONFLICT` を返し、プレビューを操作できる。[追加試験](../../../../../apps/runtime-player/src/main/stage/three-d/three-d-runtime.test.ts)で起動時の原因・未知コードの非開示、競合時の解放と継続、致命的な送信・入力エラーの通知と子の終了を独立に確認した。

## 設計と試験の照合

- [登録簿](../../../../../apps/runtime-player/src/main/characters/character-registry.ts)は既存2Dだけの間はv1のまま保存する。初めて3Dを追加するときにSQLiteの書込ロック下で再読込し、元のv1のバイト列を保護してから全モデルに種別を付けたv2へ置換する。同一性は種別・実ディレクトリ・packageIdの組。登録UUIDは再書出しで維持し、別人物への重複割当、古い改名、破損、バックアップ不一致を拒否する。[別プロセスを含む試験](../../../../../apps/runtime-player/src/main/characters/character-registry.test.ts)で競合と失敗時の保護を確認。
- [モデル検査](../../../../../apps/runtime-player/src/main/models/three-d/stage3d-manifest.ts)の正式入口は絶対パスの `model.stage3d.json`。BOMなしUTF-8、schemaVersion 1、Unity 2022.3.22f1、StandaloneWindows64、asset `avatar`、同じ実ディレクトリの通常ファイル `avatar.bundle`、全体の小文字SHA-256を照合する。[共通型](../../../../../packages/stage3d-format/Runtime/StageModel.cs)と[検査](../../../../../packages/stage3d-format/Runtime/StageFormat.cs)に合わせ、ID・表示名、カメラの高さと距離（m）・縦画角（度）、骨85・描画先2・表情7の件数と必須文字列を検査する。[共通の合成例](../../../../../packages/stage3d-format/Tests~/valid.stage3d.json)は空のbundleのハッシュを使う。Unityで描画可能なモデルとは判定していない。
- [子管理](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-child.ts)は127.0.0.1の自動割当ポート、起動ごとのsessionと環境変数のtokenを使用。誤接続後も正しい子を受け付け、認証後に待受を閉じる。[通信](../../../../../apps/runtime-player/src/main/stage/three-d/wire.ts)はUTF-8 JSONをLFで区切り、1行64 KiBまで。分割・連結・非有限値・破損・旧session・連番・replyToを確認。[実際に起動するNodeの模擬子](../../../../../apps/runtime-player/src/main/stage/three-d/runtime.fixture.mjs)で初回無送信、名前・画素数の不一致時の解放、枠変更時の再許可、起動拒否、取消、無応答、異常終了、二重停止、停止応答とexitの両方を待つ経路を確認した。
- [入力](../../../../../apps/runtime-player/src/main/stage/three-d/input-delivery.ts)は送信中1件と未送信の最新1件だけ保持。ACK待ちでも制御でき、100件から最初と最後の観測・校正が対で渡る。ACK期限超過時は未送信分を捨てる。遅れてACKが来たら新しい入力から再開する。

## 独立実行と担当側の追加証拠

Windows、Node v24.19.0、Vitest 3.1.4。リポジトリ直下から `pnpm.cmd --dir apps/runtime-player exec vitest run --no-cache src/main/characters src/main/models/three-d src/main/stage/three-d` を実行。初回は4ファイル90/90件合格。修正後は同じコマンドで**100/100件合格**（登録簿24、manifest 33、通信形式9、実子34）。別途 `apps/runtime-player` から `node ../../node_modules/vitest/vitest.mjs run --no-cache src/main/stage/selection src/main/stage/framing` で既存の選択・保存・Control模擬統合の4ファイル66/66件合格。

試験担当Gnomeから、Bの実出力 `experiments/player-stage-phase3/export/local/model/model.stage3d.json` をNode v24.19.0の型除去と拡張子解決フックで読み、一時登録簿への登録・再読込・再解決でメタデータが一致したとの報告を受領。種別3d、revision 1、登録UUIDと `remie-v1.7-garmentknot` は別。bundleは31,092,720バイト、SHA-256は `01aede3aa1c28544332f72ff9abdcf098938c3b0f4e7463d3f6460d598343e8a`。Player全体の `tsc --noEmit` 合格も担当側報告。独立レビューでは実モデルと通常の設定に触れていない。

## 旧版へ戻す手順

1. 切替前に全Stageを終了し、共有の登録簿と各slotを含む設定一式を別の場所に保存する。隔離したコピーで試せば元の環境をそのまま再利用できる。
2. 旧版はv2を読めない。戻す際は全Stageを終了し、現在の設定一式も別途保存する。切替前の一式を隔離した復元先にコピーして旧版を起動する。登録簿だけを戻す場合、既存v1からの昇格時に作る `character-registry.json.v1.bak` のコピーを復元先の `character-registry.json` とし、切替前のslot設定と組み合わせる。3Dから新規に始めた場合はv1のバックアップがない。
3. 昇格後の登録や改名はv1に含まれない。元のバックアップを残し、v2の版番号だけの書換えや新旧の同時利用を避ける。バックアップと現在のv1が不一致なら昇格は停止する。双方を退避し、復元対象を確認してから別の作業コピーで再試行する。通常環境での巻戻しは実施していない。

## 後続の接続と残課題

- **W2 C・E**　[Node側API](../../../../../apps/runtime-player/src/main/stage/three-d/three-d-runtime.ts)の `startThreeDRuntime` にStageが選んだ実行ファイルと設定を渡す。Cへの `configure.modelId` は書出しID、Stageの構図キーは登録UUID。EはPlayerだけで受信し、同じ単調時計の `observedMs`、増加する `sampleSeq`、原軸の度・m、0〜1の表情、追跡状態・校正を `sendInput` へ渡す。profile変更時は `discardPendingInput`。Unity側の受信・欠落判定、遅延を含む鮮度、追跡無効・無通信・再校正、実送信は未検証。
- **W2–3 形式**　Aは共通項目とファイルを検査する。[Cの読込](../../../../../apps/player-3d/Unity/Assets/Stage/Contract/StageManifest.cs)ではさらに重複キー・未知フィールド・浮動小数で書かれたschemaVersionを拒否する。AのJSON.parseによる検査だけでは区別しない。役割・参照・実体の完全検証もB/Cが担う。motion項目追加時は正式な形式と合成例を揃え、登録済みでもCが拒否した場合は選択を確定しない。
- **W3 A・F**　Controlの登録入口で `registerStage3dModel`、再選択時に `resolveStage3dModel` を使う。3D選択の世代管理、保存、起動復元、配布と終了を結線する。Fの `inspectSpout2Sender` で有効化前の不在と有効化後の実名・寸法・形式を確認する責任は呼出側にある。実際の同名交代、Browser透過、孤児防止、速度は後続で判定する。
