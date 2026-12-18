# Wave 4 A　Windows 展開版と二人同時の動作確認

[計画](../../orchestration/player-stage-phase2-plan.md)・[合意事項](../../../architecture/stage-phase2-decisions.md)・[最終ビルドと画面](w3-a.md)。検証用コードは [control](../../../../../experiments/player-stage-phase2/control/) にある。以下の証跡は同ディレクトリの Git 管理外の `local/` を基準とする。

**Wave 4 A は独立レビュー第 2 回で合格。** 第 1 回は展開版と入力定義を照合し、実機前の停止条件を補強した。第 2 回は二人同時の交換・終了・復元と実モデルの仮想時間による耐久試験を確認した。製品コードの追加修正はない。

## Windows x64 の展開先

新版の起動ファイルは `experiments/player-stage-phase2/control/local/wave4-58bb5f9e/win-unpacked/Runtime Player.exe`。移すときは `win-unpacked` フォルダ一式を使う。通常の配信用 `apps/runtime-player/dist` は置き換えていない。**起動引数を付けずに開くと通常の設定と本番の Spout2 登録先を使う。** 今回の検証では起動側で設定とスロットを分けた。

| ファイル | SHA-256 |
|---|---|
| `Runtime Player.exe` | `1683afe7f1a76c5004a6bde70b8e37c5343211f78a7e7b2c5db09bdbf6af6730` |
| `resources/app.asar` | `54abf9557f0544db0cf67c572e1791fb2a523724342015d2a2d5952985525b37` |

独立レビューでは ASAR のヘッダーから各ファイルの位置とサイズを読み、内容の SHA-256 を再計算した。[Wave 3](w3-a.md) の最終 14 ファイルと完全に一致し、ほかは `package.json` のみ。標準登録名を持つ本番用 `resources/spout2/spout2-sender.exe` と `Spout2-LICENSE.txt` はビルド元と一致した。候補 76 ファイル、通常の展開先 79 ファイル、本番用の送信プログラムとライセンス 2 ファイルの一覧・サイズ・更新時刻・ハッシュを照合した。`out` の比較は内容と一覧のみ。

### 再現条件

`apps/runtime-player` で Node 24.19.0、ローカル Electron 42.4.1、electron-builder 26.15.3 と既存の最終 `out`、本番用送信プログラム・ライセンスを使用した。実行記録は `wave4-58bb5f9e-commands.json`、前後の照合は `wave4-58bb5f9e-before.json` と `wave4-58bb5f9e-verified.json`。初回はフックの順序を確認する事前検査で出力前に停止し、実際の順序に合わせて再実行した。

通常版に含まれていたワークスペース内の試験コードを除くため、今回の展開時だけ `npmRebuild: true` と `beforeBuild: async () => false` を組み合わせ、依存の再構築と自動同梱を省いた。製品版からの外部参照は Electron と Node の組み込み機能に限られる。`ELECTRON_RENDERER_URL` を指定する開発起動は対象外。[通常の pack 設定](../../../../../apps/runtime-player/package.json) とは異なる。署名・インストーラーの検証は行っていない。

次の再現用スクリプトは構文を検査した。別名での二重展開は行っていない。実行には上記の入力と比較用の通常版、`wave3-a-final-build.json`、未使用の出力名が必要。

```powershell
node ../../experiments/player-stage-phase2/control/local/wave4-58bb5f9e-reproduce.cjs wave4-58bb5f9e-copy01
```

## 実プロセスでの交換・終了・復元

[起動手順](../../../../../experiments/player-stage-phase2/control/packaged-process.mjs) は EXE、ASAR、main のハッシュを照合し、専用の `--user-data-dir` と環境変数で起動した。Inspector で main の実行前に停止し、専用パスを確認してから役割とランダムなスロット名を渡した。事前レビューで停止点が外れた場合の選択ダイアログを指摘されたため、スクリプトの場所と停止点の行も確認し、相違時は実行前に止めるようにした。

リポジトリ直下で [試験](../../../../../experiments/player-stage-phase2/control/check-process.mjs) を実行。両スクリプトの `node --check` と、起動を伴わない事前確認にも成功した。実行の証跡は `process-8SoVNz/report.json`。

```powershell
node experiments/player-stage-phase2/control/check-process.mjs --run
```

| 対象 | 確認結果 |
|---|---|
| 本人用と自律用を同時に起動 | それぞれで合成 Export を登録し、両方の操作画面で同じ 2 件を取得。本人は X、自律は Y を選択 |
| 本人のモデルを X → Y → X → Y と交換 | 本人の X は倍率 1.8、位置 (12, −9)、Y は 2.3、(−11, 25) に復元。自律の Y は 1.4、(−16, 20) のまま |
| 本人側の Browser Source を止めて終了、再起動 | Y の選択・構図と配信停止を自動復元。再開すると認証を含む元の URL で HTTP 200。WebSocket の初期同期に Y と復元した構図を確認 |
| 自律側の配信を継続 | 同一の WebSocket で交換前・交換後・本人終了後・再起動後・再終了後のフレーム番号が 8 → 14 → 43 → 98 → 106 と進んだ。最終確認まで 103 件を受信 |
| 終了 | 本人用 2 回、自律用 1 回がすべて終了コード 0。スロットのロックが残らなかった |

独立レビューでは、5.012 秒間の 36 イベントと 13 回の状態検査を両スロットの保存データと照合した。認証値を含む 3 回の URL を保存内容から再構成し、記録した SHA-256 と一致した。自律側のフレーム受信は累計 5 → 11 → 40 → 95 → 103 件。全フレームの欠落率はこの記録から判定できない。

ここでは窓を非表示にし GPU を無効にした。実際の preload と IPC、HTTP、WebSocket を通した機能確認で、通常ショートカットからの起動、映像品質、フレームレート、追跡用 UDP、本番 Spout2 の送受信は評価していない。

## Wave 3 で未実施だった実モデル試験

r844 の `runtime/model.json` を一時領域へ読み取り専用で複製した。原本と複製は 52,597,495 バイト、SHA-256 は `905c8094738c0216b871be91b9e1fee4a3d56ad53b1daff229bbdb1a56276fae`。試験後も原本のハッシュは同じで、一時領域を削除した。

`apps/runtime-player` でプロセス内の `NEUTRAL_MOTION_MODEL_JSON` に複製のパスを渡し、`NEUTRAL_MOTION_ENDURANCE_REPORT=0` と専用の `TEMP`、`TMP` を使った。実行コマンドの引数、テストファイルのハッシュと結果は次の JSON に記録した。両試験とも Vitest のワーカー 1 個で該当の 1 件だけを実行した。

| 試験 | 結果 | 証跡 |
|---|---|---|
| [入力定義と口パクの自動割り当て](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/neutral-motion-library.test.ts) | 1 件成功、0.277 秒 | `wave4-a-neutral/library-1797581253704.json` |
| [単独再生・36 通りの文脈・切断後の単独復帰](../../../../../apps/runtime-player/src/main/controllers/autonomous/contextual-neutral-endurance.test.ts) | 1 件成功、9.129 秒 | `wave4-a-neutral/endurance-1797581762976.json` |

耐久試験の仮想時間は単独 10 分、36 通りを各 3 分、傾聴と休憩を各 15 分、切断後の単独 10 分の計 158 分。ローカル WebSocket と Soul の試験用子プロセスを使い、姿勢や視線の保持、19 動作の選択と間隔、一時動作からの復帰を検査した。60 Hz で 568,800 回の更新はコード上の計算値。条件別の詳細統計は保存していない。実時間の連続配信と GPU 描画の耐久性はこの試験から判断できない。
