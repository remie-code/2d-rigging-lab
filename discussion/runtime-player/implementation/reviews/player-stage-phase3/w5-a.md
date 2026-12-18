# Wave 5 A　試用版の配布と起動経路の独立レビュー

**判定　Aの配布・起動経路と故障からの復旧は合格。** 本人用は通常版と専用設定を静的に確認した。実機では別コピーで本人用のslot名による2D起動と、試験用のslot名による3D起動を分けて確認した。通常版UnityとOBSの組合せ、本人の実入力は未確認。2Dは描画完了時に両まつげの補間範囲について警告がある。

[合意](../../../architecture/stage-phase3-decisions.md)、[計画](../../orchestration/player-stage-phase3-plan.md)、[W4の引継ぎ](w4-a.md)、[本人向け手順](w5-quickstart.md)に照らし、配布物、設定と起動経路、実機担当の保存記録を確認した。独立検査はCPU上で既存ファイルを読み取る範囲に限定した。実機、通常設定、普段の入力ポート、OBSは操作していない。

## 配布物の突合

[ビルド手順](../../../../../experiments/player-stage-phase3/stage/build-isolated.mjs)は起動せずにWindows x64展開版を作る。引数なしなら試験専用の名簿を使う。通常名簿用は通常のUnityビルドと `--production-helper` で指定した送信ツールから別ディレクトリに作る。今回の組合せは次のとおり。表のハッシュはSHA-256先頭8桁。

| 項目 | 計測・故障試験 | 本人用 |
| --- | --- | --- |
| `experiments/player-stage-phase3/stage/local` 内のビルド | `player-m6r7Bi` | `candidate-7Wgk57` |
| Runtime Player.exe、app.asar、main.js | `7989fca7`、`696e26ce`、`31e28672` | 同左 |
| spout2-sender.exe | `c6947662` | `36e030e7` |
| StageSpout.dll、Assembly-CSharp.dll | `5f383469`、`c86427be` | `d11d99f1`、`032e92d2` |
| Unity製品名 | Stage3D-isolated | Stage3D |

- 両版を独立に展開せず読み取り、ASAR内の14バンドルとエントリー、リソースのstage3d 130点・spout2 2点を台帳と照合した。ASAR内にモデル、テストソース、余分なエントリーはなく、外側のresourcesはapp.asar、stage3d、spout2。本人用の `apps/runtime-player/local/Phase3/manifest.json` は通常名簿用の台帳と同一、同所の `win-unpacked` は**全206ファイル一致**。リンクによる差し替えなし。
- [送信ツール検査](../../../../../apps/runtime-player/scripts/check-spout2-resources.mjs)と[Unity検査](../../../../../apps/runtime-player/scripts/check-stage3d-resources.mjs)を各版の名簿種別で独立実行し合格。両版ともinspect-live、両SDK通知の改行正規化後のSHA-256 `251b75ad…` を確認。通常版では通常の名簿キーのみを使用する。計測版の送信ツールはW4bの後に名簿上限変更への保護を加えた版。共通mainには稼働中の切断専用の再試行案内が入っている。

## W4後の変更を含む故障実証

[故障試験](../../../../../experiments/player-stage-phase3/stage/w4-fault.mjs)の `--check-disconnect` は、エラー状態とControlの案内文の完全一致および表示を確認し、再試行後に消えたことを確かめる。次の試験は計測版を使った。各 `stage/local/<試験名>/events.jsonl`、保存選択、出力設定、ロックと受信画像を照合した。

