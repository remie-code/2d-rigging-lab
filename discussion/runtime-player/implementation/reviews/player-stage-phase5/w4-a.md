# Wave 4 A　配布候補と隔離複製の独立照合

**再生成した候補と隔離版の照合は合格。** [計画](../../orchestration/player-stage-phase5-plan.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[W3](w3-a.md)・[前回の基準](../player-stage-phase4/w1-a.md)・[前回の照合](../player-stage-phase4/w2-a.md)に沿い、候補の同一性と隔離を確認。

## 照合した候補

通常候補は `experiments/player-stage-phase3/stage/local/candidate-nn7Xvj/`。隔離側は `apps/runtime-player/local/Phase5/deploy/cef6d2a9-4751-451c-9afe-7b902480b40f/`。通常用の実行ファイルを起動せず、Eへは隔離側の `inspection/win-unpacked` を渡す。

| 対象 | SHA-256 |
|---|---|
| 通常 `manifest.json` | `413595d700d9171c4abf2a8ce75e7b2eb3c25de4ced762ec3e9f49423789e546` |
| 隔離 `inspection/manifest.json` | `ba823aab9110d54ab4fbd7ec3d06702edea33df0fb43ade60c44b25ad23b8573` |
| 隔離資源 `isolated-resources.json` | `3ebaf37b2355ed1476239e12efbc13e3f72900fbc47df38d96dd2b052705fed7` |
| ソース台帳 `source-inputs.json` | `aab31f02b5e489ff01e4a96a2fd7c7a7c10f7000c398e2f76717f47540fa11d4` |
| 共通 `Runtime Player.exe` | `f7d6969d8bcaf7eec918bdd097f1c34b2aa1770dad939f75fc452ecf6494f882` |
| 共通 `resources/app.asar` | `faf7f19ec8397b805007b48c0181e5027849485f643eb1bbcc8bd5c59f4cd198` |
| 共通 `out/main/main.js` | `500ceea5b5f24faf27be9af78863d999e9261c1870dc73b9841963ebc4b785f7` |

## 手順と結果

再確認でも通常・隔離台帳のハッシュが入力台帳と一致。現行ソース491件、実行ファイルとASARの実バイト、両版のバンドル18件のハッシュを照合し、展開台帳の差は下記7件のまま。[配信枠の修正と画像確認](w4-e.md)後の組合せを対象とした。

**最終候補の対象試験も合格。** 実装担当が[隔離版検査](../../../../../experiments/player-stage-phase5/deploy/inspection.mjs)の `--verify` で206件と、そのうちネイティブ資源132件、各台帳・EXE・ASAR・mainの一致を確認。`apps/runtime-player` でVitestの `src/control/outputs/stage-frame-controls.test.ts` 3件、`src/control/integration/settings-pages.test.ts` 14件、`src/shared/stage-frame.test.ts` 3件が全20件合格。`tsc --noEmit -p tsconfig.json` は終了コード0。1,889件合格は配信枠のボタン位置修正前の候補の実績で、最終版では全件を再実行していない。

1. **初回。** [ビルド処理](../../../../../experiments/player-stage-phase3/stage/build-isolated.mjs)、[隔離処理](../../../../../experiments/player-stage-phase5/deploy/inspection.mjs)、[入力台帳](../../../../../experiments/player-stage-phase5/deploy/sources.mjs)、[Eの呼出元](../../../../../experiments/player-stage-phase5/runtime/run.mjs)を確認。`candidate-TTUCxD` と隔離 `d3879a0f-3d50-40be-b7c2-8da7942203e5` を照合後、配信枠の表示修正で旧台帳が不一致を検出。実際の変更は `control/integration/settings.css` と `control/outputs/stage-frame-controls.tsx` の2件。両版を新規生成し、旧候補を採用対象から外した。
2. **更新後。** 配布用スクリプトを使わない読み取り専用のNode処理で実ディレクトリを再帰列挙し、リンクと大文字小文字を無視したパスの重複を検査。通常と隔離の展開先は各206ファイル・20ディレクトリ。全相対パスと実バイトのSHA-256が各台帳に一致。両版で199件が同一、差は送信EXEとUnity6件だけ。通常候補の初回からの展開差はEXEとASARのみ。ソースはPlayerと依存5パッケージの対象、ロック、Vite設定、アイコンを別列挙し491/491一致。昇順の相対パス、NUL、各SHA-256の生バイトを順に連結した集約値は `5590a409f67f25454be43da207072e49fccb7183435e98269ca46d1215d986be`。
3. **ASAR。** 両版のヘッダーを直接読み、各開始位置・サイズに重複、欠落、外部参照がなく、各データのSHA-256が内部の整合値に一致。ヘッダーのSHA-256 `5aed1a2002ae10412566fdcdcf812cdb3d2f22c85a3e3d73ecef1c355ac44fae` が両EXEに存在。収録物は `package.json` と `out/` の18件。通常のビルド出力・台帳・実バイトが一致し、起点は `./out/main/main.js`。小窓・設定・Stage・Browser Source用の4つのHTMLと参照先を確認。

## 送信ヘルパーとUnity

- 旧通常版 `device-switch-fix` と `candidate-2vGd1K`、旧隔離版 `player-wL4h9S` の固定台帳と各2ファイルを照合。送信EXEは通常 `36e030e70e61e1f3510528d4a70a87e188c1c4c9bde08f315f032519ec8431a0`、隔離 `c694766252aab1a24a2825777a9f2d275f5e05eb64521b653ce640a2b93b3c3b`。ライセンスは共通。
- 通常UnityはCの `candidate-d948a455f739496689e9f228e4999831.sha256` 自体のSHA-256 `9389598f23820f3987914e6c00987a679d24ca7783b1730244d25aec7e5e5da4` と130件を照合。通常と隔離の梱包物はそれぞれ `apps/player-3d/local/build`、`build-isolated` の130件すべてに一致。差は `Assembly-CSharp.dll`、`RiggingLab.Stage3D.Format.dll`、`StageSpout.dll`、`app.info`、`boot.config`、`globalgamemanagers`。製品名、起動点、送信EXEとプラグインのSpout登録キーを確認。モデルのbundleやマニフェストは含まれていない。
