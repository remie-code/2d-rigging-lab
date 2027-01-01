# W6 E　会話中の身体切替と再起動

**実機・模擬とも通過。** 同一の配信セッション、同じChannel接続、出力枠と送信名を維持し、発話中に4回の交換を完了。Spoutの映像には下表の空白があり、連続表示は保証しない。OBSアプリは起動せず、同じ送信名を購読し続ける読み取り専用のD3D11受信機で検証した。

## 再実行と照合

Windows x64、PowerShell 7、VS x64ツール、Node、Python、Electronと既存の依存関係を使用。リポジトリ直下から実行する。実機はGPU・Unityを他担当と同時使用しない。

```powershell
node experiments/chappy-stage3d-motion/verification/run.mjs --check w6
node experiments/chappy-stage3d-motion/verification/run.mjs --live w6
python -B -X utf8 experiments/chappy-stage3d-motion/verification/switch-report.py e0828ed5-e033-45e1-86cf-bdebd87c04f4 --measure
```

記録は管理対象外の `apps/runtime-player/local/chappy-w6/<UUID>/`。模擬 `25132b68-99e0-466b-a6f9-137310ae21c8`、実機 `e0828ed5-e033-45e1-86cf-bdebd87c04f4`。両方とも終了0。上記の再集計は初回の `switch-report.json` と両方で一致。実行時の検査に加え、再集計で3体目の各フレームのInk・口の一致と開口量も照合した。根拠は `events.jsonl`、`motion-3.csv`、`raw-1.rgba` 〜 `raw-38.rgba`、`build.json`。模擬はUnityをNode子で置き換え、GPUとSpoutを無効化し、実Electron親・2Dモデル・Cockpitと同じ手順を実行。

- 実親の main.js SHA-256 は `ba37c9ac21a155369200a2df007874b083f68a54a5b39b3f47f57e132c3964f0`。Aの明示停止保存失敗対応後に再ビルド。Unity隔離版 Assembly-CSharp.dll は `90b3fde01e94fc3b6cbfba51c3782f6cbadf379cb6d9ce172c91cb33629d8296`。隔離版2D送信機とStageSpoutプラグインを検査。通常配布・登録を使わず、`C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime` の4ファイルと `apps/player-3d/local/chappy-w1-bind/models/runtime` のmanifest・bundleを検証先へ複製した。プロファイルの調整ファイルは251字、旧2D資産・3D演技52本・待機22本を同じ専用スロットに配置。
- `switch-cockpit.mjs` は実CockpitのFire、会話と音声の固定入力、無音の模擬再生、ループバックの実WSを使用。URLは標準入力のみ。外部サービス・実配信・VCなし。全8発話で場の世代と接続世代1を維持し、再生停止0。各発話は単一utteranceIdでopen、append群、endが全件受理され、件数は順に56、7、52、7、53、7、24、7。
- 初回helloの版1から最終版9まで、交換毎に空候補、次に44定義・63組へ更新。`reviewed.json` の組と一致し、定義SHAは全44件が2Dと3Dで異なり、再起動と切り戻し後も対応する身体の値に一致。各交換後、直前版と版省略のbeginを同じ接続へ直接送り計8件がinvalidPayloadで拒否された。
- 交換開始時の文はinterestを選択し、交換後の同じ文で再判定・再演なし。次の独立した発話でshared-laughter-partner-v1を選択しbegin/play/end受理。3D各子へのplayは順に世代2・3、4・5、6・7。2Dを含めた8文の世代は1〜8。対象の4操作は各文の再生開始約500ms後に親へ依頼し、表示と出力確認を受けた後も1秒以上同じ文を継続した。

## 実測

| 出力 | WS空候補 ms | 直前の可視画から次の可視画まで ms | 可視取得／画素変化 | 保存番号 | 同一文の復帰後／新規文の口形標本 |
| --- | ---: | ---: | ---: | --- | ---: |
| 最初の2D | — | — | 58／28 | 1〜2 | 切替依頼まで25 |
| 3Dへ | 9235 | 9381.538 | 254／236 | 3〜12 | 50／68 |
| IPC切断→自動復帰 | 7684 | 7789.868 | 264／241 | 13〜22 | 57／72 |
| 異常終了→明示再試行 | 7859 | 7976.015 | 218／202 | 23〜31 | 56／70 |
| 2Dへ戻る | 659 | 2972.094 | 183／92 | 32〜38 | 51／70 |

WS列はCockpit側epochMs、映像列は受信時の生QPC。交換毎に送信元不在を観測し、同じ受信機の接続番号は1〜5。各接続の先頭以外を直前の可視画と全画素比較。全38枚の縮小標本（540×640、RGBA）で透過・不透明の両方を確認。送信名 `RiggingLab-Stage-test-e0828ed5e03345e1`、論理1620×1920、出力1080×1280を5地点で確認。2DのStage報告APIからズーム1.5・パン(22,−17)を設定し、戻った後に同値。3Dはズーム1・パン(0,0)が3回とも維持された。手動の構図操作や任意の3D構図の保存、ピクセル位置は未判定。

口形標本は親から2D Stageへ送るparam_mouth_open、3Dへ送るmouth.openを記録。各復帰通知から文末までの範囲はいずれも0から約0.714〜0.715まで変化し、新規文でも変化。正常終了した3体目はUnity側216行のうちframeSeq有効215行でAIUEOの合計÷100と同一連番の開口量の最大差約1.0×10⁻⁷、全行で各Inkと口が一致。笑い87行、interest 37行、演技ID空92行。異常終了した2体の完成CSVは無く、これらと2Dでは描画後の唇の形状自体は数値確認していない。

## 隔離と障害

`switch-stage.mjs` と `verify-child.ps1` が当該起動のハンドル、ループバック認証済みソケット、OSのPID・親PID・実行パスと生存を照合。1体目42916は専用ソケットのみ破棄し180ms後に終了、その61ms後に自動起動。2体目25224は保存した子ハンドルだけを異常終了。表示なし・エラー・送信元不在・自動再起動なしを確認し、characters.retryで3体目17124へ。2D復帰時に正常終了0。最終inspectはabsent、専用profile・appData除去と子停止を確認。

先行試行 `4c1a16d0…` と `199686f5…` はStage画面からのポーリングで2D復帰直後の標本が不足した。最終試験は親の送信時に観測し、先行試行を集計に含めていない。選択窓の消失・視線設定、再起動中の明示停止と保存拒否の複合障害はこの通し試験の対象外。
