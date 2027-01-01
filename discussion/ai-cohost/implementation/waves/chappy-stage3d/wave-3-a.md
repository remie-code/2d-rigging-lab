# W3 A　代表6本のカタログと親の演技制御

[計画](../../orchestration/chappy-stage3d-wave-plan.md)と[身体別の対応](wave-0-a.md)・[W2の親入力](wave-2-a.md)に基づく。[試作台帳](../../../../../experiments/chappy-stage3d-motion/catalog/takes.json)の既存 ID と注視先を使う。映像の比較と本人確認は別途必要。

| 台帳 | performanceId | attentionTargetId | clipId |
| --- | --- | --- | --- |
| 10 | interest | partner | interest |
| 11 | interest | game | game-curiosity-v1 |
| 19 | shared-laughter | partner | shared-laughter-partner-v1 |
| 34 | startled-recoil | game, viewers | startled-recoil-game-v1 |
| 45 | wonder-nuances--ponder | game | wonder-ponder-v1 |
| 47 | wry-headshake | game, viewers | wry-headshake-v1 |

## 導入

1. Player を停止し、対象スロットの `<userData>` を確認する。`apps/runtime-player/assets/` 起点の `performances/<performanceId>.json` と `performance-bindings/3d/<performanceId>.json` を、上表の5 IDについて同じ相対パスへ配置する。既存の同名定義がある場合は差分を確認する。説明は従来の `speech-motions` から抽出し、考え込みは親と子の説明を改行でつないだ。旧2Dのファイルはそのまま併用できる。
2. D の `stage3d-motions/speech/<clipId>.json` 6本と対象モデル用の `stage3d-motions/profiles/<bundle-sha256>.json` を同じ相対パスに置く。モデルの ID と bundle が一致する調整を使用する。起動時に自動でコピー・上書きする処理はない。通常スロットへの導入は行っていない。
3. Player を起動し、自律入力で対象の3Dを選択する。親はファイルの検査後、ID と SHA-256 を Unity に渡す。Unity の有効 ID と能力を反映した `server.hello` または `server.capabilities` の `speechMotions.pairs` を確認する。全能力が揃った場合は上表の8組。未対応の組は選択・解決ともに除外する。追加・変更後は再起動が必要。

## 検証

製品の親側は W2 のカタログ、文ごとの順序管理、イベント送信をそのまま使用する。A の追加は上記の共通定義5件、3D対応5件と `apps/runtime-player/src/main/controllers/autonomous/control-channel/stage3d-speech-distribution.integration.test.ts`。

`apps/runtime-player/` で次を実行する。履歴保存にハードリンクを使うため通常環境を使用する。

```powershell
$env:NEUTRAL_MOTION_MODEL_JSON='C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime/runtime/model.json'
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts channel-body.integration.test.ts stage-channel.test.ts channel-request-dispatch.test.ts channel-server.test.ts channel-server-events.test.ts channel-intent-validation.test.ts control-channel-overlay-store.test.ts speech-sentence-motion-integration.test.ts speech-motion-distribution.test.ts speech-motion-assets.test.ts channel-neutral.test.ts speech-timeline-state.test.ts chappy-stage3d-catalog-compatibility.test.ts body-motion-catalog.test.ts neutral-motion-library.test.ts autonomous-three-d.test.ts stage3d-speech-distribution.integration.test.ts
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

身長調整後の6本を使い、17ファイル256件と型検査が成功した。追加11件で以下を確認した。

- 新規の一時スロットに3Dだけを置いて8組と共通定義5件の履歴を確認した。旧2Dを加えた再読み込みでも3Dの候補と履歴は変わらず、2Dは従来の63組を保ち、対応する意味と ID が一致した。
- 6本すべてに脚の接地・指・視線の能力が必要。考え込みの顎接触、驚きの Startled と MouthFlat、苦笑の WrySmile、笑いの EyeSmile、前傾の承認 ID を個別に外し、該当する組だけが消えることを確認した。
- 実際のループバック WebSocket、製品の `bindAutonomousThreeD`、制御した時計、模擬 Unity を使用した。承認リストを6本のファイルの SHA-256 と照合。考え込み開始から3.6秒後の笑い、同じ文の重複、終了後の取り消し、次の文と次の世代での同一クリップ再指示、旧世代の遅着、同一フレーム間の play と cancel を照合した。全8組とも end 後に11秒進めても親は余分な cancel を送らない。

ここで確認したのは親の通知まで。Unity での自然終了・余韻、接触や接地の見え方、個別調整の実モデル照合、Spout2 受信は B・D・E の検証に分ける。