- `w4-fault-UFnBzM`（39.967秒、`--neighbor`）。別名の64×48送信がある状態で子30504を強制終了。表示が空になり、3D登録の保存は維持した。本人の送信名が消え、Retry Selectionで子32164と送信が復帰。常駐受信37360は接続1から2へ移り、`frame/w4/local/run-DBauaz` の前後画像はどちらもW3参照と同じ `60366ede…`。隣は本人終了後も送信中、最後は両名とも不在だった。
- `w4-fault-ILHFA8`（64.984秒、`--run`）。実行ファイル欠落・bundle破損と子の急死で別の案内を確認。起動中の子52860を取り消し、続く5要求も最後の2Dだけが採用された。送信中の子42056を強制終了後、子15088で復帰。親18596だけの強制終了では98 msで子がexit 0、両回の検査役もexit 0。残ったロックを同じslotの親48104が再取得して子27256と同名送信を復元した。OFF後に正常終了し、ロック・送信名・子の残留なし。
- `w4-dual-wHRT5a`（78.452秒）。出力4通りの受信は `run-EBX36F`、常駐受信は `run-rjIMF6`、`run-3zAB2T`、`run-IXq36a`。[集計関数](../../../../../experiments/player-stage-phase3/frame/w4/recheck.mjs)を独立に呼び、保存された集計と一致した。1080×1920で2D→3Dは不在から4,242.192 ms、3D→2Dは4,551.552 msで可視。今回は両方向で再接続の最初からモデルが映った。3D中のBrowserは各2,073,600画素が透明黒。相方の標本変化は201回、WebSocketの更新は1,210件で、片側終了後も継続。両方の2D選択保存、ロック不在、本人2回と相方1回の正常終了も確認した。これは従来寸法の再試験で、試用版の初期寸法での性能測定とは別に扱う。

## 本人用の起動と初期設定

[初期設定の準備スクリプト](../../../../../experiments/player-stage-phase3/stage/w5-candidate.mjs)は既存のdata、models、ランチャーを拒否する。本人用を起動せず、リポジトリ直下から `node --experimental-strip-types experiments/player-stage-phase3/stage/w5-candidate.mjs --check` で初回起動前の状態を確認した。これは初回準備直後の値を検査するためのコマンドで、設定変更後に再初期化する必要はない。

- `apps/runtime-player/local/Phase3/Start-Remie.cmd` は同じ場所の `Remie Stage.lnk` を開く。ショートカットをCOMで直接読み、作業ディレクトリがPhase3、起動先がその下の `win-unpacked/Runtime Player.exe`、引数が `"--user-data-dir=<Phase3の絶対パス>\data" --profile=remie-phase3 --role=trackingHost` であることを確認。旧起動先やタスクバーを差し替える処理は含まれない。
- [起動処理](../../../../../apps/runtime-player/src/main/runtime-player-main.ts)と[役割解決](../../../../../apps/runtime-player/src/main/profile-slots/role-launch-resolution.ts)に照らし、専用の登録簿は `data/character-registry.json`、保存先は `data/slots/remie-phase3`。旧設定の移行対象 `tracking-default` と別で、migrationはcomplete。登録簿の `.lock` は書込み用SQLiteファイルで、実行中の占有を示す `slot.lock` はなかった。無引数のexeでは[役割選択](../../../../../apps/runtime-player/src/main/role-composition/role-selection-stub.ts)から既定設定へ進めるため、同梱手順はキャンセルして専用ランチャーで開くよう案内する。
- 本人用のモデルコピーは6ファイルのSHA-256が一致した。登録簿v2、revision 2、Remie 1名の下にRemie 3D v1.7（`remie-v1.7-garmentknot`、bundle `f2d1131b…`）とRemie 2D r2242（`pkg_editor_workspace`）。両方ともPhase3内のmodelsへの絶対パス。選択の初期値は3D、別の登録UUIDで各1倍・移動ゼロ。左右各270の余白を加えた論理1620×1920を等比で1080×1280に送る。BrowserとSpout2は両方の設定ファイルで明示的にOFF。
- `README.txt` と[試用手順](w5-quickstart.md)の内容が一致。Controlの操作名、3D校正、2Dへの切替、出力状態の引継ぎ、終了と旧版に戻る手順を照合した。初期入力プロファイルは未保存で、StorageがSession onlyなら起動ごとに正面合わせが必要。UDP 49983への接続、Spout2の有効化とOBSの受信名 `RiggingLab-Stage-remie-phase3` の選択は本人が手動で行う。試用版全体とモデルの移動・改名はリンクや登録を壊す。

