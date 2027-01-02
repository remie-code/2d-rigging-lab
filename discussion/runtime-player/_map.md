# Runtime Player Map

2027-01-02　[Remieの立ち姿と重心移動](architecture/remie-tracked-stance.md)・[実装計画と進捗](implementation/orchestration/remie-tracked-stance-plan.md)　C採用、W4合格、通常環境への反映と本人の実機確認完了

2026-12-30　[RTMWの手振り・手首と指の採用判断](architecture/rtmw-hand-motion.md)・[製品化計画](implementation/orchestration/rtmw-hand-motion-plan.md)

2026-12-29　[ハンドトラッキング製品統合](architecture/hand-tracking-product.md)・[計画](implementation/orchestration/hand-tracking-product-plan.md)
2026-12-26　[GPU待機の議論](architecture/stage3d-gpu-wait.md)・[方式①の検証計画](implementation/orchestration/stage3d-gpu-wait-plan.md)

2026-12-21　[表情の採用条件](architecture/facial-response-decisions.md)・[2Dの口と3Dの目の実装計画](implementation/orchestration/facial-response-plan.md)

> Editor外のRuntime Player / Capture Host appに関する外部記憶の入口地図。

## 1. Scope

Runtime Playerは、Editorの2D Runtime Exportや専用Exporterで制作した3Dの姿を、人物ごとに登録してStageに表示する別アプリである。

Editor本体のauthoring UX、Workspace Save、Portable JSON、Texture Atlas authoring、Runtime Export生成はこのトピックの責務ではない。

## 2. Directory Map

このmapは `discussion/runtime-player/` 直下のディレクトリだけを展開する。各ディレクトリ内の詳細ファイルは、そのディレクトリの `_map.md` を読む。

| Path | Role | Status |
|---|---|---|
| [research/](research/_map.md) | 現行2Dと旧3Dの責務比較、外部入力ソース、通信仕様、成立性調査 | Created |
| [screens/](screens/) | Runtime Playerの画面責務、初期画面、Live/Setup UX | Created |
| [architecture/](architecture/) | Runtime Playerの技術スタック、process/window/package境界、runtime data flow | Created |
| [implementation/](implementation/) | Runtime Player専用の実装wave計画、domain report、review記録 | Created |
| [backlog/](backlog/) | 後から実行すべきタスク、延期されたリスク、将来wave候補 | Created |

## 3. Reading Routes

- [Phase 5の合意](architecture/stage-phase5-decisions.md)・[画面案8枚](screens/player-stage-phase5/_map.md)・[計画](implementation/orchestration/player-stage-phase5-plan.md)・[検証記録](implementation/reviews/player-stage-phase5/_map.md)。起動と設定の分離、人物管理、自動接続、左右反転。
- [Phase 4の通常環境への移行](architecture/stage-phase4-decisions.md)・[計画](implementation/orchestration/player-stage-phase4-plan.md)・[検証記録](implementation/reviews/player-stage-phase4/_map.md)。UI整理と実配信は後続。
- [Phase 3の使い方](implementation/reviews/player-stage-phase3/w5-quickstart.md)・[合意事項](architecture/stage-phase3-decisions.md)・[実施計画](implementation/orchestration/player-stage-phase3-plan.md)・[検証記録](implementation/reviews/player-stage-phase3/_map.md)。OBSでの顔の見切れ、Stageの配信枠と3D統合。

- [Phase 2 の合意事項](architecture/stage-phase2-decisions.md) と [Wave 0〜4の計画](implementation/orchestration/player-stage-phase2-plan.md) からStageの導入・設定移行・二つの出力を辿る。

- [Player構成の比較（ローカルHTML）](architecture/player-comparison/index.html) で変更前、Phase 2、Phase 3 の実装を見比べる。全体図から操作とソースの配置まで辿れる。

- 2026-12-18・[Phase 1.5 2D Runtime性能改善](implementation/orchestration/runtime-core-performance-plan.md)で本人が滑らかさの向上を実機確認。描画はNative単独60.6 fps、OBS接続時53.1 fps。[検証記録](implementation/reviews/runtime-core-performance/_map.md)。

