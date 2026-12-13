# 窓音 Wave 2 独立レビュー

**第3巡で合格。** 第1巡と第2巡の画像・VC の指摘は修正済み。対象試験、ホスト全体回帰、Windows の隔離配信・模擬 VC、ブラウザー操作とログ描画を確認した。

## 第1巡の指摘と第2巡の再確認

同じ窓を保持したまま WASAPI の取得が失敗すると、音声の世代更新に巻き込まれて有効な JPEG まで失効した。撮影を終えて送信待ちの状態で取得失敗を注入し、画像の `isCurrent()` が `true` から `false` に変わる一方で同じ窓の次の撮影は成功することを独立再現した。窓音を OFF にしただけでも同じ問題が起きた。音声の世代と画像の対象の変更を分ける必要があった。

第2巡では、音声世代の更新で PCM と音声リースを失効させる。画像は同じ場・接続・窓の取得失敗や OFF をまたいで有効で、窓の消失、選択変更、場や接続の変更で失効する。撮影中の取得失敗、送信待ちの画像、OFF と再度 ON、窓消失の試験を確認した。[場の窓音と画像のガード](../../../../../apps/soul/agent/src/cockpit/venue/window-audio.mjs) · [場の世代試験](../../../../../apps/soul/agent/src/cockpit/venue/window-audio.test.mjs)

第2巡で実装担当の追加監査により、Discord が VC の内部リンクを外してから話者と出口の片付けを終えるまで `joined` が残り、その間に旧窓の音を送れる競合が判明した。第3巡ではリンクを外した時点の同期通知で窓音と画像履歴を停止し、`turn/start` の直前にも現行の VC キーを再読する。Discord の出口の `dispose` を保留する試験で同期通知を確認し、Cockpit の接続試験では表示が `joined` の間に窓音が停止することを確認した。通知がない場合の送信直前の失効、移動、退出、同じ VC への再入室も確認した。[Discord のリンク解除](../../../../../apps/soul/agent/src/discord/discord-experience.mjs) · [Discord 接続試験](../../../../../apps/soul/agent/src/discord/discord-experience-discord-i.test.mjs) · [Cockpit 統合試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server.test.mjs)

## 設計適合と試験

- Cockpit の設定は配信・Discord で独立して保存する。不正な入力を 400、永続化失敗を 500 にし、保存後の HTTP 応答と SSE に共通の revision を載せる。配信・Discord の場の開始、切替、終了、模擬 VC の移動・退出・再入室、および旧場の音声失効を HTTP の試験で確認した。[Cockpit 統合試験](../../../../../apps/soul/agent/src/cockpit/cockpit-server.test.mjs)
- 窓だけを ON にした場合も会話に一時スレッドを要求する。モデルと実効の `thread.ephemeral` を Codex 側で照合し、非対応モデル、永続スレッド、実効状態不明の場合は音声を外す。音源ごとに準備、失効、成功した推論での消費確定を行う。`turn/start` に渡す実際の入力を検査する試験では、窓音の失効後も人の音声、有効な画像、Discord の共有資料を個別に扱い、古い窓の画像だけを外せる。音声と画像の一時ファイルは成功時・失敗時とも後片付けする。[Codex 試験](../../../../../apps/soul/agent/src/mind/codex-session.test.mjs) · [Fire 音源統合試験](../../../../../apps/soul/agent/src/mind/fire-window-audio.test.mjs)
- OCR と画面履歴は共有した固定窓で撮影し、画像の対象確認を認識後・履歴再利用時にも行う。取得中の窓差し替えで古い認識結果を追加しない。文字起こし、Decision、記憶、小タスクの入口に窓音の履歴を接続する差分はない。[OCR 試験](../../../../../apps/soul/agent/src/eyes/game-dialogue-ocr-scheduler.test.mjs) · [画像履歴試験](../../../../../apps/soul/agent/src/eyes/vision-history.test.mjs)
- 独立再実行は Cockpit、周辺 UI、模擬 Discord、窓世代、Fire、Codex、OCR・画面履歴・窓音履歴で、第2巡が12ファイル 580/580、第3巡が Discord 接続試験を含む13ファイル 602/602。サンドボックス内での全体試験は既存の発話モーション記録3件が `fs.link` の `EPERM` で失敗した。実装担当が最終差分を Windows ホストで再実行し、Soul agent 全体 2773/2773、関連対象 360/360 を確認した。`git diff --check` は合格。

