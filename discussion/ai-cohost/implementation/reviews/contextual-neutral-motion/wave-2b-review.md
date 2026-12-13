# Wave 2B　文脈判定と Cockpit の独立レビュー

第2巡で合格。4名の実装担当とは別の Review-Sylph が [合意](../../../architecture/contextual-neutral-motion.md)、[計画](../../orchestration/contextual-neutral-motion-wave-plan.md)、[1B の受け渡し](../../waves/contextual-neutral-motion/wave-1b-completion.md)、対象差分、新規ファイル、試験、実画像と操作座標を確認した。Orch-Sylph が結果を記録した。[完了記録と Wave 3 への引き継ぎ](../../waves/contextual-neutral-motion/wave-2b-completion.md)。

## 第1巡　要修正

配信と Discord の開閉、自発 OFF、複数話者の声、無言、KILL 復帰、再接続、判定と受理の遅着、判定失敗時の保持、身体なし、未対応、音声非干渉、選別済み文字・演技受理の観測、未読非消費、既存キャッシュとの分離を確認した。身体ありの開場時に接続を要する既存の条件も保っている。

隔離 Chromium の標準条件では各解像度で配信6要素、Discord 20要素の位置は一定だった。追加確認した [幅1501px・長い表示名](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-HFsBrs/discord-1501-long.png)で VC 切断中の警告幅が0、KILL の右端が1574px になった。[幅1200px・通信失敗](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-HFsBrs/discord-1200-long-error.png)では VC 切断表示が縦に伸び、KILL の右端が1232px になった。幅の境界をまたぐブラウザ試験と表示修正を求めた。

`apps/soul/agent` で以下を独立実行し、順に352件、9件、63件の計424件が合格した。既存の発話演技2件で一時フォルダのハードリンクが制限されたため、2番目のコマンドは通常権限で再実行した。

```powershell
node --test src/mind/neutral-judge.test.mjs src/mind/speak-now-decisions.test.mjs src/channel/neutral-channel.test.mjs src/channel/channel-client.test.mjs src/cockpit/venue/neutral-driver.test.mjs src/cockpit/venue/neutral-venue.test.mjs "src/cockpit/cockpit-ui-*.test.mjs" "src/cockpit/view-logic/*.test.mjs"
node --test src/mind/speech-intent-motion.test.mjs
node --test scripts/cockpit-stream.test.mjs scripts/cockpit-discord-b.test.mjs scripts/cockpit-discord-f.test.mjs scripts/cockpit-discord-g.test.mjs scripts/cockpit-discord-k.test.mjs
```

## 第2巡　合格

`ui/header.mjs`、`ui/styles.mjs`、`neutral.browser.mjs` の修正を確認した。実装者の[測定結果](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-riiIOG/discord-1200.json)と独立再試験の[測定結果](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-NeKeWv/discord-1200.json)および実画像を照合した。配信と Discord の各2解像度に加え、VC 切断中の12幅、短名・長名、KILL 通信失敗の有無の全48条件に合格した。ヘッダー高52px、警告幅106.89px。長名・通信失敗時に KILL は[幅1200px](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-NeKeWv/discord-1200-long-error.png)で1124〜1186px、[幅1501px](../../../../../tmp/contextual-neutral-motion/wave-2b/cockpit-NeKeWv/discord-1501-long-error.png)で1425〜1487px に収まり、中央がクリック可能だった。

リポジトリ直下で以下を実行した。表示の277件が合格し、修正対象の `git diff --check` も正常だった。ブラウザは一時プロファイルと模擬通信を使用した。

```powershell
node --test "apps/soul/agent/src/cockpit/cockpit-ui-*.test.mjs" "apps/soul/agent/src/cockpit/view-logic/*.test.mjs"
node apps/soul/agent/src/cockpit/neutral.browser.mjs
```

10秒ごとの判定、直近60秒の件数制限付き入力、30秒での緩和、同一材料の再判定抑制、再接続の間隔、名前とモデルの縦配置と省略は合意の範囲に収まる。修正必須の指摘は残っていない。実 API の判定精度とキャッシュ命中率、実配信・実 VC は対象外とした。
