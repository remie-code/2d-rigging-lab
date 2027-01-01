# W2 E　Cockpitから実機の3D描画・Spout2受信まで

2027-01-01。[計画](../../orchestration/chappy-stage3d-wave-plan.md) に沿い、[専用ランナー](../../../../../experiments/chappy-stage3d-motion/verification/run.mjs) と [Electron起動](../../../../../experiments/chappy-stage3d-motion/verification/stage.mjs)・[発話と収録](../../../../../experiments/chappy-stage3d-motion/verification/speech.mjs)・[受信機ビルド](../../../../../experiments/chappy-stage3d-motion/verification/receiver.ps1)・[照合と動画](../../../../../experiments/chappy-stage3d-motion/verification/video.py) を追加。製品変更なし。

**実機映像**　ローカルの `apps/runtime-player/local/chappy-w2/90a1f3a5-921a-4d0a-99ec-4b3be0776240/speech.mp4`。H.264、1280×960、30 fps、624フレーム、20.8秒、無音。左が受信画像、右が取得時刻に近いUnityの形状値。受信間は前の画像を保持した。開度は5母音の和。画面の更新と記録の時差があるため1フレーム単位の同期や遅延の測定には使わない。

## 条件と結果

- Windows、Node 24、Electron、GPU占有中のみ隔離版Unityを使用。通常の配布先を変更せず、毎回新規のローカルフォルダーに親をビルドした。新規スロット・設定ウィンドウの登録APIで `apps/player-3d/local/chappy-w1-bind/models/runtime/model.stage3d.json`（22役）を読み込み、3D対応、選択成功、表示・保存ID一致、読み込み終了、エラーなし、プレビュー可視を確認。実機ビルドの `runtime-player/out/main/main.js` に自律側の `bindBeforeOutput: true` と出力順序の分岐を確認した。UDP生成を禁止し、演技カタログ・個別調整は未導入。
- [Cの固定発話](../../../../../apps/soul/agent/scripts/verify-stage3d-speech.mjs) は実CockpitのローカルHTTP、Fire、文単位再生処理、Channel経由。LLM・TTS・音声再生器・Discordの接続先は模擬。2400msの無音PCMと固定の母音・強度を供給した。認証URLは標準入力だけで渡し、終了後に検証プロファイルとキャッシュを除去した。
- **模擬子**　`312a2f2a-003b-42f0-9844-5d3fb8327dc2`。実Electronと [Nodeの模擬子](../../../../../apps/runtime-player/src/main/stage/three-d/runtime.fixture.mjs) で配信の中断と再発話。182フレームで各母音の非ゼロ、全フレームの和と open の一致、最後の閉口を確認した。
- **実Unity**　`stream all` の6文と `discord kill` の2文。open・append・end・中断のsetを受理。受信期間内のUnity 1,243サンプルで失効0。完走5文の母音の最大値は毎回あ・い・う・え・おの順、中断3文ではあ・い・うの順。Mouth と Ink は各母音で全件一致。開度0〜73.28%、口角11〜18.33%、瞬き0〜100%、揺れの基準姿勢からの最大角度0.739°。受信映像の抜粋でも発話ごとの口形変化、2.3秒付近の閉眼と復帰を確認した。
- **OBS用出力**　隔離版の名簿と専用UUIDの送信名を使い、[Phase 4の読取専用受信機](../../../../../experiments/player-stage-phase4/verify/spout/receiver.cpp) の対象名だけを一時ソースで変更。DXGI 28、1080×1280、透過と不透明を含む276枚を単一接続で20.748秒間取得、最長間隔95ms。停止後に送信名が不在であることを確認。実OBS、通常版の名簿、本番モデル登録、外部サービス、耳での同期、配信・VC、長時間の復帰は未確認。

| 操作と映像の目安 | 発話世代の移行 | 初めて開度0を観測 | 次の open 要求 |
|---|---|---:|---:|
| 配信の中断 7.30秒 | 2 → 3 | 416ms | 635ms |
| 配信のKILL 11.36秒 | 4 → 5 | 454ms | 646ms |
| DiscordのKILL 16.68秒 | 1 → 2 | 438ms | 651ms |

表の時間は Cockpit の control から数えた。最初のゼロはUnityの標本値で、厳密な所要時間は不明。各操作後450ms以上590ms未満の区間では開度が0.01%未満で、初めて0を観測してから次の open まで0を維持。旧文の自然な閉口区間に重なるため、世代・文番号と次の open を照合し、操作から再発話の先頭1000msまでそれぞれ99サンプルで「え・お」が0のまま、次の文で再び発音することも検査した。

## 再現と確認

リポジトリ直下から実行。VS 2022 C++ x64 と Windows SDK、導入済みの Player と Soul の依存関係、上記モデルが必要。実機のみ B が用意した `apps/player-3d/local/build-isolated`、隔離版Spout2ヘルパー、Python 3.11、Pillow、メイリオ、ffmpeg を使用する。私的なモデルと動画・原画はリポジトリに含めない。

```powershell
# 既存記録の再照合。起動・再収録不要
python -X utf8 experiments/chappy-stage3d-motion/verification/video.py 90a1f3a5-921a-4d0a-99ec-4b3be0776240 --measure
# GPU無効、模擬子
node experiments/chappy-stage3d-motion/verification/run.mjs --check
# Unity・GPUの排他取得後のみ
node experiments/chappy-stage3d-motion/verification/run.mjs --live
```

`build.json` に利用ビルドのSHA-256、`events.jsonl` に操作と受信、`motion.csv` にUnityの最終形状、`report.json` に集計を保存した。初回収録後に旧文の再開を検出する検査を追加し、同じ記録で `--measure` を実行した。上表の追加集計はその標準出力で確認できる。
