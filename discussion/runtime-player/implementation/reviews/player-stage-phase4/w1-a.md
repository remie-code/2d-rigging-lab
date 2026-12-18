# Wave 1 A　配布準備と復旧順の独立照合

**判定　合格（レビュー 1 回、修正 0 回）**。[計画](../../orchestration/player-stage-phase4-plan.md)と[合意](../../../architecture/stage-phase4-decisions.md)に対し、[配布手順](../../../../../experiments/player-stage-phase4/deploy/README.md)の入出力、候補の固定方法、検査範囲、復旧順を確認した。Wave 1 A は準備まで。ビルド、通常環境への書き込み、アプリ起動は行っていない。

## 候補の作り方と照合基準

[再利用するビルド処理](../../../../../experiments/player-stage-phase3/stage/build-isolated.mjs)を確認した。`--production-helper` を指定すると、通常用の送信ヘルパーを指定元からコピーし、Unity は `apps/player-3d/local/build` から梱包する。新規の `stage/local/candidate-*` に Vite 出力と Electron Builder の展開先を置き、公開は無効。通常の `dist` は出力先に含まれない。ASAR の収録一覧と全バンドルの内容、同梱リソースを検査し、`manifest.json` に EXE・ASAR・main と通常候補全ファイルの SHA-256 が残る。候補と配布作業用の両ディレクトリで Git 除外を確認した。

[事前検査](../../../../../experiments/player-stage-phase4/deploy/prepare.mjs)とは別に、実ディレクトリを再帰列挙して全相対パスと SHA-256 を各マニフェストに照合した。

| 用途と参照元 | マニフェストの SHA-256 | 送信側 | Unity |
|---|---|---:|---:|
| 通常用 `device-switch-fix` | `ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d` | 2/2 | 130/130 |
| 隔離用 `player-wL4h9S` | `d6f597c329da9be755f8353602bd60fbdae5ade888c4ee1c019fbe4675f25e65` | 2/2 | 130/130 |

通常 Unity は修正版に同梱済みの一式とも一致した。通常の `native/spout2/out/production` にある送信 EXE は固定値と一致せず、手順どおり使わない。両版の送信 EXE と Unity プラグインで Spout の登録キーを照合し、Unity 製品名も `Stage3D` と `Stage3D-isolated` に分かれていた。

Wave 2 では一度作った通常候補の名前・マニフェストのハッシュを固定し、全ファイルと上記のリソースに再照合する。起動検査用の別複製では EXE・ASAR を維持し、`resources/spout2` と `resources/stage3d` のみ隔離用に替える。両参照元のハッシュと検査用全ファイルを記録し、別設定・専用接続先で起動する。これで通常用のレジストリや LocalLow への書き込みを避ける。通常用の実受信は後続の確認対象。

## 設定と OBS の範囲

[A の保全一式](w0-a.md)を再検証し、[B の調査](w0-b.md)にある 7 件と許可リストが一致した。

| 操作 | 設定ルート相対の対象 |
|---|---|
| 置換 2 件 | `character-registry.json`、`slots/tracking-default/stage-selection/runtime-player.json` |
| 新規 5 件 | `character-registry.json.v1.bak`、`slots/tracking-default/outputs/frame.json`、`slots/autonomous-default/` 以下の `stage-selection/runtime-player.json`・`outputs/browser.json`・`outputs/spout2.json` |

保全済みの全設定を別に列挙し、生バイトの SHA-256 とディレクトリ集合からメモリー上で模擬変更を作った。置換対象のみ既存、新規対象はすべて未作成。ファイル 2,434 → 2,439 件、ディレクトリ 120 → 122 件。元の登録簿をそのまま控えにし、新規のみ `before: null`、台帳を逆順で渡して `validatePlan` が受理した。台帳の SHA-256 が一致し、変更後のハッシュを 1 件ずつ壊した 7 通りをすべて拒否した。実装は変更前後の実ファイル、控え、全未変更ファイル、既存ディレクトリと新規親ディレクトリも照合する。設定内容と再適用は B の実候補で検証する。

[C の調査](w0-c.md)に従い、両 INI の選択から読んだ実 JSON と保全版のバイト一致を確認した。メモリー上で試用名を通常名 `RiggingLab-Stage-tracking-default` に一度だけ置換した期待値と `patchScene` の結果が全バイト一致した。再解析しても差分は共有 Spout 定義の `settings.spoutsenders` 1 値（+4 バイト）のみ。合成モード 4、全 Browser 定義 10 件、配置・表示は不変。**第 3・4・7 シーンで本人が映らなくなる可能性**は残るため、使用する場合は適用前に扱いを確認する。

## 再現と試験結果

Windows x64、Node.js 24.19.0。リポジトリ直下で以下を実行し、構文検査 3 本、[合成試験](../../../../../experiments/player-stage-phase4/deploy/prepare.test.mjs) 5/5、保全一式の再検査、読み取り専用の事前検査がすべて成功した。

```powershell
$deploy = 'experiments/player-stage-phase4/deploy'
node --check "$deploy/prepare.mjs"
node --check "$deploy/prepare.test.mjs"
node --check experiments/player-stage-phase3/stage/build-isolated.mjs
node --test "$deploy/prepare.test.mjs"
node "$deploy/backup.mjs" --verify 69635e8c-d29c-4169-bec0-e364ec7793db e6e2fcb4740d4fb2abffeff5acacbc5cbe89b233460bf8737d2893be78f356b4
node --permission '--allow-fs-read=*' "$deploy/prepare.mjs" --preflight
```

試験 1～3 は複製全体の照合、パス・重複・欠落・新旧ハッシュ・控え・対象外ファイルとディレクトリの変化を検査。試験 4～5 は BOM・改行・非対象バイトの維持、保全版との差、選択・送信名・合成モード・有効性・一意性に問題がある場合の拒否を確認した。

## 裁量、復旧順と残課題

既存の検証済みリソースをビルド入力に使う判断は妥当。Wave 1 A の修正要求はない。以下は後続の確認事項。

1. Wave 2 は B の起動前の全複製に `--changes` を実行し、台帳のハッシュを固定する。別の作業複製で設定 7 件、OBS 1 値、通常配布一式の適用と復旧を予行する。W0 の証拠は変更しない。
2. Wave 3 は起動先、稼働、ロック、両 INI、設定、候補の固定値を再確認する。通常 Unity 初回起動前に HKCU と LocalLow の対象を別途保全する。通常環境が変わった場合は再保全し、`prepare.mjs` が参照する固定の W0 実行 ID も更新して再検証する。
3. 失敗時は停止を確認し、変更後を別に保存する。同一 ID の `--check-backup` 合格後、旧設定全体、変更した OBS・Unity の範囲、旧配布一式の順に戻す。他の更新と競合すれば上書きせず中止する。再起動前に `--verify` と別途保全した範囲を照合する。
