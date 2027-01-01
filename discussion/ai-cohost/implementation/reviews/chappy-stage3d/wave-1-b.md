# W1 B　独立レビュー第1回

2027-01-01　**合格。W1 Bの修正依頼なし。** [実施記録](../../waves/chappy-stage3d/wave-1-b.md)を[計画](../../orchestration/chappy-stage3d-wave-plan.md)と[W0の契約](../../waves/chappy-stage3d/wave-0-b.md)に照らし、未追跡分を含むFormat、Player 3D、モーション統合試験の差分を確認した。

- 7・19・22役の共有fixtureを親の登録検査と照合。版2の追加3役が一組であること、調整の対象ID・ハッシュ、脚の親子・長さ・スキン参照、指のない場合の顎接触の無効化を確認。自律への切替で手の寄与を除き、遅着した追跡を無視する。表情合成は閉眼前の驚きと母音・口角からMouthFlatを求める。衣装専用の頂点比較を省く条件はReplayの試験入口に限定されている。
- CPUでFormatの標準、Newtonsoft.Json 3.2.1の通常・AOTを再実行し、各260拒否例を含め合格。Host、Transport、`motion/integration/test.ps1` も再実行して合格。対象差分の `git diff --check` で空白違反なし。
- `apps/player-3d/local/` の `check-w1` 両構成、`build-replay.log` の成功と、直後の `bindings-*` 5組のREADY、1080×1920 PNG、入力切替、完了ログを確認。チャッピー3組の初回画像のSHA-256が一致。指付きの `bindings-78e60f3c*` で指・脚34役の正のウェイトと驚き・苦笑の画像を確認した。追加工具の2出力はmanifest・bundleともハッシュが一致した。

Unity起動、製品ビルド、GPU撮影は再実行していない。観測は合成入力。実会話・自律IPC・OBSはW2、実測した身長・顎の接触・動作中の接地はW3で確認する。
