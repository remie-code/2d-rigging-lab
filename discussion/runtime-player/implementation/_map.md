# Runtime Player Implementation Map

2026-12-30　[RTMWの手首・指の製品化](orchestration/rtmw-hand-motion-plan.md)

2026-12-29　[ハンドトラッキング製品統合](orchestration/hand-tracking-product-plan.md)
2026-12-26　[GPU完了待ちの検証計画](orchestration/stage3d-gpu-wait-plan.md)

2026-12-21　[表情の実装計画](orchestration/facial-response-plan.md)・[進捗とレビュー](reviews/facial-response/_map.md)

> Runtime Player / Capture Host app の実装wave、orchestration plan、実装報告、review記録の入口地図。

## 1. Scope

この階層は、Editor外アプリである Runtime Player の実装作業だけを扱う。

Editor本体の実装waveは `discussion/implementation/` に残し、Runtime Player のwaveはこの階層で別管理する。

## 2. Directories

| Path | Role | Status |
|---|---|---|
| [orchestration/](orchestration/) | Runtime Player実装waveの計画と起動basis | Created |
| [waves/](waves/) | Runtime Player実装waveごとのdomain report / final report | Created |
| [reviews/](reviews/) | Runtime Player実装waveごとのreview report | Created |

## 3. Key Files

[Phase 5 の計画](orchestration/player-stage-phase5-plan.md) と [検証記録](reviews/player-stage-phase5/_map.md)。UI刷新と左右反転。

[Phase 4 の計画](orchestration/player-stage-phase4-plan.md) と [検証記録](reviews/player-stage-phase4/_map.md)。普段のPlayerへの移行と復旧。

[Phase 3 の計画](orchestration/player-stage-phase3-plan.md) と [検証記録](reviews/player-stage-phase3/_map.md)。配信枠と3Dの制作・再生経路。

[Phase 2 の計画](orchestration/player-stage-phase2-plan.md) と [検証記録](reviews/player-stage-phase2/_map.md)。Phase 1.5完了後のStage再構成。

2026-12-18　[Phase 1.5の性能改善](orchestration/runtime-core-performance-plan.md)を開始。Stage再構成前に両モデルの評価を高速化する。

2026-12-18　[2D・3Dの全体計画](orchestration/player-stage-roadmap.md)と[最初の技術検証](orchestration/player-3d-feasibility-plan.md)。既存2DのWave番号とは別に管理する。[各検証の結果](reviews/player-3d-feasibility/_map.md)を参照。