## 実測の照合

Windows ホストの製品 Codex アダプター、実 GPT-6.3 Astra、合成音声と JPEG 3枚。各条件は1回。初出力は以下。音源末尾の合成符号を応答と照合し、アダプターが報告した成功と一時ファイルの後片付けを証跡で確認した。数値に合否の閾値は置かない。証跡は `tmp/window-audio-wave2/adapter-host.log` と `tmp/window-audio-wave2/adapter-host-10s.log`。

| 入力区間 | 人だけ | 窓だけ | 両方 |
| --- | ---: | ---: | ---: |
| 180秒 | 7.156秒 | 8.807秒 | 9.764秒 |
| 10秒 | 5.274秒 | 5.596秒 | 7.060秒 |

- 配信の隔離 Cockpit では、合成音声・別プロセスの窓・実 Astra を使用。最初の Fire は人 5.874秒（1人）と窓 7.460秒（2クリップ）の両方が受理・確定された。人の音を切り、別の窓へ変更して最小化した後は窓 1.710秒を確定した。対象を閉じたときの Fire は HTTP 202 で窓音は `target-missing`・0秒となり、同名の別プロセスで窓を開いた後は窓 1.490秒を確定した。非対応モデルの状態、Cockpit 再起動による設定復元、EOF での終了、一時領域の後片付けも確認した。
- 模擬 VC の隔離 Cockpit と実 Astra では、人 9.50秒（合成2話者・2クリップ）と窓 6.46秒（1クリップ）を同じ Fire で受理・確定した。最小化中は窓 1.67秒を確定し、閉窓時の窓音は `target-missing` で 0秒、同名の別プロセスでの再開後は窓 1.62秒を確定した。退出後の Fire は HTTP 409 `not-in-vc` で新しい診断を残さず、同じ VC への再入室と人の音 OFF の後に窓 1.49秒を確定した。VC 移動は上記の自動試験で確認した。実機証跡領域は `tmp/window-audio-wave2-host-e2e/`。
- 共通時刻ラベルの別試行では、共通区間 `+0.000〜+9.493 秒` に人 `+0.564〜+6.438 秒`、窓 `+1.734〜+2.364 秒` と `+2.734〜+9.484 秒` が載った。窓 PCM の時刻間隔 0.370秒はラベルに保持されていた。専用トーンによる追加試験では再生開始直後に 16.184 ms と 24.680 ms の間隔が1回ずつあり、3〜13秒の各1,000パケットに空白はなかった。0.370秒の間隔は再現せず、原因は未特定。[Wave 2 完了記録](../../waves/window-audio/wave-2-completion.md)
- オーケストレーターが別のブラウザー経路から隔離 Cockpit を操作し、配信・Discord とも初期 OFF、各場の独立した設定、人の音 OFF、窓未選択の案内、GPT-6.2 Astra の非対応表示と設定の保持を確認した。実 Astra の配信では、同じログ行に人 5.9秒（1人）と窓 45.0秒が出て、合成の発話と電子音への返信を確認した。人を OFF にすると窓だけ 1.8秒、閉窓時には未送信理由、再開後は窓 0.9秒が表示された。操作待ちを含む約47秒の試行では窓 PCM に初期 210 ms と、開始から約23.5秒の時点で 20 ms の時間差を各1回観測した。両ブラウザー試験で正常終了し、隔離資料を削除した。

実機試験には専用の窓、合成音と模擬 VC を使った。普段のゲーム・ココフォリアや実 VC での会話、反応の自然さ、長時間の負荷は本人確認に残る。

参照した設計と基盤証跡は [窓音の合意](../../../architecture/window-audio.md)、[直接音声](../../../architecture/direct-audio.md)、[事前実験](../../../experiments/window-audio-probe-2026-12.md)、[Wave 計画](../../orchestration/window-audio-wave-plan.md)、[Wave 1A](wave-1a-review.md)、[Wave 1B](wave-1b-review.md)、[Wave 1C](wave-1c-review.md)。
