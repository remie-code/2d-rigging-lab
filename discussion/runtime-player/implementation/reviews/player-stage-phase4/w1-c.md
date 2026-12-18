# Wave 1 C　隔離リハーサルと受信確認の準備

[合意](../../../architecture/stage-phase4-decisions.md)・[計画](../../orchestration/player-stage-phase4-plan.md)・[保存シーンと影響範囲](w0-c.md)

**準備は合格。** 起動・受信・終了の手順と照合基準を用意した。Wave 1 では合成データと読み取り検査を使用し、Player、OBS、Cockpit の起動、実接続、GPU 計測を行っていない。

## Wave 2 の実行条件

[A の配布物](../../../../../experiments/player-stage-phase4/deploy/README.md)は通常候補と EXE・ASAR が同一の検査用複製を使う。通常版の名簿と Unity の HKCU・LocalLow を保護するため、Spout2 ヘルパーと Unity は隔離版に替える。隔離版同士は Unity の保存先を共有する。A の検査用台帳と B の `probe/data` の識別子・SHA-256 を受け取り、[起動手順](../../../../../experiments/player-stage-phase4/verify/runtime/README.md)の全件照合に通したものを使う。モデルは正式配置から読み取る。

1. OBS、Player、Cockpit、送受信機の使用中やプロセス照会不能時は起動しない。B の複製をさらに試験領域に複製し、二人に共通のデータルートと別々の試験スロットを割り当てる。認証情報は新規生成し、通常の接続先と重ならないポートを選ぶ。実際の接続先も照合する。
2. チャッピーの Browser を専用 Chromium で開き、隔離した制御チャネルに [Cockpit が使うクライアント](../../../../../apps/soul/agent/src/channel/channel-client.mjs)で接続する。本人の送信名の不在を確認し、本人を起動。表示・保存中の選択、構図、プロファイル、2D マッピング、3D 正面合わせの未設定を確認する。本人の Browser とチャッピーの Spout2 が停止中であることも確認する。
3. [受信手順](../../../../../experiments/player-stage-phase4/verify/observe/README.md)に従って、本人の2D → 3D → 2D を同じ受信機で測る。姿ごとの送信元 PID、1080×1280 の原寸、透明・中間・不透明画素と端への接触を照合。切替操作の直前に印を付け、最後の旧像、最初の不在または全標本透明、最初の新像を別に記録する。空白の開始を観測できなければ未測定とする。
4. チャッピーは同一接続の受信・描画の進行、更新の最大間隔、短い制御操作の応答と画像差を確認する。自律動作も画素差を生じる。本人終了後も改めて進行を確認し、接続を閉じる。同じ複製で両者を再起動し、2D 選択・構図・出力の復元を照合。終了コード、送信名の解放、ロックと専用子プロセスの残留、複製元と配布物の不変を確認する。Chromium の終了は接続数に加えて専用 PID も確認する。IPC の応答停止時は試験の所有プロセスを特定し、無関係な作業に触れない。設定全体の消失判定には B の差分照合を併用する。

本人の基本試験は端末未接続。姿ごとの画像取得から0.5秒後に始まる5秒間で、QPC の送信時刻と各取得を対応づける。静止2Dで新規送信がない場合は保持画像の取得回数と最大間隔を記録し、更新 fps と区別する。相方は診断時刻間の描画数と受信を別に集計。[Phase 3 の30秒比較](../player-stage-phase3/w5-f.md)とは入力、相方の出力、区間が異なる。

**追加の録測試験**では[過去の切替調査](../player-stage-phase3/device-switch-a.md)を踏まえ、別の複製で保存プロファイルのまま試す。一時既定を選ばず、[正面と動作の録測](../../../../../experiments/player-stage-phase3/stage/device-switch-feed.mjs)の送信先をループバック専用の別ポートに限定する。受信側は全インターフェースで待ち受けるため、事前に UDP の空きと通常ポートとの分離を確認し、送信元・件数の不一致を調べる。2D 復帰後に入力・ライブ値の更新、ローカル表示と外部画像の各変化を確認する。録測による校正値は通常設定に戻さない。試験終了時は送信と入力を停止する。追加試験の実装・実行は Wave 2 の対象。

## Wave 4 で OBS を確認する方法

実機の OBS は 33.0.3、win-spout は 1.9.0。通常設定では WebSocket は無効で自動更新は有効。保存コレクションには外部向けの Browser もある。[公式の起動引数](https://obsproject.com/kb/launch-parameters)の配信・録画・仮想カメラ・リプレイ開始指定は使わない。`--safe-mode` は外部プラグインを無効にする。`--disable-updater` の対象は内蔵更新で、[RTMP サービスの更新処理](https://github.com/obsproject/obs-studio/blob/33.0.3/plugins/rtmp-services/rtmp-services-main.c#L100-L116)や各 Browser の接続まで遮断する保証はない。通常の OBS や、[外部サービスの残量監視を含む Cockpit](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)は試験のために自動起動しない。

自動確認には[実機の libobs と win-spout](../../../../../experiments/player-obs-spout/README.md)を使い、通常送信名を明示した非公開ソースを保持して受信する。[第2シーンの比較](../../../../../experiments/player-stage-phase4/verify/obs/README.md)では同じテクスチャを透明原寸と保存倍率の配置に描き、透明度、位置、範囲外の漏れ、色差を調べる。既存の受信関数は1080×1280と透明背景を扱えないため Wave 4 で専用の描画処理を追加する。モジュール全体の初期化、受信ソース作成、合成の成功を分けて記録する。全透明同士でも比較差はゼロになるため、画素数も確認する。

実際のシーンの遮蔽、二重表示、切替中の見え方、チャッピーと Cockpit 本体の継続、本人の初回正面合わせは最後の本人確認にまとめる。第3・第4・第7で本人が映らなくなる可能性については [Wave 0](w0-c.md) の扱いを維持する。

## 試験と独立レビュー

Gnome が起動、観測、合成を分担した。リポジトリ直下で以下を再実行。Node は既存6件・起動8件・観測10件の計24件、Python は5件が全件合格した。

```powershell
node --test experiments/player-stage-phase4/verify/saved.test.mjs experiments/player-stage-phase4/verify/runtime/runtime.test.mjs experiments/player-stage-phase4/verify/observe/observe.test.mjs
python -B -m unittest discover -v -s experiments/player-stage-phase4/verify/obs
```

別の Review-Sylph が起動と観測を各2回、合成を1回確認した。起動のうち複製作成の1件はレビュー担当がコードを確認し、実装担当と統括が実行。第2シーンの合成は位置別の色を持つ画像を別計算し、範囲外の漏れ・色差・α差はゼロ。観測では静止時の取得0件と本人終了後の相方停止を見逃す条件を修正し、再検査に合格した。