- 一つのPlayerに一つのStageを置く構成方針は [architecture の地図](architecture/_map.md)、旧2Dと旧3Dの責務比較は [research の地図](research/_map.md) から読む。[実装の地図](implementation/_map.md)に全体計画と技術検証を記録。[Phase 1の試作](implementation/reviews/player-3d-feasibility/_map.md)で髪の振り子版まで本人が実機確認済み。
- Runtime Playerの技術判断やprocess/window/package境界を確認する場合は [architecture/](architecture/) を読む。
- Runtime Playerの画面UXを確認する場合は [screens/](screens/) を読む。
- iFacialMocapなど外部入力仕様を確認する場合は [research/](research/) を読む。
- 実装waveの計画・結果・review記録を確認する場合は [implementation/](implementation/) を読む。
- 後から実行すべきタスクや延期されたリスクを確認する場合は [backlog/](backlog/) を読む。

## 4. Current State Summary

- Runtime PlayerはEditor外のElectron desktop appとして進めている。
- Control Windowとtransparent Stage Windowを分ける。
- Runtime Playerはface tracking engineではなくtracking input consumerである。
- v0候補の入力ソースはiFacialMocap。
- Runtime Export load、runtime-core evaluated default pose Stage render、Stage pan/zoom、iFacialMocap UDP receive / parse / normalize / Control diagnosticsは実装済み。
- Runtime Export loadとInput Source connectionは独立しており、Runtime Export未ロードでもiFacialMocap接続とdiagnostics確認ができる。
- Runtime Player Wave5でInput Profile永続保存、Look Forward session neutral、Guided Calibration v0、Auto Mapping v0、slot controls、sanitized live parameter frame、Stage runtime-core Live Evaluationが実装済み。
- ユーザー実機確認でWave5のlive motionは動作し、顔・目・口は自然に見える。ただし体が静止する違和感が大きいことが確認された。
- Runtime Player Wave6はDomain A/B実装・review・Domain C docs/report integrationが完了。既存Input Profileへhead position left/right calibrationを追加でき、Auto Mappingは既存9個のhead/eyes/mouth slotsを保ったまま`body-x` / `body-z` slotsを追加する。
- Wave6 Body Follow v0は、`Body Angle X`をhead horizontal由来、`Body Angle Z`をhead tilt + head positionX由来としてmain-owned sanitized runtime parameter frameへ出力する。
- 現在のControl Window navigationは `Overview` / `Live Controller` / `Input` / `Mapping` / `Dynamics Tune` / `Stage` / `Performance Diagnostics`。Stage Windowはmodel-onlyを維持する。
- Wave6後もStage Windowはmodel-onlyで、raw tracking frame / raw head position / debug body dataを受け取らない。
- Runtime Player Wave6 final clean integration reviewはpass済み。
- Runtime Player Wave7 Domain A/Bは実装・review `pass`。Domain C final integration docs/report alignmentは [implementation/waves/wave7/runtime-player-wave7-final-integration-report.md](implementation/waves/wave7/runtime-player-wave7-final-integration-report.md) に記録する。
- Wave7でModel Mapping Profile auto-save/restoreを実装済み。Mapping調整はHeaderではなくMapping page上部の`Mapping Profile` cardで保存状態を表示し、手動Saveではなく自動保存する。
- Model Mapping Profileは`<electron userData>/model-mapping-profiles/<safe-package-id>/<fingerprint>.json`へ保存する。Runtime Export identityは`packageHash`優先、hashなしでは`packageId + packageRevision + parameterSignatureHash` fallback。
- Wave7でStage page v0を実体pageとして追加済み。Stage Window bounds、Stage view transform、Focus Stage、Reset View、Center Model、window-state保存状態を扱う。
- Window StateはModel Mapping Profileとは別に`<electron userData>/window-state/runtime-player.json`へ自動保存する。Stage Window bounds、Control Window bounds、Stage view pan/zoomを含む。
- Wave7後もStage Windowはmodel-onlyで、Runtime Export payloadとsanitized `parameterValues` live frameだけを受け取る。raw tracking frame / raw head position / debug body dataは受け取らない。
- Wave7のElectron手動確認はユーザー確認済み: Mapping/Body Follow tune後のrestart/reopen restore、Stage move/resize restore、Stage pan/zoom restore、Stage page Focus/Reset/Center、profile restore後のreal iFacialMocap trackingが期待通りに動作した。
- Runtime Player Wave8 final integration is `pass`: [implementation/waves/wave8/runtime-player-wave8-final-integration-report.md](implementation/waves/wave8/runtime-player-wave8-final-integration-report.md)。
- Wave8でBroadcast Stage Setup v0を実装済み。Runtime Export startup restore、Control Window recovery、Stage Arrange mode、click-through、always-on-top、Capture Target checklist、stable Stage title / Copy Window Titleを追加した。
- Runtime Export startup restoreはInput Source auto-connectをしない。Input Source connectionは引き続き手動Control actionである。
- click-throughは起動時Offで、永続保存しない。tray/application menuのDisable Click-throughがrecovery pathになる。
- always-on-topはdefault Offで、Window State `stageEnvironment.alwaysOnTop`として保存する。
- Runtime Player Wave9 final integration is `pass`: [implementation/waves/wave9/runtime-player-wave9-final-integration-report.md](implementation/waves/wave9/runtime-player-wave9-final-integration-report.md)。
- Wave9でOBS Browser Source probeを実装済み。Runtime Playerは`127.0.0.1` loopback HTTP/WebSocket server、tokenized Browser Source URL、token-gated Runtime Export/live parameter transport、transparent model-only Browser Source Stage client、Control Browser Source diagnosticsを持つ。
- Wave10後、Browser Source Outputがfixed primary broadcast pathであり、native Stage Windowは`Local Preview / Fallback`として残る。Window/Game Captureはprimary setup pathではない。
- Browser Source client receives Runtime Export payload plus sanitized live parameter frames only. Raw tracking frames、raw iFacialMocap diagnostics、debug calibration data、private paths、Control-only status fieldsはBrowser Sourceへ渡さない。
- Runtime Player Wave10 Domain A source/test/reviewは`pass`、Domain B final integration docs/report alignmentは [implementation/waves/wave10/runtime-player-wave10-final-integration-report.md](implementation/waves/wave10/runtime-player-wave10-final-integration-report.md) に記録済み。final integration reviewはReview-Sylphが別途担当する。
- Wave10後もBrowser Sourceがfixed primary broadcast pathであり、native Stage Windowはlocal preview/fallbackである。Browser Source client接続中はnative local preview live renderingだけをsuspendし、Browser Source rendering、input processing、mapping、body follow、dynamics、Runtime Export state、Stage transform syncは止めない。
- Controlはlocal preview suspension statusを表示し、Browser Source live-frame status/repeated renderer diagnosticsを約500msでsampleする。server/client/export/renderの重要transitionは即時反映する。
- Browser Source startup/resyncは同一Runtime Export payload適用をde-duplicateし、reload/reconnectとreplacement payload適用は維持する。
- 既存2DではSpout2送信は未実装。2D・3Dの共通出力として検証対象に加えた。obs-websocket、OBSソース自動作成、自動キャプチャ検証は従来の対象外。
- Runtime Player Wave11 final integration and clean review are `pass`: [implementation/waves/wave11/runtime-player-wave11-final-integration-report.md](implementation/waves/wave11/runtime-player-wave11-final-integration-report.md), [implementation/reviews/wave11/_map.md](implementation/reviews/wave11/_map.md)。Real iFacialMocap/OBS calibration and Stage Motion product checks remain separate gates。
- Wave11でInput Profile near/far calibrationを追加済み。既存profile without near/farは読み込み可能で、near/far missingはInput calibrationから回復できる。
- Wave11でStage Motion / Head Position FollowをStage pageへ実装済み: [screens/stage-motion-head-position-follow.md](screens/stage-motion-head-position-follow.md)。manual Stage pan/zoomをbase transformにし、calibrated head positionから一時的なhorizontal offset / depth scale offsetを合成する。
- Stage Motion settings are Window State / local display settings and auto-save. Current live offsets and smoothed runtime state are not saved.
- Browser Source receives the composed Stage transform for Stage Motion and no raw tracking frame、raw head position、calibration internals、debug diagnostics。
- Wave10 native local preview suspension remains effective: Browser Source rendering、input processing、mapping、body follow、dynamics、Runtime Export state、Stage transform sync、Stage Motionはactiveのまま維持する。
- Wave12でLive Controller pageを追加済み。Runtime Export Variant Groupsのsession-only active Variant switching、`Reset to Model Default`、native Stage / Browser Source active Variant parityを扱う。
- Wave12後もBrowser Sourceへ渡るVariant情報はsanitized active Variant selectionのみで、raw tracking frames、iFacialMocap diagnostics、calibration internals、private file pathsは渡さない。
- Wave21でDynamics Tune pageを追加済み。Runtime Exportに含まれるDynamics GroupsをPlayer側でruntime-only tuningでき、`enabled` / `strength` / `limit` / `length` / `sway` / `reaction` / `convergence` と per-group reset を扱う。
- Runtime Dynamics Tune Profileは`<electron userData>/dynamics-tuning-profiles/<safe-package-id>/<fingerprint>.json`へ自動保存し、Runtime Export artifact、Runtime Export/package-format schema、Editor sourceは変更しない。
- Native StageとBrowser Sourceは同じeffective dynamics tuningを使う。Browser Sourceへ渡るのはsanitized effective tuningであり、raw tracking frame、calibration internals、private path、Control-only debug stateは渡さない。
- Runtime Player Wave13 final integration is `pass`: [implementation/waves/wave13/wave13-final-integration-report.md](implementation/waves/wave13/wave13-final-integration-report.md)。
- Wave13のshared Stage renderer frame pacingによりlive framesとStage view/display transform invalidationが可能な範囲でsingle render loopへ合流し、duplicate unchanged Stage view/display transformsはskip/countされる。
- Wave13でControl Windowに低優先度 `Performance Diagnostics` pageを追加する: [screens/performance-diagnostics.md](screens/performance-diagnostics.md)。target Native Stage / Browser Source / Both、duration 10s / 30s、Start/Stop Capture、Copy Report、Clear Report、report preview、target availability、comparison guidanceを持つ。
- Wave13 metricsはrender count、scheduled/immediate render count、live frame message count、Stage view/display transform counts、duplicate transform skip count、coalesced live frame count、canvas size、devicePixelRatioを含む。Native StageはStage view IPC、Browser Sourceはsanitized diagnostics pathで報告する。
- Performance Diagnostics reports separate input/source indicators from render metrics and exclude raw tracking frames、calibration internals、Browser Source token、private file paths、full Runtime Export payload。
- Runtime Player Wave14 Domain A/B implementation and clean reviews are `pass`; Domain C docs/maps final integration and final clean integration review by Review-Sylph are `pass`: [implementation/waves/wave14/wave14-final-integration-report.md](implementation/waves/wave14/wave14-final-integration-report.md), [implementation/reviews/wave14/wave14-final-clean-integration-review.md](implementation/reviews/wave14/wave14-final-clean-integration-review.md)。
- Wave14 adds a renderer-owned runtime evaluation cache for invariant Runtime Export graph/scaffold/texture/template/clipping data keyed by Runtime Export identity and semantic active Variant selection. It does not cache snapshots, runtime state, dynamics state, authored/live values, evaluated vertices, opacity, draw order, visibility, or keyform samples.
- Wave14 Performance Diagnostics terms now separate `inputReceiveFpsLatest`, `inputPacketCount`, `liveFrameMessageFps`, `liveFrameMessageCount`, `appliedLiveFrameFps`, `appliedLiveFrameCount`, `renderFps`, and `renderCount`.
- Browser Source source timestamp interval diagnostics are named `liveFrameSourceTimestampFpsLatest`; this value is not raw input receive FPS.
- Wave14 preserves Browser Source/report sanitization plus Wave10 native local preview suspension, Wave11 Stage Motion, and Wave12 Variant switching boundaries.
- Runtime Player Wave15 Domain A/B implementation and clean reviews are `pass`; Domain C docs/maps final integration and final clean Review-Sylph integration review are `pass`: [implementation/waves/wave15/wave15-final-integration-report.md](implementation/waves/wave15/wave15-final-integration-report.md), [implementation/waves/wave15/_map.md](implementation/waves/wave15/_map.md), [implementation/reviews/wave15/_map.md](implementation/reviews/wave15/_map.md), [implementation/reviews/wave15/wave15-final-clean-integration-review.md](implementation/reviews/wave15/wave15-final-clean-integration-review.md)。
- Wave15 keeps normal live Runtime Player Stage / Browser Source evaluation from paying heavy snapshot validation unconditionally. Runtime Player pose evaluation defaults to `snapshotValidation: "skip"`, while runtime-core remains conservative by default unless the caller explicitly requests skip.
- Wave15 historically gated deep runtime-core profiling behind Performance Diagnostics capture. That product behavior is superseded by Wave18: current product Start Capture no longer requests deep runtime-core profiling.
- Wave15 deep capture measurement-overhead notes are historical. After Wave18, product Performance Diagnostics is lightweight Live Health / FPS / connection / fast-path proof, while runtime-core internal developer/test profiling may remain outside product reach.
- Wave15 preserves Browser Source/report sanitization plus Wave10 native local preview suspension, Wave11 Stage Motion, Wave12 Variant switching, and Wave14 runtime evaluation cache boundaries.
- Runtime Player Wave16 Domains A-D, Domain E final integration, and follow-up clean review are `pass`: [implementation/waves/wave16/wave16-final-integration-report.md](implementation/waves/wave16/wave16-final-integration-report.md), [implementation/waves/wave16/_map.md](implementation/waves/wave16/_map.md), [implementation/reviews/wave16/_map.md](implementation/reviews/wave16/_map.md)。Real Runtime Export/iFacialMocap/OBS confidence remains a separate human gate。
- Wave16 adds runtime-core compiled evaluator v0 and connects Runtime Player to immutable `CompiledRuntimeModel` plus renderer-target-local mutable `RuntimeModelInstance`s for Native Stage / Browser Source evaluation.
- Wave16 preserves Runtime Export format, public snapshot DTO shape, Browser Source/report sanitization, Wave10 native local preview suspension, Wave11 Stage Motion, Wave12 Variant switching, Wave14 cache semantics, and Wave15 validation/profiling gating.
- Wave16 Performance Diagnostics interpretation treats copied runtime-core phase fields as compiled-path frame costs. `runtimeModelCompileDurationMs` is copied as a scaffold-build/cold-path latest metric, not as a per-frame runtime-core phase.
- Runtime Player Wave17 Domains A-D implementation、Domain E final integration、final Review-Sylph integration reviews are `pass`: [implementation/waves/wave17/wave17-final-integration-report.md](implementation/waves/wave17/wave17-final-integration-report.md), [implementation/waves/wave17/_map.md](implementation/waves/wave17/_map.md), [implementation/reviews/wave17/_map.md](implementation/reviews/wave17/_map.md)。
- Wave17 adds additive `RuntimeModelInstance#evaluateRenderFrame(...)` / render-frame result types, bypasses public snapshot/public drawable DTO materialization in runtime-core render-frame evaluation, and makes Runtime Player live evaluated Stage render input default to render-frame mode.
- Wave17 keeps explicit snapshot mode for initial/static diagnostic/default-pose paths that need public snapshot diagnostics. Public `evaluateFrame(...)`, `evaluateRuntimeFrame(...)`, public snapshot DTO shape, and public snapshot freshness remain compatible.
- Wave17 preserves Browser Source / Native Stage target-local runtime instance ownership, Runtime Export format, Editor export behavior, package-format schema, dependencies, lockfile, and `pnpm install` boundary.
- Wave17 Performance Diagnostics surfaces `compiledRenderFrameCount`, `publicSnapshotMaterializationCount`, and `runtimeCoreRenderFrameOutputDurationMs`; copied reports scope render-frame fast-path metrics separately from public snapshot path metrics and print `renderInputDrawableMappingDurationMs` for the compatibility source field `snapshotToRenderDrawableDurationMs`.
- Runtime Player Wave18 Domains A-B implementation、Domain C docs/maps final integration、final Review-Sylph integration reviews are `pass`: [implementation/waves/wave18/wave18-final-integration-report.md](implementation/waves/wave18/wave18-final-integration-report.md), [implementation/waves/wave18/_map.md](implementation/waves/wave18/_map.md), [implementation/reviews/wave18/_map.md](implementation/reviews/wave18/_map.md), [implementation/reviews/wave18/wave18-final-spec-completion-review.md](implementation/reviews/wave18/wave18-final-spec-completion-review.md), [implementation/reviews/wave18/wave18-final-design-development-review.md](implementation/reviews/wave18/wave18-final-design-development-review.md), [implementation/reviews/wave18/wave18-final-test-docs-review.md](implementation/reviews/wave18/wave18-final-test-docs-review.md)。
- Wave18 makes Performance Diagnostics lightweight Live Health / FPS / connection / fast-path proof, not a product deep profiler. Product Start Capture no longer enables runtime-core deep profiling.
- Wave18 removes product Stage / Browser Source runtime-core profiling transport through Control, Stage IPC, Browser Source HTTP/WS, and Browser Source client handling. Runtime-core internal developer/test profiling may remain outside product reach.
- Wave18 copied product reports omit deep runtime-core phase timings and `runtimeModelCompileDurationMs` as product-facing timing while keeping Wave17 fast-path proof counters such as `compiledRenderFrameCount`, `publicSnapshotMaterializationCount`, transient counters, and runtime instance cache counters. `publicSnapshotMaterializationCount` is now a cheap Runtime Player evaluation-profile counter independent of deep profiling.
- Deterministic implementation pass and objective captures are complete through Waves13–20; the remaining product gates are bounded and separate: OBS/CEF alpha/WebGL2/model visual confidence, real iFacialMocap motion and Dynamics Tune/Stage Motion/Variant parity, and packaged/dev Electron lifecycle. Existing logs are objective observations and do not establish subjective smoothness or a universal 60 FPS guarantee。
- Wave21 remains Domain A/B pass; Domain C human checks are pending for Native Stage/Browser Source parity, persistence, reset, different-export isolation, and Runtime Export artifact immutability。Wave22/23 source/test/review pass remains separate from real iFacialMocap + vowel-rig gates (closed-vowel coupling, transition smoothness, “e” parasitism, “u” jitter, and unsmoothed-step acceptability)。
- Wave22 couples vowel-lipsync `param_mouth_open` to winner intensity `w`; Wave23 generalizes mouth-vowel output to normalized convex blending with `mouth_open=s`. Evidence and review indexes are [wave22](implementation/waves/wave22/_map.md), [wave23](implementation/waves/wave23/_map.md), [wave22 review](implementation/reviews/wave22/_map.md), and [wave23 review](implementation/reviews/wave23/_map.md)。
- AI-cohost C7 remains an accepted human visual closure, not a measured two-instance performance gate; do not reopen Runtime Player deep profiling or schedule optimization from that observation without a separate user decision. Current AI control-channel truth remains in [../ai-cohost/architecture/runtime-player-control-channel.md](../ai-cohost/architecture/runtime-player-control-channel.md)。
- advanced mapping editor、Spout Output、TCP transport、dedicated Model page、dedicated raw/input Diagnostics pageはfuture。Performance Diagnostics pageはWave13で別枠として実体化済み。

