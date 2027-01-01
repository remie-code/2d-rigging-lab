# W4 C　画面の動きへの視線と短期思考

[計画](../../orchestration/chappy-stage3d-wave-plan.md)と[親](wave-0-a.md)・[Cockpit](wave-0-c.md)の契約に沿って、配信・Discordの選択窓から視線を送る。以下は `apps/soul/agent/` 起点。

## 変更と操作方法

- `src/cockpit/cockpit-server.mjs` で場別に視線を切り替える。ローカルの `GET /api/screen-gaze` で `screenGaze` と `screenGazeRevision` を読み、`POST` に `{"venue":"stream","enabled":true}` を渡す。Discordは `"discord"`。W4の視線は両場とも暫定OFFでメモリ内のみ。思考は従来の `/api/visual-intuition` と独立し、従来どおり未設定時ON。視線の既定値・永続化・UIはW6で扱う。
- `src/eyes/visual-observation.mjs` の100ms観測と `src/visual-intuition/detector.mjs` の16×9区画の計算を共有し、`visual-intuition.mjs` で思考確定前に分岐する。視線のみなら思考を開始・確定せず、追加のLLM呼び出しや発話もない。両方OFFならこの観測を止める。思考を切ると保留・取得済み画像が失効し、視線を切っても思考は維持する。
- `visual-experience.mjs` と `src/channel/{cockpit-channel,channel-client}.mjs` が撮影開始時の接続と身体版を照合する。`intent.gaze` 対応と版の両方がある接続だけを使い、旧親・身体なし・KILL中は新たな注視を送らない。切替時は区画の直近3差分が新しい対象で揃うまで待つ。視線OFF・窓消失や交代・場終了で同世代の連番を進めて解除する。旧接続・旧版の応答は失効し、遅延や失敗で発話接続を張り直さない。

## 検証結果

Node v24.19.0 の `node --test` で429件合格。対象は下記の各 `.test.mjs`。実HTTPと模擬窓で両場とも4状態を通し、視線のみの64回の撮影中に発話要求0件、両方ONから視線のみ停止後にも思考要求1件を確認した。窓消失・同名差替え、身体切替中の撮影、VC切断、KILL、場終了、旧親、遅着、タイムアウト、再接続を含む。

- `src/visual-intuition/{visual-experience,visual-intuition,habituation,screen-gaze}`、`src/eyes/visual-observation`、`src/channel/{channel-client,neutral-channel,speech-motion-capabilities}`
- `src/cockpit/{visual-thinking,visual-intuition-settings,cockpit-ui-visual-intuition,cockpit-server,cockpit-server-discord-i}`、`src/cockpit/venue/{neutral-venue,neutral-driver}`、`src/mind/fire-visual-intuition`、`scripts/cockpit-startup`

視線計算担当の照合では `screen-gaze.test.mjs` 6件合格（上記に含む）。リポジトリ直下から `node apps/soul/agent/scripts/replay-stage3d-gaze.mjs` で `tmp/chappy-w4-d/inputs/gaze-{0,1,2}.json` を再生成できる。試作の `run.py` を書込先だけ模擬して照合し、3作品の採用11/19/9件、全750時点の送信有無・強さが一致した。座標最大絶対差は2.22×10⁻¹⁶。送信203/250/162件の計615件は親のJSON Schema（Ajv 8.20.0、Draft 2020）に適合した。採用から1100msまで強さ1、以後2700msまで線形に下げる。TTLは300ms。

`git diff --check` 合格。channel-clientの補足型検査には[W1](wave-1-c.md)からの `Error.code` 診断1件が残る。Cの試験では実VC・実窓・身体の描画、演技と視線の競合、映像の見え方は確認していない。
