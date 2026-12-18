# Wave 2 A　Stageからの3D制御と実機記録の独立レビュー

**判定　1回目で合格。** [合意](../../../architecture/stage-phase3-decisions.md)・[計画](../../orchestration/player-stage-phase3-plan.md)・[通信契約](w0-a.md)・[前段のレビュー](w1-a.md)に照らし、Aの実装と試験、修正後の静止版・演技版の受け渡しを確認した。Aの修正必須事項はない。独立レビューではCPU試験と保存済みの実機記録の再検算を行った。Unity、GPU、OBS、UDP待受は起動していない。

## 製品差分と接続先

- [登録・再選択](../../../../../apps/runtime-player/src/main/models/three-d/stage3d-manifest.ts)の両方で、既存の共通検査に加え `motion` オブジェクトの数値 `version=1` を必須にした。ID・bundleハッシュが同じでも再検査し、設定のないW1出力は拒否する。[共通の読込](../../../../../packages/stage3d-format/Runtime/StageFormat.Json.cs)で旧出力を読めるのは再書出し用の経路。[演技設定](../../../../../packages/stage3d-format/Runtime/Motion/StageMotionProfile.cs)の身体・顔・髪・タイの全値やJSONの重複・未知項目はB/Cで検査する。Aで登録できてもCの初描画とreadyを確認するまで選択は未確定。
- [RuntimeSession](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-session.ts)の読取専用 `pid` は稼働中に限り、[自分が起動した子](../../../../../apps/runtime-player/src/main/stage/three-d/runtime-child.ts)の生存確認後に返す。[窓の検査](../../../../../experiments/player-stage-phase3/stage/preview.ps1)はPID、隔離exeの絶対パス、窓の所有プロセスとUnityWndClassを照合し、閉じた後も子が生存し窓が隠れたことを確認する。検査にはpwshを使用。Windows PowerShell 5での失敗は合格に含めていない。
- [実機試験](../../../../../experiments/player-stage-phase3/stage/w2.mjs)がPlayerの登録用検査、子管理、[EのThreeDTracking](../../../../../apps/runtime-player/src/main/controllers/tracking/three-d/three-d-tracking.ts)、Fのinspectを直接読み込む。[再生](../../../../../experiments/player-stage-phase3/stage/playback.mjs)は録測からEのobserveに渡し、入力先をbindして最後に解除する。[出力手順](../../../../../experiments/player-stage-phase3/stage/session-plan.mjs)では開始前の不在、許可後の同名・寸法・DXGI 28、停止後の不在を照合する。隔離名を意図的に先取する競合試験だけは許可前の通常判定を迂回する。

## 独立再実行

Windows、Node v24.19.0、Vitest 3.1.4。リポジトリ直下から次を実行した。製品側はサンドボックス内で一時ジャンクションの作成が制限されたため、権限を得て対象を限定したまま再実行した。

~~~powershell
pnpm.cmd --dir apps/runtime-player exec vitest run --no-cache src/main/characters src/main/models/three-d src/main/stage/three-d
node --test experiments/player-stage-phase3/stage/session-plan.test.mjs
node node_modules/typescript/bin/tsc --noEmit -p apps/runtime-player/tsconfig.json --pretty false
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-fPggRh --static
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-k4IBPH
~~~

最終結果は製品109/109件（登録簿24、manifest 41、通信形式9、実子35）、[手順の試験](../../../../../experiments/player-stage-phase3/stage/session-plan.test.mjs)11/11件、型検査と[受信の再検算](../../../../../experiments/player-stage-phase3/frame/receiver/recheck.mjs)2組とも合格。手順試験は静止版の模擬送受信で、占有中の開始、解放未確認、誤った実名・寸法・形式・画像、競合と別の失敗の混同を検出する。

## 実機記録の判定

以下の組は `experiments/player-stage-phase3/` 以下の `stage/local/<実行>/events.jsonl`・`unity.log` と `frame/receiver/local/<受信>/receiver.json`・保存画素を指す。両組ともStageとFで名・寸法・全受信画像のSHA-256が一致し、最後にexit、released、completeと受信側の不在を確認した。