## 5. Related Topics

- AI共演者(ai-cohost)構想による外部操縦チャネル(AI入力ソース)の議論は [../ai-cohost/architecture/runtime-player-control-channel.md](../ai-cohost/architecture/runtime-player-control-channel.md) に置く(2026-07-10 規約合意)。runtime-player 側の実装が始まる場合も、議論の正は ai-cohost トピックとする。

## 6. Next Navigation

Wave21の実装事実を確認する時は [implementation/orchestration/player-wave21-plan.md](implementation/orchestration/player-wave21-plan.md)、[implementation/waves/wave21/_map.md](implementation/waves/wave21/_map.md)、[implementation/reviews/wave21/_map.md](implementation/reviews/wave21/_map.md)、[screens/dynamics-tune-profile.md](screens/dynamics-tune-profile.md) を読む。Wave22/23 lipsync evidenceは [implementation/waves/wave22/_map.md](implementation/waves/wave22/_map.md)、[implementation/reviews/wave22/_map.md](implementation/reviews/wave22/_map.md)、[implementation/waves/wave23/_map.md](implementation/waves/wave23/_map.md)、[implementation/reviews/wave23/_map.md](implementation/reviews/wave23/_map.md) を読む。Dynamics Tune / Browser Source parity確認では [screens/browser-source-output-probe-v0.md](screens/browser-source-output-probe-v0.md)、Control Window navigation確認では [screens/control-window-screen-structure.md](screens/control-window-screen-structure.md)、Tracking/Input boundaryは [screens/tracking-setup-live-mapping.md](screens/tracking-setup-live-mapping.md) を読む。さらに次候補を再検討する時は、まず [backlog/](backlog/) で延期タスクと実行triggerを確認する。