## 起動の実証範囲

本人用の実体と通常版Unityは起動試験に使っていない。[コピーでの検査](../../../../../experiments/player-stage-phase3/stage/w5-launch.mjs)は通常版Unityの保存先を避けるため、候補版を複製しUnity一式を隔離版に置き換える。[隔離版の受信条件](../../../../../apps/player-3d/Unity/Assets/Stage/Transport/StageWire.cs)は出力OFFでも送信名に `RiggingLab-Stage-test-` の接頭辞を要求する。レビューで共有し、専用slotの起動と隔離版3D表示の試験を分けた。通常の2D送信ツールはコピーされているが、送信は有効化していない。

- `stage/local/w5-jWQZMz/evidence` は初回選択だけ2Dに変え、`remie-phase3` のショートカットで起動した。1回目のPID 27176はウィンドウ名の照合が期限切れになり、終了を確認した。担当は出力をUTF-8に固定し、モデル名で照合して再試験した。PID 23508でTracking Hostと2Dのタイトル `Untitled model`、UDP 49983の所有0、送信ツール0、終了後のロックとコピー由来のプロセス0を確認した。タイトルは書出し側の表示名で、登録簿の選択はRemie 2D r2242のUUIDだった。
- `stage/local/w5-DMx0hB/evidence` は3Dで両ランチャーの起動と構図復元を通過。2Dへの切替時に試験がreadyだけを待ち続け、期限切れになった。[描画報告](../../../../../apps/runtime-player/src/stage/stage-window-app.tsx)は診断があると描画完了でもwarningを返す。再試験ではreadyまたは描画完了を明示するwarningだけを許し、診断内容も記録した。
- 最終の `stage/local/w5-EWwsAq/evidence` では試験用slotでcmdからPID 20836を起動し、ドラッグで(144, 72)を保存した。次にlnkからPID 30188を起動し、同じ位置からホイールで1.1倍・(153.6, 82.8)に変更した。Playwrightによる別起動のPID 53028で3D→2D→3Dと選び、3Dの倍率・位置を維持し2Dは1倍・移動ゼロ。3回ともロックと残留プロセスはゼロ。2DはパッケージハッシュがなくIDとrevisionで互換性を判定した旨の情報1件と、左右のまつげのキーをそれぞれ補間可能な範囲に収めた `keyform.grid2dCoordinateClamped` 警告2件で描画が完了した。
- 両コピーの台帳206件ずつを配布台帳に照合し、Unity一式だけが隔離版、モデルコピー6点は本人用と同じハッシュと確認した。最終3D試験の描画CSVは4件とも台帳のSHA-256と一致した。子50580、52820、53912、47552で順に273、277、90、95枚、合計735枚すべて1080×1280、送信OFF。Unityの4ログとも入力サンプル0。Controlの3時点とも入力idle、BrowserとSpout2は停止していた。

## 回帰試験と担当区分

試験担当の報告では隔離コピーの相方r844を指定した全PlayerのVitestは初回に一時保存の権限エラー等で7件失敗し、通常権限で同一コマンドを再実行して206ファイル、1,742件全件合格、スキップなし。型検査、依存検査、soul-zone検査、Playerの差分検査は成功。別の `check:source` は[複数行の再エクスポート](../../../../../apps/runtime-player/src/main/physiology/index.ts)を[1行単位で判定](../../../../../scripts/check-source-organization.mjs)して失敗した。両ファイルとも基点 `121fa4cd` と差分がないことを確認した。

[測定手順](../../../../../experiments/player-stage-phase3/stage/w5.mjs)は試用版と同じ枠と比較用の従来枠を使い、本人と相方を別プロセス・別設定・別送信名で識別する。顔入力の録測再生は127.0.0.1と専用ポートを使う。速度・負荷は[Fの検証](w5-f.md)を参照。ここでの起動確認は通常の顔入力やOBSを組み合わせた実配信の判定を含まない。
