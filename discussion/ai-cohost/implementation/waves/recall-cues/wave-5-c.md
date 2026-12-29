# Wave 5 C　同期比較画面

[第2回](http://127.0.0.1:43782/)は第1回の4179番と別のローカルポートで起動する。[「マジで」のB・ⅡとB・Ⅲ](http://127.0.0.1:43782/#clip=elden&point=2&left=B-II&right=B-III)は発言の利用可能時刻から開く。映像は無音。URLの `point` は0始まり。

映像と時刻を共有し、左右で任意の過去方式・現在方式を選ぶ。制御前の候補を比較し、採用・見送りと寄与、会話や画面、手掛かり、出典を辿れる。共通の閾値・間隔・慣れを変えると録画の先頭から採否を計算し直す。保存した既定結果は保持する。

## 検証

[起動手順](../../../../../apps/soul/experiments/long-term-intuition/recall/server/README.md)に従い、実験直下で次を実行する。

- `node --test recall/server/main.test.mjs recall/web/model.test.mjs`。サーバー4件、画面3件合格。
- `node recall/server/verify.mjs`。動画3本の範囲取得と原文APIの標本、全41,400候補の出典対応を確認。EでBとCが別日記を指す232候補は出典を個別に引く。
- `node recall/web/verify.mjs`。実Chromeで録画3本、20条件、幅390・960・1280・1440、シーク、設定変更、直リンク、原文参照を確認。独立レビューで片側変更時に反対側の順位が初期化される問題を発見し、修正後は右30位の長文を60pxスクロールして左を変更しても維持された。画面の証拠はGit外の `tmp/recall/web/` に置いた。

[独立レビュー](../../reviews/recall-cues/wave-5-c.md)。全区間の連続再生は次のWaveで確認する。