| Path | Status | Content |
|---|---|---|
| [orchestration/player-wave1-plan.md](orchestration/player-wave1-plan.md) | Completed / final pass | Runtime Player Wave1: Electron app shell + Control/Stage placeholder screen |
| [orchestration/player-wave2-plan.md](orchestration/player-wave2-plan.md) | Completed / final pass | Runtime Player Wave2: Runtime Export directory load + static Stage render |
| [orchestration/player-wave3-plan.md](orchestration/player-wave3-plan.md) | Completed / final pass | Runtime Player Wave3: runtime-core evaluated default pose + Stage pan/zoom/reset view |
| [orchestration/player-wave4-plan.md](orchestration/player-wave4-plan.md) | Completed / final pass | Runtime Player Wave4: iFacialMocap UDP receive + tracking debug diagnostics |
| [orchestration/player-wave5-plan.md](orchestration/player-wave5-plan.md) | Completed / final pass | Runtime Player Wave5: Tracking Setup + Live Mapping v0 |
| [orchestration/player-wave6-plan.md](orchestration/player-wave6-plan.md) | Completed / final pass | Runtime Player Wave6: Body Follow v0 from head rotation / head position |
| [orchestration/player-wave7-plan.md](orchestration/player-wave7-plan.md) | Completed / final pass | Runtime Player Wave7: persistent Mapping / Body Follow profile + Stage page and Stage state persistence |
| [orchestration/player-wave8-plan.md](orchestration/player-wave8-plan.md) | Completed / final pass | Runtime Player Wave8: Broadcast Stage Setup v0 |
| [orchestration/player-wave9-plan.md](orchestration/player-wave9-plan.md) | Completed / final pass | Runtime Player Wave9: OBS Browser Source Probe |
| [orchestration/player-wave10-plan.md](orchestration/player-wave10-plan.md) | Completed / final pass | Runtime Player Wave10: Broadcast Performance Foundation |
| [orchestration/player-wave11-plan.md](orchestration/player-wave11-plan.md) | Completed / final pass | Runtime Player Wave11: Stage Motion / Head Position Follow |
| [orchestration/player-wave12-plan.md](orchestration/player-wave12-plan.md) | Completed at source/domain level | Runtime Player Wave12: Live Controller Variant switching |
| [orchestration/player-wave13-plan.md](orchestration/player-wave13-plan.md) | Completed / final pass | Runtime Player Wave13: Stage Frame Pacing Diagnostics |
| [orchestration/player-wave14-plan.md](orchestration/player-wave14-plan.md) | Completed / final pass | Runtime Player Wave14: Runtime Evaluation Cache / Diagnostics Semantics |
| [orchestration/player-wave15-plan.md](orchestration/player-wave15-plan.md) | Completed / final pass | Runtime Player Wave15: Runtime Snapshot Hot-Path Cleanup |
| [orchestration/player-wave16-plan.md](orchestration/player-wave16-plan.md) | Completed / final pass; real Runtime Export/iFacial/OBS confidence gate pending | Runtime Player Wave16: Runtime Core Compiled Evaluator v0 |
| [orchestration/player-wave17-plan.md](orchestration/player-wave17-plan.md) | Completed / final pass; residual OBS/product confidence tracked separately | Runtime Player Wave17: Compiled Render Frame Fast Path |
| [orchestration/player-wave18-plan.md](orchestration/player-wave18-plan.md) | Completed / final pass; objective captures recorded, visual/product confidence pending | Runtime Player Wave18: Lightweight Performance Diagnostics Cleanup |
| [orchestration/player-wave19-plan.md](orchestration/player-wave19-plan.md) | Completed / final pass; OBS/Chrome comparison confirmed environment limit | Runtime Player Wave19: Browser Source rAF cadence diagnostics to distinguish OBS/CEF half-rate rAF from renderer/scheduler backlog |
| [orchestration/player-wave20-plan.md](orchestration/player-wave20-plan.md) | Completed / final pass; manual packaged app lifecycle smoke pending | Runtime Player Wave20: Control Window close quits app, Stage close is recoverable, and Focus Stage reopens a closed Stage |
| [orchestration/player-wave21-plan.md](orchestration/player-wave21-plan.md) | Domain A/B pass; Domain C pending | Runtime Player Wave21: Runtime Dynamics Tune Profile for per-export live dynamics tuning in Player without modifying Runtime Export artifacts. Domain reports/reviews live under [waves/wave21/](waves/wave21/) and [reviews/wave21/](reviews/wave21/). |
| [orchestration/player-wave22-plan.md](orchestration/player-wave22-plan.md) | Domain A/final integration pass; real-device vowel gate pending | Runtime Player Wave22: Vowel Lipsync Mouth-Open Coupling v0 — 母音リップシンク有効時に `param_mouth_open` を jawOpen から発話強度 w 駆動へ差し替え（無効/非対応は jawOpen 温存）。Evidence: [waves/wave22/_map.md](waves/wave22/_map.md), [reviews/wave22/_map.md](reviews/wave22/_map.md)。 |
| [orchestration/player-wave23-plan.md](orchestration/player-wave23-plan.md) | Domain A/final integration pass; real-speech vowel gate pending | Runtime Player Wave23: Vowel Lipsync Shape Blend v0 — 母音を単一勝者(argmax)から正規化凸ブレンドへ拡張し、`mouth_open=s`へ一般化。Evidence: [waves/wave23/_map.md](waves/wave23/_map.md), [reviews/wave23/_map.md](reviews/wave23/_map.md)。 |
| [orchestration/thumbnail-capture-wave-plan.md](orchestration/thumbnail-capture-wave-plan.md) | 完了・人間ゲート合格(2026-10-28) | サムネ用の透過スクショ(Capture PNG)。Stage / Live Controller ページ、ピクチャ\Runtime Player\ に保存。材料の棚卸しは [thumbnail-capture-inventory.md](thumbnail-capture-inventory.md) |
| [orchestration/runtime-player-wave-planning-conventions.md](orchestration/runtime-player-wave-planning-conventions.md) | Active convention | Runtime Player wave final integration documentation alignment convention |
| [waves/wave1/runtime-player-wave1-domain-a-electron-shell-placeholder-ui-report.md](waves/wave1/runtime-player-wave1-domain-a-electron-shell-placeholder-ui-report.md) | Pass | Domain A Electron shell + placeholder UI completion report |
| [waves/wave1/runtime-player-wave1-final-integration-report.md](waves/wave1/runtime-player-wave1-final-integration-report.md) | Pass | Runtime Player Wave1 final integration report |
| [waves/wave2/runtime-player-wave2-domain-a-runtime-export-loader-ipc-report.md](waves/wave2/runtime-player-wave2-domain-a-runtime-export-loader-ipc-report.md) | Pass | Runtime Player Wave2 Domain A Runtime Export loader + IPC contract |
| [waves/wave2/runtime-player-wave2-domain-b-static-stage-renderer-report.md](waves/wave2/runtime-player-wave2-domain-b-static-stage-renderer-report.md) | Pass | Runtime Player Wave2 Domain B static Stage renderer |
| [waves/wave2/runtime-player-wave2-final-integration-report.md](waves/wave2/runtime-player-wave2-final-integration-report.md) | Pass | Runtime Player Wave2 final integration report |
| [waves/wave3/_map.md](waves/wave3/_map.md) | Pass | Runtime Player Wave3 report map |
| [waves/wave3/runtime-player-wave3-domain-a-default-pose-evaluation-adapter-report.md](waves/wave3/runtime-player-wave3-domain-a-default-pose-evaluation-adapter-report.md) | Pass | Runtime Player Wave3 Domain A evaluated default pose adapter |
| [waves/wave3/runtime-player-wave3-domain-b-stage-evaluated-render-and-view-transform-report.md](waves/wave3/runtime-player-wave3-domain-b-stage-evaluated-render-and-view-transform-report.md) | Pass | Runtime Player Wave3 Domain B evaluated Stage render and view transform |
| [waves/wave3/runtime-player-wave3-final-integration-report.md](waves/wave3/runtime-player-wave3-final-integration-report.md) | Pass | Runtime Player Wave3 final integration report |
| [waves/wave4/_map.md](waves/wave4/_map.md) | Pass | Runtime Player Wave4 report map |
| [waves/wave4/runtime-player-wave4-domain-a-input-contract-parser-normalizer-report.md](waves/wave4/runtime-player-wave4-domain-a-input-contract-parser-normalizer-report.md) | Pass | Runtime Player Wave4 Domain A input contract, parser, and normalizer |
| [waves/wave4/runtime-player-wave4-domain-b-udp-receiver-control-diagnostics-report.md](waves/wave4/runtime-player-wave4-domain-b-udp-receiver-control-diagnostics-report.md) | Pass | Runtime Player Wave4 Domain B UDP receiver and Control diagnostics |
| [waves/wave4/runtime-player-wave4-final-integration-report.md](waves/wave4/runtime-player-wave4-final-integration-report.md) | Pass | Runtime Player Wave4 final integration report |
| [waves/wave5/_map.md](waves/wave5/_map.md) | Pass | Runtime Player Wave5 report map |
| [waves/wave5/runtime-player-wave5-domain-a-control-input-profile-calibration-report.md](waves/wave5/runtime-player-wave5-domain-a-control-input-profile-calibration-report.md) | Pass | Runtime Player Wave5 Domain A Control shell, Input Profile, Look Forward, Guided Calibration v0 |
| [waves/wave5/runtime-player-wave5-domain-b-auto-mapping-stage-live-report.md](waves/wave5/runtime-player-wave5-domain-b-auto-mapping-stage-live-report.md) | Pass | Runtime Player Wave5 Domain B Auto Mapping, live parameter frames, Stage live runtime-core evaluation |
| [waves/wave5/runtime-player-wave5-final-integration-report.md](waves/wave5/runtime-player-wave5-final-integration-report.md) | Pass | Runtime Player Wave5 final integration report |
| [waves/wave6/_map.md](waves/wave6/_map.md) | Pass | Runtime Player Wave6 report map |
| [waves/wave6/runtime-player-wave6-domain-a-input-profile-position-calibration-report.md](waves/wave6/runtime-player-wave6-domain-a-input-profile-position-calibration-report.md) | Pass | Runtime Player Wave6 Domain A Input Profile head position calibration and missing-only recalibration |
| [waves/wave6/runtime-player-wave6-domain-b-body-auto-mapping-live-follow-report.md](waves/wave6/runtime-player-wave6-domain-b-body-auto-mapping-live-follow-report.md) | Pass | Runtime Player Wave6 Domain B Body X/Z auto mapping, controls, and sanitized live body follow |
| [waves/wave6/runtime-player-wave6-final-integration-report.md](waves/wave6/runtime-player-wave6-final-integration-report.md) | Pass | Runtime Player Wave6 final integration report and docs/maps alignment |
| [waves/wave7/_map.md](waves/wave7/_map.md) | Pass | Runtime Player Wave7 report map |
| [waves/wave7/runtime-player-wave7-domain-a-model-mapping-profile-auto-save-report.md](waves/wave7/runtime-player-wave7-domain-a-model-mapping-profile-auto-save-report.md) | Pass | Runtime Player Wave7 Domain A Model Mapping Profile auto-save / restore |
| [waves/wave7/runtime-player-wave7-domain-b-stage-window-state-auto-save-report.md](waves/wave7/runtime-player-wave7-domain-b-stage-window-state-auto-save-report.md) | Pass | Runtime Player Wave7 Domain B Stage page + Window/View State auto-save |
| [waves/wave7/runtime-player-wave7-final-integration-report.md](waves/wave7/runtime-player-wave7-final-integration-report.md) | Pass | Runtime Player Wave7 final integration report and docs/maps alignment |
| [waves/wave8/_map.md](waves/wave8/_map.md) | Pass | Runtime Player Wave8 report map |
| [waves/wave8/runtime-player-wave8-domain-a-control-recovery-tray-explicit-quit-report.md](waves/wave8/runtime-player-wave8-domain-a-control-recovery-tray-explicit-quit-report.md) | Pass | Runtime Player Wave8 Domain A Control recovery / tray-menu / explicit quit |
| [waves/wave8/runtime-player-wave8-domain-b-runtime-export-auto-restore-report.md](waves/wave8/runtime-player-wave8-domain-b-runtime-export-auto-restore-report.md) | Pass | Runtime Player Wave8 Domain B Runtime Export startup-state / auto restore |
| [waves/wave8/runtime-player-wave8-domain-c-stage-capture-controls-report.md](waves/wave8/runtime-player-wave8-domain-c-stage-capture-controls-report.md) | Pass | Runtime Player Wave8 Domain C Stage capture controls |
| [waves/wave8/runtime-player-wave8-final-integration-report.md](waves/wave8/runtime-player-wave8-final-integration-report.md) | Pass | Runtime Player Wave8 final integration report and docs/maps alignment |
| [waves/wave9/_map.md](waves/wave9/_map.md) | Pass | Runtime Player Wave9 report map |
| [waves/wave9/runtime-player-wave9-domain-a-browser-source-server-transport-report.md](waves/wave9/runtime-player-wave9-domain-a-browser-source-server-transport-report.md) | Pass | Runtime Player Wave9 Domain A Browser Source server / transport |
| [waves/wave9/runtime-player-wave9-domain-b-browser-source-stage-client-report.md](waves/wave9/runtime-player-wave9-domain-b-browser-source-stage-client-report.md) | Pass after fix loop 1 | Runtime Player Wave9 Domain B Browser Source Stage client / render pipeline |
| [waves/wave9/runtime-player-wave9-domain-c-browser-source-control-ux-report.md](waves/wave9/runtime-player-wave9-domain-c-browser-source-control-ux-report.md) | Pass | Runtime Player Wave9 Domain C Browser Source Control UX |
| [waves/wave9/runtime-player-wave9-final-integration-report.md](waves/wave9/runtime-player-wave9-final-integration-report.md) | Pass | Runtime Player Wave9 final integration report, docs/maps alignment, verification, and manual OBS checklist |
| [waves/wave10/_map.md](waves/wave10/_map.md) | Pass | Runtime Player Wave10 report map |
| [waves/wave10/runtime-player-wave10-domain-a-broadcast-performance-foundation-report.md](waves/wave10/runtime-player-wave10-domain-a-broadcast-performance-foundation-report.md) | Pass | Runtime Player Wave10 Domain A Broadcast Performance Foundation |
| [waves/wave10/runtime-player-wave10-final-integration-report.md](waves/wave10/runtime-player-wave10-final-integration-report.md) | Pass after closeout loop 3 | Runtime Player Wave10 final integration report, docs/maps alignment, preserved Domain A evidence, review-completion map closeout, manual OBS checklist, and residual risks |
| [waves/wave11/_map.md](waves/wave11/_map.md) | Pass | Runtime Player Wave11 report map |
| [waves/wave11/runtime-player-wave11-final-integration-report.md](waves/wave11/runtime-player-wave11-final-integration-report.md) | Pass | Runtime Player Wave11 final integration report and docs/maps alignment |
| [waves/wave12/_map.md](waves/wave12/_map.md) | Domain parent verdict passed | Runtime Player Wave12 report map |
| [waves/wave12/wave12-final-integration-report.md](waves/wave12/wave12-final-integration-report.md) | Domain parent verdict passed | Runtime Player Wave12 final integration report |
| [waves/wave13/_map.md](waves/wave13/_map.md) | Pass | Runtime Player Wave13 report map |
| [waves/wave13/domain-b-completion-report.md](waves/wave13/domain-b-completion-report.md) | Pass | Runtime Player Wave13 Performance Diagnostics Capture / Report UX completion report |
| [waves/wave13/wave13-final-integration-report.md](waves/wave13/wave13-final-integration-report.md) | Pass | Runtime Player Wave13 final integration report, docs/maps alignment, clean review, and residual manual checks |
| [waves/wave14/_map.md](waves/wave14/_map.md) | Pass | Runtime Player Wave14 report map |
| [waves/wave14/domain-a-runtime-evaluation-cache-report.md](waves/wave14/domain-a-runtime-evaluation-cache-report.md) | Pass | Runtime Player Wave14 Domain A runtime evaluation cache implementation report |
| [waves/wave14/domain-b-diagnostics-semantics-implementation-report.md](waves/wave14/domain-b-diagnostics-semantics-implementation-report.md) | Needs review, superseded by domain final | Runtime Player Wave14 Domain B diagnostics terminology implementation report |
| [waves/wave14/domain-b-diagnostics-semantics-final-report.md](waves/wave14/domain-b-diagnostics-semantics-final-report.md) | Pass | Runtime Player Wave14 Domain B diagnostics semantics final report |
| [waves/wave14/wave14-final-integration-report.md](waves/wave14/wave14-final-integration-report.md) | Pass | Runtime Player Wave14 Domain C final integration docs/maps alignment report |
| [waves/wave15/_map.md](waves/wave15/_map.md) | Pass | Runtime Player Wave15 report map |
| [waves/wave15/domain-a-snapshot-validation-hot-path-report.md](waves/wave15/domain-a-snapshot-validation-hot-path-report.md) | Pass | Runtime Player Wave15 Domain A snapshot validation hot-path report |
| [waves/wave15/domain-b-deep-profiling-gating-report.md](waves/wave15/domain-b-deep-profiling-gating-report.md) | Pass | Runtime Player Wave15 Domain B deep runtime-core profiling gating report |
| [waves/wave15/wave15-final-integration-report.md](waves/wave15/wave15-final-integration-report.md) | Pass | Runtime Player Wave15 Domain C docs/maps alignment, final clean review evidence, and integration report |
| [waves/wave16/_map.md](waves/wave16/_map.md) | Pass; real Runtime Export/iFacial/OBS confidence gate pending | Runtime Player Wave16 report map |
| [waves/wave16/domain-a-runtime-core-compiled-api-shell-report.md](waves/wave16/domain-a-runtime-core-compiled-api-shell-report.md) | Pass | Runtime Player Wave16 Domain A runtime-core compiled evaluator API shell report |
| [waves/wave16/domain-b-compiled-snapshot-static-templates-report.md](waves/wave16/domain-b-compiled-snapshot-static-templates-report.md) | Pass | Runtime Player Wave16 Domain B compiled snapshot/static templates report |
| [waves/wave16/domain-c-compiled-rig-deformer-topology-report.md](waves/wave16/domain-c-compiled-rig-deformer-topology-report.md) | Pass | Runtime Player Wave16 Domain C compiled rig/deformer topology report |
| [waves/wave16/domain-d-runtime-player-compiled-evaluator-connection-report.md](waves/wave16/domain-d-runtime-player-compiled-evaluator-connection-report.md) | Pass | Runtime Player Wave16 Domain D Runtime Player compiled evaluator connection report |
| [waves/wave16/wave16-final-integration-report.md](waves/wave16/wave16-final-integration-report.md) | Pass | Runtime Player Wave16 Domain E final integration docs/maps alignment and performance interpretation report |
| [waves/wave17/_map.md](waves/wave17/_map.md) | Pass | Runtime Player Wave17 report map |
| [waves/wave17/domain-a-runtime-core-render-frame-api-report.md](waves/wave17/domain-a-runtime-core-render-frame-api-report.md) | Pass | Runtime Player Wave17 Domain A runtime-core render frame API shell report |
| [waves/wave17/domain-b-runtime-core-fast-output-internals-report.md](waves/wave17/domain-b-runtime-core-fast-output-internals-report.md) | Pass | Runtime Player Wave17 Domain B runtime-core fast output internals / public snapshot bypass report |
| [waves/wave17/domain-c-runtime-player-fast-render-path-report.md](waves/wave17/domain-c-runtime-player-fast-render-path-report.md) | Pass | Runtime Player Wave17 Domain C Runtime Player fast render-frame path connection report |
| [waves/wave17/domain-d-fast-path-diagnostics-report.md](waves/wave17/domain-d-fast-path-diagnostics-report.md) | Pass | Runtime Player Wave17 Domain D fast-path diagnostics/report semantics report |
| [waves/wave17/wave17-final-integration-report.md](waves/wave17/wave17-final-integration-report.md) | Pass | Runtime Player Wave17 Domain E final integration docs/maps alignment, final review evidence, manual OBS diagnostics instructions, and residual risks |
| [waves/wave18/_map.md](waves/wave18/_map.md) | Pass | Runtime Player Wave18 report map |
| [waves/wave18/domain-a-product-diagnostics-simplification-report.md](waves/wave18/domain-a-product-diagnostics-simplification-report.md) | Pass | Runtime Player Wave18 Domain A product diagnostics simplification report |
| [waves/wave18/domain-b-product-profiling-transport-removal-report.md](waves/wave18/domain-b-product-profiling-transport-removal-report.md) | Pass | Runtime Player Wave18 Domain B product profiling transport removal / cheap proof counters report |
| [waves/wave18/wave18-final-integration-report.md](waves/wave18/wave18-final-integration-report.md) | Pass | Runtime Player Wave18 Domain C final integration docs/maps alignment, final review evidence, manual OBS diagnostics instructions, and residual risks |
| [waves/wave19/_map.md](waves/wave19/_map.md) | Pass; OBS/Chrome comparison confirmed environment limit | Runtime Player Wave19 report map |
| [waves/wave19/domain-a-browser-source-raf-cadence-metrics-report.md](waves/wave19/domain-a-browser-source-raf-cadence-metrics-report.md) | Pass | Runtime Player Wave19 Domain A Browser Source rAF cadence metrics implementation report |
| [waves/wave19/wave19-final-integration-report.md](waves/wave19/wave19-final-integration-report.md) | Pass | Runtime Player Wave19 final integration docs/maps alignment, final review evidence, residual risks, and manual OBS cadence instructions |
| [waves/wave20/_map.md](waves/wave20/_map.md) | Pass | Runtime Player Wave20 report map |
| [waves/wave20/runtime-player-wave20-domain-a-control-quit-stage-reopen-lifecycle-report.md](waves/wave20/runtime-player-wave20-domain-a-control-quit-stage-reopen-lifecycle-report.md) | Pass | Runtime Player Wave20 Domain A Control Window quit / Stage reopen lifecycle report |
| [waves/wave20/runtime-player-wave20-final-report.md](waves/wave20/runtime-player-wave20-final-report.md) | Pass | Runtime Player Wave20 final integration report, implementation-scope docs/maps alignment, final review evidence, manual checks, and out-of-scope docs notes |
| [waves/wave22/wave22-domain-a-mouth-open-vowel-coupling-report.md](waves/wave22/wave22-domain-a-mouth-open-vowel-coupling-report.md) | Pass | Runtime Player Wave22 Domain A mouth-open vowel coupling report（3レーン合格・1ループ収束） |
| [waves/wave22/_map.md](waves/wave22/_map.md) | Pass; real-device vowel gate pending | Runtime Player Wave22 report index; final integration, focused verification, and human/product gate |
| [waves/wave23/wave23-domain-a-vowel-shape-blend-report.md](waves/wave23/wave23-domain-a-vowel-shape-blend-report.md) | Pass | Runtime Player Wave23 Domain A vowel shape-blend report（cp17 解除・母音正規化凸ブレンド化・mouth_open=s 一般化。3レーン合格・1ループ収束） |
| [waves/wave23/_map.md](waves/wave23/_map.md) | Pass; real-speech vowel gate pending | Runtime Player Wave23 report index; final integration, focused verification, pre-existing full-suite caveat, and human/product gate |
| [reviews/wave1/runtime-player-wave1-domain-a-spec-compliance-review.md](reviews/wave1/runtime-player-wave1-domain-a-spec-compliance-review.md) | Pass | Domain A spec compliance review |
| [reviews/wave1/runtime-player-wave1-domain-a-design-development-review.md](reviews/wave1/runtime-player-wave1-domain-a-design-development-review.md) | Pass | Domain A design / development compliance review |
| [reviews/wave1/runtime-player-wave1-domain-a-test-adequacy-review.md](reviews/wave1/runtime-player-wave1-domain-a-test-adequacy-review.md) | Pass | Domain A test adequacy review |
| [reviews/wave1/runtime-player-wave1-final-clean-integration-review.md](reviews/wave1/runtime-player-wave1-final-clean-integration-review.md) | Pass | Runtime Player Wave1 final clean integration review |
| [reviews/wave2/runtime-player-wave2-domain-a-spec-compliance-review.md](reviews/wave2/runtime-player-wave2-domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave2 Domain A spec compliance review |
| [reviews/wave2/runtime-player-wave2-domain-a-design-development-review.md](reviews/wave2/runtime-player-wave2-domain-a-design-development-review.md) | Pass | Runtime Player Wave2 Domain A design / development compliance review |
| [reviews/wave2/runtime-player-wave2-domain-a-test-adequacy-review.md](reviews/wave2/runtime-player-wave2-domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave2 Domain A test adequacy review |
| [reviews/wave2/runtime-player-wave2-domain-a-post-install-typecheck-follow-up-review.md](reviews/wave2/runtime-player-wave2-domain-a-post-install-typecheck-follow-up-review.md) | Pass | Runtime Player Wave2 Domain A post-install typecheck follow-up review |
| [reviews/wave2/runtime-player-wave2-domain-b-spec-compliance-review.md](reviews/wave2/runtime-player-wave2-domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave2 Domain B spec compliance review |
| [reviews/wave2/runtime-player-wave2-domain-b-design-development-review.md](reviews/wave2/runtime-player-wave2-domain-b-design-development-review.md) | Pass | Runtime Player Wave2 Domain B design / development compliance review |
| [reviews/wave2/runtime-player-wave2-domain-b-test-adequacy-review.md](reviews/wave2/runtime-player-wave2-domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave2 Domain B test adequacy review |
| [reviews/wave2/runtime-player-wave2-final-clean-integration-review.md](reviews/wave2/runtime-player-wave2-final-clean-integration-review.md) | Pass | Runtime Player Wave2 final clean integration review |
| [reviews/wave3/_map.md](reviews/wave3/_map.md) | Pass | Runtime Player Wave3 review map |
| [reviews/wave3/runtime-player-wave3-domain-a-spec-compliance-review.md](reviews/wave3/runtime-player-wave3-domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave3 Domain A spec compliance review |
| [reviews/wave3/runtime-player-wave3-domain-a-design-development-review.md](reviews/wave3/runtime-player-wave3-domain-a-design-development-review.md) | Pass | Runtime Player Wave3 Domain A design / development compliance review |
| [reviews/wave3/runtime-player-wave3-domain-a-test-adequacy-review.md](reviews/wave3/runtime-player-wave3-domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave3 Domain A test adequacy review |
| [reviews/wave3/runtime-player-wave3-domain-b-spec-compliance-review.md](reviews/wave3/runtime-player-wave3-domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave3 Domain B spec compliance review |
| [reviews/wave3/runtime-player-wave3-domain-b-design-development-review.md](reviews/wave3/runtime-player-wave3-domain-b-design-development-review.md) | Pass | Runtime Player Wave3 Domain B design / development compliance review |
| [reviews/wave3/runtime-player-wave3-domain-b-test-adequacy-review.md](reviews/wave3/runtime-player-wave3-domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave3 Domain B test adequacy review |
| [reviews/wave3/runtime-player-wave3-final-clean-integration-review.md](reviews/wave3/runtime-player-wave3-final-clean-integration-review.md) | Pass | Runtime Player Wave3 final clean integration review |
| [reviews/wave4/_map.md](reviews/wave4/_map.md) | Pass | Runtime Player Wave4 review map |
| [reviews/wave4/runtime-player-wave4-domain-a-spec-compliance-review.md](reviews/wave4/runtime-player-wave4-domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave4 Domain A spec compliance review |
| [reviews/wave4/runtime-player-wave4-domain-a-design-development-review.md](reviews/wave4/runtime-player-wave4-domain-a-design-development-review.md) | Pass | Runtime Player Wave4 Domain A design / development compliance review |
| [reviews/wave4/runtime-player-wave4-domain-a-test-adequacy-review.md](reviews/wave4/runtime-player-wave4-domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave4 Domain A test adequacy review |
| [reviews/wave4/runtime-player-wave4-domain-b-spec-compliance-review.md](reviews/wave4/runtime-player-wave4-domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave4 Domain B spec compliance review |
| [reviews/wave4/runtime-player-wave4-domain-b-design-development-review.md](reviews/wave4/runtime-player-wave4-domain-b-design-development-review.md) | Pass | Runtime Player Wave4 Domain B design / development compliance review |
| [reviews/wave4/runtime-player-wave4-domain-b-test-adequacy-review.md](reviews/wave4/runtime-player-wave4-domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave4 Domain B test adequacy review |
| [reviews/wave4/runtime-player-wave4-final-clean-integration-review.md](reviews/wave4/runtime-player-wave4-final-clean-integration-review.md) | Pass | Runtime Player Wave4 final clean integration review |
| [reviews/wave5/_map.md](reviews/wave5/_map.md) | Pass | Runtime Player Wave5 review map |
| [reviews/wave5/runtime-player-wave5-domain-a-spec-compliance-review.md](reviews/wave5/runtime-player-wave5-domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave5 Domain A spec compliance review |
| [reviews/wave5/runtime-player-wave5-domain-a-design-development-review.md](reviews/wave5/runtime-player-wave5-domain-a-design-development-review.md) | Pass | Runtime Player Wave5 Domain A design / development compliance review |
| [reviews/wave5/runtime-player-wave5-domain-a-test-adequacy-review.md](reviews/wave5/runtime-player-wave5-domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave5 Domain A test adequacy review |
| [reviews/wave5/runtime-player-wave5-domain-b-spec-compliance-review.md](reviews/wave5/runtime-player-wave5-domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave5 Domain B spec compliance review |
| [reviews/wave5/runtime-player-wave5-domain-b-design-development-review.md](reviews/wave5/runtime-player-wave5-domain-b-design-development-review.md) | Pass | Runtime Player Wave5 Domain B design / development compliance review |
| [reviews/wave5/runtime-player-wave5-domain-b-test-adequacy-review.md](reviews/wave5/runtime-player-wave5-domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave5 Domain B test adequacy review |
| [reviews/wave5/runtime-player-wave5-final-clean-integration-review.md](reviews/wave5/runtime-player-wave5-final-clean-integration-review.md) | Pass | Runtime Player Wave5 final clean integration review |
| [reviews/wave6/_map.md](reviews/wave6/_map.md) | Pass | Runtime Player Wave6 review map |
| [reviews/wave6/runtime-player-wave6-domain-a-spec-compliance-review.md](reviews/wave6/runtime-player-wave6-domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave6 Domain A spec compliance review |
| [reviews/wave6/runtime-player-wave6-domain-a-design-development-review.md](reviews/wave6/runtime-player-wave6-domain-a-design-development-review.md) | Pass | Runtime Player Wave6 Domain A design / development compliance review |
| [reviews/wave6/runtime-player-wave6-domain-a-test-adequacy-review.md](reviews/wave6/runtime-player-wave6-domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave6 Domain A test adequacy re-review |
| [reviews/wave6/runtime-player-wave6-domain-b-spec-compliance-review.md](reviews/wave6/runtime-player-wave6-domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave6 Domain B spec compliance review |
| [reviews/wave6/runtime-player-wave6-domain-b-design-development-review.md](reviews/wave6/runtime-player-wave6-domain-b-design-development-review.md) | Pass | Runtime Player Wave6 Domain B design / development compliance review |
| [reviews/wave6/runtime-player-wave6-domain-b-test-adequacy-review.md](reviews/wave6/runtime-player-wave6-domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave6 Domain B test adequacy review |
| [reviews/wave6/runtime-player-wave6-final-clean-integration-review.md](reviews/wave6/runtime-player-wave6-final-clean-integration-review.md) | Pass | Runtime Player Wave6 final clean integration review |
| [reviews/wave7/_map.md](reviews/wave7/_map.md) | Pass | Runtime Player Wave7 review map |
| [reviews/wave7/runtime-player-wave7-domain-a-spec-compliance-review.md](reviews/wave7/runtime-player-wave7-domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave7 Domain A spec compliance review |
| [reviews/wave7/runtime-player-wave7-domain-a-design-development-review.md](reviews/wave7/runtime-player-wave7-domain-a-design-development-review.md) | Pass | Runtime Player Wave7 Domain A design / development compliance review |
| [reviews/wave7/runtime-player-wave7-domain-a-test-adequacy-review.md](reviews/wave7/runtime-player-wave7-domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave7 Domain A test adequacy review |
| [reviews/wave7/runtime-player-wave7-domain-b-spec-compliance-review.md](reviews/wave7/runtime-player-wave7-domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave7 Domain B spec compliance review |
| [reviews/wave7/runtime-player-wave7-domain-b-design-development-review.md](reviews/wave7/runtime-player-wave7-domain-b-design-development-review.md) | Pass | Runtime Player Wave7 Domain B design / development compliance review |
| [reviews/wave7/runtime-player-wave7-domain-b-test-adequacy-review.md](reviews/wave7/runtime-player-wave7-domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave7 Domain B test adequacy review |
| [reviews/wave8/_map.md](reviews/wave8/_map.md) | Pass | Runtime Player Wave8 review map |
| [reviews/wave8/runtime-player-wave8-domain-a-spec-compliance-review.md](reviews/wave8/runtime-player-wave8-domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave8 Domain A spec compliance review |
| [reviews/wave8/runtime-player-wave8-domain-a-design-development-review.md](reviews/wave8/runtime-player-wave8-domain-a-design-development-review.md) | Pass | Runtime Player Wave8 Domain A design/development review |
| [reviews/wave8/runtime-player-wave8-domain-a-test-adequacy-review.md](reviews/wave8/runtime-player-wave8-domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave8 Domain A test adequacy review |
| [reviews/wave8/runtime-player-wave8-domain-b-spec-compliance-review.md](reviews/wave8/runtime-player-wave8-domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave8 Domain B spec compliance review |
| [reviews/wave8/runtime-player-wave8-domain-b-design-development-review.md](reviews/wave8/runtime-player-wave8-domain-b-design-development-review.md) | Pass | Runtime Player Wave8 Domain B design/development review |
| [reviews/wave8/runtime-player-wave8-domain-b-test-adequacy-review.md](reviews/wave8/runtime-player-wave8-domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave8 Domain B test adequacy follow-up review |
| [reviews/wave8/runtime-player-wave8-domain-c-spec-compliance-review.md](reviews/wave8/runtime-player-wave8-domain-c-spec-compliance-review.md) | Pass | Runtime Player Wave8 Domain C spec compliance review |
| [reviews/wave8/runtime-player-wave8-domain-c-design-development-review.md](reviews/wave8/runtime-player-wave8-domain-c-design-development-review.md) | Pass | Runtime Player Wave8 Domain C design/development review |
| [reviews/wave8/runtime-player-wave8-domain-c-test-adequacy-review.md](reviews/wave8/runtime-player-wave8-domain-c-test-adequacy-review.md) | Pass | Runtime Player Wave8 Domain C test adequacy review |
| [reviews/wave9/_map.md](reviews/wave9/_map.md) | Pass | Runtime Player Wave9 review map |
| [reviews/wave9/runtime-player-wave9-domain-a-browser-source-server-transport-review.md](reviews/wave9/runtime-player-wave9-domain-a-browser-source-server-transport-review.md) | Pass after fix loop 1 | Runtime Player Wave9 Domain A Browser Source server / transport review |
| [reviews/wave9/runtime-player-wave9-domain-b-browser-source-stage-client-review.md](reviews/wave9/runtime-player-wave9-domain-b-browser-source-stage-client-review.md) | Pass after fix loop 1 | Runtime Player Wave9 Domain B Browser Source Stage client / render pipeline review |
| [reviews/wave9/runtime-player-wave9-domain-c-browser-source-control-ux-review.md](reviews/wave9/runtime-player-wave9-domain-c-browser-source-control-ux-review.md) | Pass | Runtime Player Wave9 Domain C Browser Source Control UX review |
| [reviews/wave9/runtime-player-wave9-final-clean-integration-review.md](reviews/wave9/runtime-player-wave9-final-clean-integration-review.md) | Pass | Runtime Player Wave9 final clean integration review |
| [reviews/wave10/_map.md](reviews/wave10/_map.md) | Pass | Runtime Player Wave10 review map |
| [reviews/wave10/runtime-player-wave10-domain-a-broadcast-performance-foundation-review.md](reviews/wave10/runtime-player-wave10-domain-a-broadcast-performance-foundation-review.md) | Pass | Runtime Player Wave10 Domain A Broadcast Performance Foundation review |
| [reviews/wave10/runtime-player-wave10-final-integration-review.md](reviews/wave10/runtime-player-wave10-final-integration-review.md) | Pass after docs-map fix loop 2 | Runtime Player Wave10 final integration review |
| [reviews/wave13/_map.md](reviews/wave13/_map.md) | Pass | Runtime Player Wave13 review map |
| [reviews/wave13/wave13-final-clean-integration-review.md](reviews/wave13/wave13-final-clean-integration-review.md) | Pass after docs-map fix loop | Runtime Player Wave13 final clean integration review |
| [reviews/wave14/_map.md](reviews/wave14/_map.md) | Pass | Runtime Player Wave14 review map |
| [reviews/wave14/domain-a-runtime-evaluation-cache-clean-review.md](reviews/wave14/domain-a-runtime-evaluation-cache-clean-review.md) | Pass | Runtime Player Wave14 Domain A runtime evaluation cache clean review |
| [reviews/wave14/domain-b-diagnostics-semantics-clean-review.md](reviews/wave14/domain-b-diagnostics-semantics-clean-review.md) | Pass | Runtime Player Wave14 Domain B diagnostics semantics clean review |
| [reviews/wave14/wave14-final-clean-integration-review.md](reviews/wave14/wave14-final-clean-integration-review.md) | Pass | Runtime Player Wave14 final clean integration review |
| [reviews/wave15/_map.md](reviews/wave15/_map.md) | Pass | Runtime Player Wave15 review map |
| [reviews/wave15/domain-a-snapshot-validation-hot-path-clean-review.md](reviews/wave15/domain-a-snapshot-validation-hot-path-clean-review.md) | Pass | Runtime Player Wave15 Domain A snapshot validation hot-path clean review |
| [reviews/wave15/domain-b-deep-profiling-gating-clean-review.md](reviews/wave15/domain-b-deep-profiling-gating-clean-review.md) | Pass | Runtime Player Wave15 Domain B deep profiling gating clean re-review |
| [reviews/wave15/wave15-final-clean-integration-review.md](reviews/wave15/wave15-final-clean-integration-review.md) | Pass | Runtime Player Wave15 final clean integration review |
| [reviews/wave16/_map.md](reviews/wave16/_map.md) | Pass; real Runtime Export/iFacial/OBS confidence gate pending | Runtime Player Wave16 review map |
| [reviews/wave16/domain-a-runtime-core-compiled-api-shell-clean-review.md](reviews/wave16/domain-a-runtime-core-compiled-api-shell-clean-review.md) | Pass | Runtime Player Wave16 Domain A runtime-core compiled evaluator API shell clean review |
| [reviews/wave16/domain-b-compiled-snapshot-static-templates-clean-review.md](reviews/wave16/domain-b-compiled-snapshot-static-templates-clean-review.md) | Pass | Runtime Player Wave16 Domain B compiled snapshot/static templates clean review |
| [reviews/wave16/domain-c-compiled-rig-deformer-topology-clean-review.md](reviews/wave16/domain-c-compiled-rig-deformer-topology-clean-review.md) | Pass | Runtime Player Wave16 Domain C compiled rig/deformer topology clean review |
| [reviews/wave16/domain-d-runtime-player-compiled-evaluator-connection-clean-review.md](reviews/wave16/domain-d-runtime-player-compiled-evaluator-connection-clean-review.md) | Pass | Runtime Player Wave16 Domain D Runtime Player compiled evaluator connection clean review |
| [reviews/wave17/_map.md](reviews/wave17/_map.md) | Pass | Runtime Player Wave17 review map |
| [reviews/wave17/wave17-final-spec-completion-review.md](reviews/wave17/wave17-final-spec-completion-review.md) | Pass | Runtime Player Wave17 final spec completion review |
| [reviews/wave17/wave17-final-design-development-review.md](reviews/wave17/wave17-final-design-development-review.md) | Pass | Runtime Player Wave17 final design/development review |
| [reviews/wave17/wave17-final-test-docs-review.md](reviews/wave17/wave17-final-test-docs-review.md) | Pass | Runtime Player Wave17 final test/docs review |
| [reviews/wave18/_map.md](reviews/wave18/_map.md) | Pass | Runtime Player Wave18 review map |
| [reviews/wave18/domain-a-spec-compliance-review.md](reviews/wave18/domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave18 Domain A spec compliance review |
| [reviews/wave18/domain-a-design-development-compliance-review.md](reviews/wave18/domain-a-design-development-compliance-review.md) | Pass | Runtime Player Wave18 Domain A design/development compliance review |
| [reviews/wave18/domain-a-test-adequacy-review.md](reviews/wave18/domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave18 Domain A test adequacy review |
| [reviews/wave18/domain-b-spec-compliance-review.md](reviews/wave18/domain-b-spec-compliance-review.md) | Pass | Runtime Player Wave18 Domain B spec compliance review |
| [reviews/wave18/domain-b-design-development-compliance-review.md](reviews/wave18/domain-b-design-development-compliance-review.md) | Pass | Runtime Player Wave18 Domain B design/development compliance review |
| [reviews/wave18/domain-b-test-adequacy-review.md](reviews/wave18/domain-b-test-adequacy-review.md) | Pass | Runtime Player Wave18 Domain B test adequacy review |
| [reviews/wave19/_map.md](reviews/wave19/_map.md) | Pass; OBS/Chrome comparison confirmed environment limit | Runtime Player Wave19 review map |
| [reviews/wave19/domain-a-spec-compliance-review.md](reviews/wave19/domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave19 Domain A spec compliance review |
| [reviews/wave19/domain-a-design-development-compliance-review.md](reviews/wave19/domain-a-design-development-compliance-review.md) | Pass | Runtime Player Wave19 Domain A design/development compliance review |
| [reviews/wave19/domain-a-test-adequacy-review.md](reviews/wave19/domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave19 Domain A test adequacy review |
| [reviews/wave19/wave19-final-spec-completion-review.md](reviews/wave19/wave19-final-spec-completion-review.md) | Pass | Runtime Player Wave19 final spec/completion review |
| [reviews/wave19/wave19-final-design-development-review.md](reviews/wave19/wave19-final-design-development-review.md) | Pass | Runtime Player Wave19 final design/development review |
| [reviews/wave19/wave19-final-test-docs-review.md](reviews/wave19/wave19-final-test-docs-review.md) | Pass | Runtime Player Wave19 final test/docs review |
| [reviews/wave20/_map.md](reviews/wave20/_map.md) | Pass | Runtime Player Wave20 review map |
| [reviews/wave20/domain-a-spec-compliance-review.md](reviews/wave20/domain-a-spec-compliance-review.md) | Pass | Runtime Player Wave20 Domain A spec compliance review |
| [reviews/wave20/domain-a-design-development-compliance-review.md](reviews/wave20/domain-a-design-development-compliance-review.md) | Needs changes, fixed | Runtime Player Wave20 Domain A design/development review for stale Stage ready/model-visible state |
| [reviews/wave20/domain-a-test-adequacy-review.md](reviews/wave20/domain-a-test-adequacy-review.md) | Pass | Runtime Player Wave20 Domain A test adequacy review |
| [reviews/wave20/domain-a-design-development-compliance-post-fix-rereview.md](reviews/wave20/domain-a-design-development-compliance-post-fix-rereview.md) | Pass | Runtime Player Wave20 Domain A post-fix design/development re-review |
| [reviews/wave20/domain-a-test-adequacy-post-fix-rereview.md](reviews/wave20/domain-a-test-adequacy-post-fix-rereview.md) | Pass | Runtime Player Wave20 Domain A post-fix test adequacy re-review |
| [reviews/wave20/wave20-final-spec-completion-review.md](reviews/wave20/wave20-final-spec-completion-review.md) | Needs changes, docs-only; implementation-scope fixed | Runtime Player Wave20 final spec/completion review |
| [reviews/wave20/domain-b-final-integration-test-regression-review.md](reviews/wave20/domain-b-final-integration-test-regression-review.md) | Needs changes, docs-only; implementation-scope fixed | Runtime Player Wave20 final test/regression review |
| [reviews/wave20/wave20-final-spec-completion-post-docs-closeout-rereview.md](reviews/wave20/wave20-final-spec-completion-post-docs-closeout-rereview.md) | Pass | Runtime Player Wave20 final spec/completion post-docs closeout re-review |
| [reviews/wave20/domain-b-final-integration-test-regression-post-docs-closeout-rereview.md](reviews/wave20/domain-b-final-integration-test-regression-post-docs-closeout-rereview.md) | Pass | Runtime Player Wave20 final test/regression post-docs closeout re-review |
| [reviews/wave18/wave18-final-spec-completion-review.md](reviews/wave18/wave18-final-spec-completion-review.md) | Pass | Runtime Player Wave18 final spec/completion review |
| [reviews/wave18/wave18-final-design-development-review.md](reviews/wave18/wave18-final-design-development-review.md) | Pass | Runtime Player Wave18 final design/development review |
| [reviews/wave18/wave18-final-test-docs-review.md](reviews/wave18/wave18-final-test-docs-review.md) | Pass after docs-fix re-review | Runtime Player Wave18 final test/docs review |
| [reviews/wave22/wave22-domain-a-mouth-open-vowel-coupling-review.md](reviews/wave22/wave22-domain-a-mouth-open-vowel-coupling-review.md) | Pass | Runtime Player Wave22 Domain A mouth-open vowel coupling review（spec / design-development / test adequacy 3レーン合格） |
| [reviews/wave22/_map.md](reviews/wave22/_map.md) | Pass; real-device vowel gate pending | Runtime Player Wave22 review index; three-lane and clean-review pass |
| [reviews/wave23/wave23-domain-a-vowel-shape-blend-review.md](reviews/wave23/wave23-domain-a-vowel-shape-blend-review.md) | Pass | Runtime Player Wave23 Domain A vowel shape-blend review（spec / design-development / test adequacy 3レーン合格） |
| [reviews/wave23/_map.md](reviews/wave23/_map.md) | Pass; real-speech vowel gate pending | Runtime Player Wave23 review index; three-lane and clean-review pass with pre-existing 2-failure caveat |

## 4. Current Implementation State

- `apps/runtime-player` now has the initial Electron/electron-vite shell, Control Window placeholder, Stage Window placeholder, preload bridge, and focused tests from Runtime Player Wave1 Domain A.
- Domain A reviews passed with no findings.
- Runtime Player Wave1 final integration / clean review passed with no findings.
- Wave1 is closed as a placeholder-only Electron app shell wave. User manually confirmed that Control Window and Stage Window appear as separate windows.
- Runtime Player Wave2 Domain A is complete: Runtime Export directory selection, validation, main-process file loading, typed preload API, Control loaded/error UI, and Stage payload delivery are implemented.
- Runtime Player Wave2 Domain A post-install follow-up fixed the surfaced loader TypeScript issue, and Runtime Player package typecheck now passes.
- Runtime Player Wave2 Domain B is complete: Stage renders the loaded Runtime Export static/default pose through render-core/render-webgl2 on a transparent canvas, with placeholder UI removed after load.
- Runtime Player Wave2 Domain B review lanes pass for spec compliance, design/development compliance, and test adequacy.
- Runtime Player Wave2 final integration / clean review passed. Final verification passed Runtime Player typecheck, elevated unit tests (6 files / 30 tests; sandbox first hit Vitest/esbuild `spawn EPERM`), source organization guard, dependency guard, and diff whitespace check.
- User manually confirmed Runtime Player can open a real Runtime Export and display the model, but Wave2 Stage is still a raw static mesh render that does not apply parameter defaults/keyforms/deformers/opacity keyforms.
- Runtime Player Wave3 is complete: Stage now renders runtime-core evaluated default pose output instead of the raw rest mesh final state, and Stage supports session-local wheel zoom, left-drag pan, and reset view.
- Runtime Player Wave3 review lanes and final clean integration review passed. No source/test fix is required for Wave3 pass.
- User manually confirmed Wave3 behavior with a real Runtime Export: default-parameter model display, mouse pan, and wheel zoom work as expected.
- Runtime Player Wave4 is complete: iFacialMocap UDP receive, parser/normalizer, main-owned input diagnostics state, 10Hz Control diagnostics throttling, Control Window connect/disconnect, Debug / Diagnostics panel, and Copy diagnostics are implemented.
- Runtime Player Wave4 review lanes and final clean integration review passed. No source/test fix is required for Wave4 pass.
- Runtime Player Wave4 remains a receive/parse/debug wave only. Runtime parameter mapping, model motion, body follow, head-position Stage motion, dynamics playback, TCP transport, and Stage debug UI remain out of scope.
- User real-device diagnostics confirmed that Connect alone can receive iFacialMocap UDP frames in the current environment; handshake was not attempted, packets arrived at about 59.5fps, and parser/normalization warnings were zero in the captured sample.
- Runtime Export load is not required for input connection or diagnostics. Runtime Export is required for Stage model display and future model parameter mapping.
- Runtime Player Wave5 is complete at source/test/final integration level: Control Window now exposes `Overview` / `Input` / `Mapping`, Input Profile persists under Electron `userData`, `Look Forward` is session-local, Guided Calibration v0 records range and learned signs, Auto Mapping targets standard external-input parameters, and Stage live motion uses sanitized parameter frames plus runtime-core evaluation.
- Diagnostics remain Control-side throttled UI/debug state; Stage live motion is not driven by the diagnostics 10Hz stream.
- Stage Window remains model-only with a Stage-specific preload surface and does not receive raw tracking frames or broad Control APIs.
- User manually confirmed Wave5 with real iFacialMocap and a real Runtime Export: calibration, Auto Mapping, and Stage live motion work, and face/eye/mouth motion is natural.
- Remaining live naturalness gap: the body stays still while the head/face move naturally.
- Runtime Player Wave6 Domain A/B implementation and reviews are complete, and Domain C docs/report integration is complete. Wave6 added Body Follow v0: head rotation / head position derived `Body Angle X/Z`, head position left/right calibration, missing-only/head-position-only recalibration, and body mapping controls.
- Existing profiles without head position calibration remain usable for face / eyes / mouth live mapping. Missing head position calibration skips only the Body Z position component; it does not block existing live mapping.
- Auto Mapping now creates 11 slots when body targets exist by preserving the existing nine Wave5 head/eyes/mouth slots and adding `body-x` / `body-z`.
- Body follow values are generated in main through sanitized live parameter frames. Stage remains model-only and receives no raw tracking frame, raw head position, or debug body data.
- Runtime Player Wave6 final clean integration review passed: [reviews/wave6/runtime-player-wave6-final-clean-integration-review.md](reviews/wave6/runtime-player-wave6-final-clean-integration-review.md).
- Runtime Player Wave7 Domain A/B implementation and reviews are complete, and Domain C docs/report alignment is complete with `pass`: [waves/wave7/runtime-player-wave7-final-integration-report.md](waves/wave7/runtime-player-wave7-final-integration-report.md).
- Wave7 added persistent Model Mapping / Body Follow profile auto-save/restore under `<electron userData>/model-mapping-profiles/<safe-package-id>/<fingerprint>.json`.
- Wave7 added a real Stage page and Window State auto-save under `<electron userData>/window-state/runtime-player.json` for Stage/Control bounds plus Stage view pan/zoom.
- Stage remains model-only and receives Runtime Export payloads plus sanitized live parameter frames with `parameterValues`, not raw tracking frames.
- Wave7 manual Electron verification is complete by user confirmation: Mapping/Body Follow tune restart/reopen restore, Stage move/resize restore, Stage pan/zoom restore, Stage page Focus/Reset/Center, and real iFacialMocap tracking after profile restore behaved as expected.
- Runtime Player Wave8 Domain A/B/C implementation and reviews are complete, and Domain D final integration docs/report alignment is complete with `pass`: [waves/wave8/runtime-player-wave8-final-integration-report.md](waves/wave8/runtime-player-wave8-final-integration-report.md).
- Wave8 implemented Broadcast Stage Setup v0: Runtime Export startup restore, Control Window recovery, Stage Arrange mode, click-through, always-on-top, Capture Target checklist, and stable Stage title / Copy Window Title.
- Runtime Export startup restore is separate from Input Source; it does not auto-connect iFacialMocap.
- Startup State uses `<electron userData>/startup-state/runtime-player-startup.json`; Window State remains `<electron userData>/window-state/runtime-player.json`.
- click-through starts Off and is not persisted. always-on-top defaults Off and is persisted as `stageEnvironment.alwaysOnTop`.
- Stage remains model-only in normal mode. Capture Target checklist is local readiness only and does not claim OBS integration/readiness.
- Runtime Player Wave9 Domain A/B/C implementation and reviews are complete, and Domain D final integration docs/report alignment is complete with `pass`: [waves/wave9/runtime-player-wave9-final-integration-report.md](waves/wave9/runtime-player-wave9-final-integration-report.md).
- Wave9 implemented OBS Browser Source Probe: loopback `127.0.0.1` HTTP/WebSocket output, tokenized Browser Source URL, token-gated Runtime Export/live parameter transport, transparent model-only Browser Source Stage client, and Control Browser Source diagnostics.
- Browser Source Output is now the fixed primary broadcast path. Native Stage Window controls remain under `Local Preview / Fallback`.
- Browser Source receives Runtime Export payload plus sanitized live parameter frames only; raw tracking/debug/calibration data and private paths are not exposed.
- Runtime Player Wave10 Domain A implementation/review is complete with `pass`, and Domain B final integration docs/report alignment plus final review are complete with `pass`: [waves/wave10/runtime-player-wave10-final-integration-report.md](waves/wave10/runtime-player-wave10-final-integration-report.md), [reviews/wave10/runtime-player-wave10-final-integration-review.md](reviews/wave10/runtime-player-wave10-final-integration-review.md).
- Wave10 keeps Browser Source as the fixed primary broadcast path and suspends only native Stage local live rendering while Browser Source clients are connected.
- Browser Source rendering, live parameter frame production, input processing, mapping, body follow, dynamics, Runtime Export state, and Stage transform sync remain active while native local preview live rendering is suspended.
- Native Stage local live rendering resumes after the zero-client grace period, and reconnect during grace avoids preview bounce.
- Control reports local preview suspension and samples Browser Source live-frame/repeated renderer diagnostics without hiding important server/client/export/render transitions.
- Browser Source startup/resync de-duplicates identical Runtime Export payload application while preserving reload/reconnect and replacement payload behavior.
- Runtime Player Wave11 adds Stage Motion / Head Position Follow: Input Profile near/far calibration, Stage page controls, composed display transform, and Browser Source parity without exposing raw tracking/head-position/calibration data.
- Runtime Player Wave12 adds Live Controller Variant switching: session-only active Variant selection, `singleSelect` / `multiToggle`, `Reset to Model Default`, native Stage / Browser Source parity, and sanitized Browser Source Variant transport.
- Runtime Player Wave13 final integration and clean review passed. Shared Stage renderer frame pacing converges live frames and Stage view/display transform invalidation on a single render loop where practical; duplicate unchanged Stage view/display transforms are skipped and counted.
- Wave13 metrics include render count, scheduled/immediate render count, live frame message count, Stage view/display transform counts, duplicate transform skip count, coalesced live frame count, canvas size, and devicePixelRatio.
- Wave13 Native Stage metrics report through Stage view IPC; Browser Source reports sanitized renderer diagnostics/metrics through the Browser Source diagnostics path.
- Wave13 Control Window includes low-priority `Performance Diagnostics` with target Native Stage / Browser Source / Both, duration 10s / 30s, Start/Stop Capture, Copy Report, Clear Report, report preview, target availability, and comparison guidance.
- Wave13 reports established separation between input/source indicators and render metrics, and exclude raw tracking frames, calibration internals, Browser Source token, private file paths, and full Runtime Export payload.
- Wave10 local preview suspension, Wave11 Stage Motion, and Wave12 Variant switching remain intended preserved behavior under Wave13.
- Runtime Player Wave14 Domain A/B implementation and clean reviews are complete with `pass`; Domain C final integration docs/maps alignment and final clean Review-Sylph integration review are complete with `pass`: [waves/wave14/wave14-final-integration-report.md](waves/wave14/wave14-final-integration-report.md), [reviews/wave14/wave14-final-clean-integration-review.md](reviews/wave14/wave14-final-clean-integration-review.md).
- Wave14 runtime evaluation cache stores invariant Runtime Export graph/scaffold/texture/template/clipping data keyed by Runtime Export identity and semantic active Variant selection. It does not cache snapshots, runtime state, dynamics state, authored/live values, evaluated vertices, opacity, draw order, visibility, or keyform samples.
- Wave14 Performance Diagnostics terms distinguish `inputReceiveFpsLatest`, `inputPacketCount`, `liveFrameMessageFps`, `liveFrameMessageCount`, `appliedLiveFrameFps`, `appliedLiveFrameCount`, `renderFps`, and `renderCount`.
- Wave14 keeps Browser Source source timestamp interval diagnostics separate as `liveFrameSourceTimestampFpsLatest`; this is not raw input receive FPS.
- Wave14 preserves Browser Source/report privacy boundaries and the Wave10 local preview suspension, Wave11 Stage Motion, and Wave12 Variant switching behavior.
- Runtime Player Wave15 Domain A/B implementation and clean reviews are complete with `pass`; Domain C docs/maps final integration and final clean Review-Sylph integration review are complete with `pass`: [waves/wave15/wave15-final-integration-report.md](waves/wave15/wave15-final-integration-report.md), [reviews/wave15/wave15-final-clean-integration-review.md](reviews/wave15/wave15-final-clean-integration-review.md).
- Wave15 makes runtime snapshot validation explicit and keeps Runtime Player normal Stage / Browser Source pose evaluation on `snapshotValidation: "skip"`, while runtime-core remains conservative by default unless a caller requests skip.
- Wave15 historically gated deep runtime-core profiling behind Performance Diagnostics capture. That product behavior is superseded by Wave18: current product Start Capture no longer requests deep runtime-core profiling.
- Wave15 deep capture measurement-overhead notes are historical. After Wave18, product Performance Diagnostics is lightweight Live Health / FPS / connection / fast-path proof, while runtime-core internal developer/test profiling may remain outside product reach.
- Wave15 preserves Browser Source/report privacy boundaries, the Wave10 local preview suspension, Wave11 Stage Motion, Wave12 Variant switching, and Wave14 runtime evaluation cache behavior.
- Wave15's historical manual Electron/OBS diagnostics and runtime-core bottleneck interpretation are not a current product gate; Wave17/18/19 provide the current fast-path and bounded cadence evidence.
- Runtime Player Wave16 Domains A-D, Domain E final integration, and follow-up clean review are complete with `pass`: [waves/wave16/wave16-final-integration-report.md](waves/wave16/wave16-final-integration-report.md), [waves/wave16/_map.md](waves/wave16/_map.md), [reviews/wave16/_map.md](reviews/wave16/_map.md). Real Runtime Export/iFacialMocap/OBS confidence remains a separate human gate.
- Wave16 introduces first-class runtime-core `compileRuntimeModel(graph)` / `CompiledRuntimeModel` / target-local `RuntimeModelInstance` architecture while preserving existing snapshot output compatibility.
- Runtime Player now stores immutable `CompiledRuntimeModel` on the Runtime Export scaffold and uses renderer-target-local mutable runtime instances for Native Stage and Browser Source evaluation.
- Wave16 compiled-path Performance Diagnostics interpretation: `runtimeCoreDrawableSnapshotCreationDurationMs` and `runtimeCoreDeformerHierarchyEvaluationDurationMs` exclude safe one-time compiled template/topology work but still include per-frame public DTO materialization and frame-local rig/deformer work. `runtimeModelCompileDurationMs` is copied as scaffold-build/cold-path profiling, not a per-frame runtime-core phase.
- Runtime Player Wave17 Domains A-D implementation, Domain E docs/maps final integration, and three final Review-Sylph lanes are complete with `pass`: [waves/wave17/wave17-final-integration-report.md](waves/wave17/wave17-final-integration-report.md), [waves/wave17/_map.md](waves/wave17/_map.md), [reviews/wave17/_map.md](reviews/wave17/_map.md).
- Wave17 adds additive runtime-core `RuntimeModelInstance#evaluateRenderFrame(...)` / render-frame result types while preserving `evaluateFrame(...)`, `evaluateRuntimeFrame(...)`, public snapshot DTO shape, and public snapshot freshness behavior.
- Wave17 render-frame evaluation bypasses public snapshot/public drawable DTO materialization and records `publicSnapshotMaterializationCount` plus `runtimeCoreRenderFrameOutputDurationMs` for proof.
- Runtime Player live evaluated Stage render input now defaults to render-frame mode and combines dynamic render-frame output with cached scaffold/static templates. Snapshot mode remains explicit for initial/static diagnostic/default-pose paths that need public snapshot diagnostics.
- Browser Source and Native Stage remain target-local for mutable runtime instances and render-frame output. Runtime Export format, Editor export regeneration, package-format schema, dependencies, lockfile, and `pnpm install` remain unchanged/out of scope.
- Wave17 Performance Diagnostics surfaces `compiledRenderFrameCount`, `publicSnapshotMaterializationCount`, and `runtimeCoreRenderFrameOutputDurationMs`; copied reports scope render-frame metrics separately from public snapshot path metrics and print `renderInputDrawableMappingDurationMs` for the compatibility source field `snapshotToRenderDrawableDurationMs`.
- Runtime Player Wave18 Domains A-B implementation, Domain C docs/maps final integration, and three final Review-Sylph lanes are complete with `pass`: [waves/wave18/wave18-final-integration-report.md](waves/wave18/wave18-final-integration-report.md), [waves/wave18/_map.md](waves/wave18/_map.md), [reviews/wave18/_map.md](reviews/wave18/_map.md). Tracked captures are objective evidence only; visual/real-model/OBS product confidence remains a separate gate.
- Wave18 changes Performance Diagnostics into lightweight Live Health / FPS / connection / fast-path proof rather than a product deep profiler.
- Wave18 product Start Capture no longer enables runtime-core deep profiling, copied product reports omit deep runtime-core phase timings and `runtimeModelCompileDurationMs` as product-facing timing, and product Stage / Browser Source profiling transport is removed.
- Runtime-core internal developer/test profiling may remain, but it is not product-reachable through Control, Stage IPC, Browser Source HTTP/WS, or Browser Source client handling.
- `publicSnapshotMaterializationCount` is now a cheap Runtime Player evaluation-profile counter independent of runtime-core deep profiling while Wave17 fast render-frame proof counters remain available.
- Objective tracked captures exist for Native Stage, Chrome/Edge, and OBS/CEF cadence; they do not establish subjective smoothness, alpha/WebGL2 parity, real-model motion, or a universal 60 FPS guarantee. Wave19's bounded comparison attributes the remaining cadence gap to the OBS/CEF environment plus intentional latest-wins coalescing, not an explicit 30 FPS throttle in Runtime Player code.
- Runtime Player Wave19 Domain A and Domain B final integration/docs/review closeout are complete with `pass`: [waves/wave19/wave19-final-integration-report.md](waves/wave19/wave19-final-integration-report.md), [reviews/wave19/wave19-final-spec-completion-review.md](reviews/wave19/wave19-final-spec-completion-review.md), [reviews/wave19/wave19-final-design-development-review.md](reviews/wave19/wave19-final-design-development-review.md), and [reviews/wave19/wave19-final-test-docs-review.md](reviews/wave19/wave19-final-test-docs-review.md).
- Wave19 copied Performance Diagnostics reports now include lightweight Browser Source independent rAF probe FPS/delta, scheduled rAF delta summary, render duration summary, scheduled frame duration summary, live/apply/render FPS, coalesced live frame count, and live/coalesced frames per applied frame interpretation fields.
- Wave19 diagnostics remain lightweight sampled/counter summaries, not runtime-core deep profiling or raw trace exposure. Browser Source latest-wins coalescing remains intentional.
- Runtime Player Wave19 Domain B final integration applied this policy: `実装事実に合わせて関連ドキュメントを更新する。`
- Manual OBS / CEF Browser Source cadence investigation is closed. User compared OBS Browser Source with Chrome/Edge using the same Browser Source URL; Chrome/Edge reached near-60fps applied/render cadence while OBS Browser Source stayed lower, confirming the remaining cadence limit is dominated by OBS Browser Source / CEF environment rather than Runtime Player evaluation/render cost.
- Runtime Player Wave20 Domain A and Domain B final integration/docs/review closeout are complete with `pass` for the allowed implementation scope: [waves/wave20/runtime-player-wave20-final-report.md](waves/wave20/runtime-player-wave20-final-report.md), [reviews/wave20/wave20-final-spec-completion-post-docs-closeout-rereview.md](reviews/wave20/wave20-final-spec-completion-post-docs-closeout-rereview.md), and [reviews/wave20/domain-b-final-integration-test-regression-post-docs-closeout-rereview.md](reviews/wave20/domain-b-final-integration-test-regression-post-docs-closeout-rereview.md). Packaged/dev Electron lifecycle smoke remains pending.
- Wave20 changes Runtime Player packaged-app lifecycle semantics: closing the Control Window requests app quit and closes Stage, while direct Stage close leaves Control alive and recoverable through `Focus Stage`.
- Stage close now publishes `Stage unavailable` and avoids stale `Stage ready` / `Model Visible` Control state after the native Stage Window is destroyed.
- Runtime Player can produce Windows executable artifacts after packaging setup and type fixes. Manual packaged `.exe` or dev Electron lifecycle smoke remains pending for Control close process exit, Stage direct close recovery, and preserved Runtime Export / Browser Source / live mapping behavior.
- Final reviewers found stale Wave8 close-hide wording in non-implementation docs under `discussion/runtime-player/_map.md`, `discussion/runtime-player/screens/**`, and `discussion/runtime-player/backlog/**`. Those files were outside Wave20 Domain B's allowed write scope and remain follow-up documentation work.
- Spout2 sender, OBS automation/source creation, Input Source auto-connect, WebGL cache redesign, Runtime Export format changes, and Editor changes remain out of scope.
- Runtime Player Wave22 Domain A source/tests, 3-lane review, final integration, and final clean integration review are `pass`: [waves/wave22/wave22-domain-a-mouth-open-vowel-coupling-report.md](waves/wave22/wave22-domain-a-mouth-open-vowel-coupling-report.md), [waves/wave22/wave22-final-integration-report.md](waves/wave22/wave22-final-integration-report.md), [reviews/wave22/wave22-domain-a-mouth-open-vowel-coupling-review.md](reviews/wave22/wave22-domain-a-mouth-open-vowel-coupling-review.md), [reviews/wave22/wave22-final-clean-integration-review.md](reviews/wave22/wave22-final-clean-integration-review.md).
- Wave22 makes vowel-lipsync-enabled `param_mouth_open` drive from the winning vowel intensity `w` (`VowelEstimate.weight`) instead of raw jawOpen normalization, so the "open-box-first" vowel forms sit on an open mouth box. When lipsync is disabled or unsupported, mouth-open keeps the prior `readRangeActivation(jawOpen, …)` fallback byte-for-byte. Gate closed / `winner=null` yields activation 0.
- Wave22 is the minimal first increment: no smoothing (B), no jawOpen second-term flavoring (a), and no curve shaping — those stay deferred pending the manual real-device gate. The estimator (`vowel-lipsync-estimator.ts`) is unchanged (reads existing `weight`/`winner` only), and the rig contract "single non-zero Vowel" (cp17) is preserved.
- Wave22 changes only `apps/runtime-player/src/main/live-mapping/runtime-parameter-frame.ts` (+ its test). Verification: typecheck exit 0, focused Vitest 34 passed (runtime-parameter-frame 18 = existing 12 + new 6). No regression to vowel classification, toggle, body follow, or mouth-vowel slots.
- Wave22 manual user gate is pending: on real iFacialMocap + a real vowel-rigged model, confirm (a) closed-vowel over-closing and vowel-transition discontinuity improve, and (b) whether the un-smoothed `w` step is cognitively acceptable — this decides whether follow-up smoothing (B) / jawOpen flavoring (a) waves are needed.
- Runtime Player Wave23 Domain A source/tests, 3-lane review, final integration, and final clean integration review are `pass`: [waves/wave23/wave23-domain-a-vowel-shape-blend-report.md](waves/wave23/wave23-domain-a-vowel-shape-blend-report.md), [waves/wave23/wave23-final-integration-report.md](waves/wave23/wave23-final-integration-report.md), [reviews/wave23/wave23-domain-a-vowel-shape-blend-review.md](reviews/wave23/wave23-domain-a-vowel-shape-blend-review.md), [reviews/wave23/wave23-final-clean-integration-review.md](reviews/wave23/wave23-final-clean-integration-review.md).
- Wave23 lifts the rig contract cp17 ("single non-zero Vowel"): vowel output generalizes from a single argmax winner to a normalized convex blend. The estimator return type `VowelEstimate` becomes `{ s, weightByVowel }` (normalized weight vector + intensity `s`), and normalization (softmax `exp(−(d_v − d_min)/τ)` → per-vowel strength pre-normalization bias → `÷ Σ`) is consolidated in the estimator. Each mouth-vowel slot emits `s × weightByVowel[v]` (Σ over vowels = s); `param_mouth_open` generalizes from Wave22 `w` to `s`. Discrete hysteresis is removed; the neutral/activity gate is kept (`activity < 0.15` → s = 0, all vowels 0). τ = 0.30 × median(pairwise reference-Δ distance), computed once per reference and cached.
- Wave23 strength is applied exactly once as a pre-normalization bias (`raw_v × strength_v`); the mouth-vowel path bypasses `createWeightValue`'s tail strength multiply so strength is never double-counted (`strength_v = 0` drops that vowel). `s`'s denominator is the raw argmax nearest distance `d_min` (not a hysteresis-winner distance). No smoothing (B), no sharpness-τ user knob (B'), no jawOpen second-term flavoring (a), no top-k / dimension-weight surgery / "e" gate, and no curve shaping were added — those stay deferred. `vowelDimensionWeights` remains all-ones; calibration path and vowel references are unchanged.
- Wave23 publish-behavior change: with lipsync enabled and the gate open, all five `param_mouth_vowel_*` are emitted every frame (softmax is strictly non-zero); with the gate closed / neutral, all five are emitted as finite 0 (the old argmax path left losers as null / unpublished). Disabled / unsupported paths keep the prior unpublished + jawOpen fallback behavior. This is per design vowel-lipsync-shape-blend §2.6.
- Wave23 changes only the four `apps/runtime-player/src/main/live-mapping/` files (`vowel-lipsync-estimator.ts` + test, `runtime-parameter-frame.ts` + test). Final-integration optional improvements folded in (test + comment only, no source-logic change): (a) a mapping-seam pin that the gate-closed path emits all five vowel params as finite 0, and (b) a one-line comment fixing that `createVowelValue` deliberately maps `min..max` without a `target.default` pivot. Verification: typecheck exit 0, focused Vitest 38 passed (estimator 10 / runtime-parameter-frame 19 / auto-mapping 3 / live-mapping-state 6). Full `test:unit` has 2 pre-existing browser-source failures unrelated to live-mapping (confirmed via `git diff --stat`; the Wave23 diff is the four live-mapping files only). No regression to vowel classification, toggle, body follow, mouth-vowel / mouth-open, or the calibration path.
- Wave23 manual user gate is the next gate: on real iFacialMocap + a real vowel-rigged model, confirm (a) vowel-transition "form" stutter is resolved and switches connect smoothly, (b) "e" parasitism stays benign in real speech, and (c) whether "u" jitter makes the mouth thrash — this decides whether the deferred smoothing (B) wave is needed.

## 5. Next Action

Run the Wave20 manual packaged `.exe` or dev Electron lifecycle smoke: close Control and confirm process exit, relaunch and close Stage directly, confirm Control remains alive and reports Stage unavailable, then press `Focus Stage` and confirm Stage reopens/focuses. If a separate docs pass is authorized, update stale close-hide wording outside `discussion/runtime-player/implementation/**`.
