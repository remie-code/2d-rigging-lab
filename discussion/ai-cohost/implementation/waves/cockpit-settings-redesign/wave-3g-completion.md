# Wave 3G　6タブの表示と操作

2026-12-13 第1巡で[独立レビュー合格](../../reviews/cockpit-settings-redesign/wave-3g-review.md)。[合意](../../../architecture/cockpit-settings-redesign.md)・[計画](../../orchestration/cockpit-settings-redesign-wave-plan.md) に沿って `apps/soul/agent/src/cockpit/settings-cross-layout.browser.mjs` を追加。見本と比較し、固定外形のため運転・記憶に残る余白と通知欄の常設を維持した。製品と静的配信の変更はない。

## 再現と確認

リポジトリ直下で Playwright の Chromium 保管先を `PLAYWRIGHT_BROWSERS_PATH` に指定し、`node apps/soul/agent/src/cockpit/settings-cross-layout.browser.mjs` を実行。実装担当と独立レビューがそれぞれ 1280×800、360×640、320×480 の3寸法で成功した。通常6タブと接続失敗・ログ強調の画像は `tmp/cockpit-settings-wave-3g/` の各幅に対応する PNG。1280 幅は `1280-{prepare,discord,role,drive,memory,log,failure,highlight}.png`。見本との比較は同じ場所の `compare.png`。

1. 設定のタブで Home、右矢印を使って一巡する。外枠、見出し、各タブ、通知欄は同じ位置を保つ。1280 幅の通常時は全タブで本文の縦超過が 0 px。狭幅では本文を縦にスクロールできる。
2. 配信の窓を Space で開き、長い同名部分の末尾「昼」「夜」を確認する。End、Enter で「夜」を選び、適用位置が動かないことを確認する。
3. 模擬接続を失敗させ、トーストの「詳細を見る」で強調された HTTP 503 を確認する。Escape で接続に戻り、長い URL とフォーカス、操作位置が保たれることを確認する。

Chromium の作業場所とログは tmp に隔離。現用設定、記憶、実サービス、他ブラウザは未確認。消えた通知の検索、コピー、再試行と関連機能の検証は 3H の担当。