| 実行・受信 | 確認した結果 |
|---|---|
| 静止 `static-2Cxw2J` / `run-fPggRh` | PID 548。16.978秒。1080×1920で非表示中の移動後に絵が変化し、再送後も同じ。中央に戻すと初回と一致。送信停止後に論理1620×1920、画素1080×1280へ変更。競合時も先取したPID 33688のマーカーが2から3へ進み、先取側の解放後に同名で送信できた |
| 演技 `tracking-rA2Eu9` / `run-k4IBPH` | PID 10088。25.148秒。録測4区間69＋204＋276＋420件、計969件。正面合わせrevision 1。窓の×で非表示になり、閉じている間も異なる2枚を受信し、再表示を確認。通常枠4枚、拡張枠2枚はすべて異なり、透明・半透明・不透明の画素を含む |

静止5枚のうち4枚で、受信側に複製された比較画像に加え、Stage側の元の `reference/sender-1.png` から `sender-4.png` も直接復号して照合した。**計7,603,200画素でRGBA差ゼロ、白黒背景の合成差もゼロ**。演技6枚には送信元の比較画像がない。動きながらの画素一致は判定していない。

演技版の[描画側計測](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageEvidence.cs)は新着830件、受信から描画ループでの読出しまで最大26.83 ms。再生側の予定時刻からの遅れは最大15.58 ms。最新値だけを取り出すため、969件との差を通信の欠落数とは解釈できない。いずれも受信fpsや総遅延の測定には使わない。Unityログには校正後にStale→Disconnected→Trackingが2回、Untracked→Trackingが2回ある。前者には再表示と枠変更中の再生休止も含む。`loss-wide` は検査開始と保存完了の間に追跡が復帰したため、その画像の瞬間の状態は確定できない。

### 修正履歴とビルドの識別

先行の `static-Qfvh18` と `static-ZDlU8m` はOUTPUT_FAILED。後者のログでhandleMatch=0を確認した。`static-lQHcwx` / `run-39b3fi` では送信元PNGと受信RGBAが異なり、受信の1920行を逆順にすると全行一致することを独立に確認した。[Cによる送信用テクスチャーの修正](w2-c.md)後の2組を最終証拠とした。修正前の演技成功 `tracking-zkCH4h` は除外した。

最終2組の起動台帳と隔離版のStageSpout.dllはSHA-256 `e5cdea963f6fd6a2d8b50a038a6c7959e2822abbc2ab20ba57343212aa7ab751` で一致した。Assembly-CSharp.dllの現物は `ae068fc3591f227cff5f5c12aacf19aa5cbe94b15afeeb9eb2a1ba0dc1824bcb` でCの申告と一致する。後者のハッシュは各起動台帳に記録されていないため、実行時の版を台帳だけから照合することはできない。

## 再現条件とW3以降

実機で再現するときはBの演技設定付き再出力、[Cの隔離版](../../../../../apps/player-3d/README.md)、Fの隔離ヘルパーと受信機、録測1・2・4、pwshを用意する。GPUを専有できる時間にリポジトリ直下で `node --experimental-transform-types experiments/player-stage-phase3/stage/w2.mjs --static` を実行し、解放後に末尾を `--tracking` に替える。新しい実行・受信ディレクトリを対応付け、上記の再検算で実行名を差し替える。

W3ではStageの現在世代に対してのみ入力を結び、旧世代のbind解除、送信停止・不在確認、設定保存、再選択と起動復元をControlへ統合する。今回の正面合わせは一時profile。実際の入力profileと校正の復元、Browserの透明化、2Dとの同名交代、隣のStageと異常終了、連続稼働時の性能はW3以降で検証する。

構図操作の実機確認はCが隔離版Unity窓へのドラッグ・ホイール操作と期待値計算を用意し、Aが起動とPID照合を担当する。Aは `viewChanged` の世代・基準revisionを確認し、新revisionの `setView` で確定値を返す。同じ子が稼働中なら変更を棄却した場合も現在値を返す。Stageと登録UUIDの組ごとに保存し、2Dから3Dに戻したときと再起動時の復元を照合する。
