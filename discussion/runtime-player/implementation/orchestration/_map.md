# Runtime Player Orchestration Map

2026-12-29　[ハンドトラッキング製品統合](hand-tracking-product-plan.md)
2026-12-26　[GPU完了待ちの検証計画](stage3d-gpu-wait-plan.md)

2026-12-21　[2Dのリップシンクと3Dの閉眼感度](facial-response-plan.md)

> Runtime Player implementation wave plans.

## Files

[Phase 5　UI刷新と左右反転](player-stage-phase5-plan.md) から [検証記録](../reviews/player-stage-phase5/_map.md) へ。

[Phase 4　通常環境への移行](player-stage-phase4-plan.md) から [検証記録](../reviews/player-stage-phase4/_map.md) へ。

[Phase 3　配信枠と3Dの統合](player-stage-phase3-plan.md) から [検証記録](../reviews/player-stage-phase3/_map.md) へ。

[Phase 2　Stageと2Dの再構成](player-stage-phase2-plan.md) から [検証記録](../reviews/player-stage-phase2/_map.md) へ。

| Path | Status | Content |
|---|---|---|
| [player-stage-roadmap.md](player-stage-roadmap.md) | 全体計画 | 3Dの成立性、2D高速化、Stageへの再構成、3D統合、配信確認 |
| [runtime-core-performance-plan.md](runtime-core-performance-plan.md) | Phase 1.5 本人確認を経て完了 | [実測と品質比較](../reviews/runtime-core-performance/_map.md) |
| [player-3d-feasibility-plan.md](player-3d-feasibility-plan.md) | Phase 1 身体表現の本人確認済み | [各検証の結果](../reviews/player-3d-feasibility/_map.md)。髪は振り子版を基準にする。Spout2の実測と透過方式を記録 |
| [closed-eye-smile-tracking-plan.md](closed-eye-smile-tracking-plan.md) | にっこり閉じ目のトラッキング | 既存の笑顔校正と目元の接続、普段のPlayerへの反映、配信サイズでの確認 |
| [player-wave1-plan.md](player-wave1-plan.md) | Completed / final pass | Electron app shell, Control Window placeholder, Stage Window placeholder, no real runtime features |
| [player-wave2-plan.md](player-wave2-plan.md) | Completed / final pass | Runtime Export directory load, validation, and static default-pose Stage rendering |
| [player-wave3-plan.md](player-wave3-plan.md) | Completed / final pass | Runtime-core evaluated default pose rendering and session-local Stage pan/zoom/reset view |
| [player-wave4-plan.md](player-wave4-plan.md) | Completed / final pass | iFacialMocap UDP receive, parse/normalize, and Control diagnostics/debug display without model motion |
| [player-wave5-plan.md](player-wave5-plan.md) | Completed / final pass | Tracking Setup, Input Profile persistence, Auto Mapping, and Stage Live Mapping v0 |
| [player-wave6-plan.md](player-wave6-plan.md) | Completed / final pass | Body Follow v0: head rotation / head position derived Body Angle X/Z mapping. Plan file remains the source implementation basis; final status is recorded in `../waves/wave6/` and `../reviews/wave6/`. |
| [player-wave7-plan.md](player-wave7-plan.md) | Completed / final pass | Persistent Model Mapping / Body Follow profile plus Stage page and Stage window/view state persistence. Final report/reviews live under `../waves/wave7/` and `../reviews/wave7/`. |
| [player-wave8-plan.md](player-wave8-plan.md) | Completed / final pass | Broadcast Stage Setup v0: Runtime Export auto restore, Control recovery, Stage Arrange mode, click-through, always-on-top, Capture Target checklist. Final report/reviews live under `../waves/wave8/` and `../reviews/wave8/`. |
| [player-wave9-plan.md](player-wave9-plan.md) | Completed / final pass | OBS Browser Source Probe: loopback HTTP/WS Stage output, Browser Source render client, Control diagnostics, and docs realignment away from Window/Game Capture as the primary broadcast path. Final report/review live under `../waves/wave9/` and `../reviews/wave9/`. |
| [player-wave10-plan.md](player-wave10-plan.md) | Completed / final pass | Broadcast Performance Foundation: suspend duplicate native Stage live rendering while Browser Source clients are connected, sample Control diagnostics, de-duplicate Browser Source resync, and add lightweight performance visibility. Final report/review live under `../waves/wave10/` and `../reviews/wave10/`. |
| [player-wave11-plan.md](player-wave11-plan.md) | Completed / final pass; real-device/OBS gate pending | Stage Motion / Head Position Follow: near/far Input Profile calibration, main-owned Stage Motion composed transform, Stage page controls, auto-save, and Browser Source parity without raw tracking exposure. Reports live under `../waves/wave11/` and reviews under `../reviews/wave11/`. |
| [player-wave12-plan.md](player-wave12-plan.md) | Completed / final pass | Live Controller Variant Switching: Player-side session Variant selection, Live Controller page, Stage Window / Browser Source Variant parity, Look Forward, Center Model, and Stage Motion On/Off. Final report/review live under `../waves/wave12/` and `../reviews/wave12/`. |
| [player-wave13-plan.md](player-wave13-plan.md) | Completed / final pass | Stage Frame Pacing Diagnostics: shared Stage renderer rAF coalescing, duplicate transform suppression, and Performance Diagnostics capture/report UX. Final report/review live under `../waves/wave13/` and `../reviews/wave13/`. |
| [player-wave14-plan.md](player-wave14-plan.md) | Completed / final pass | Runtime Evaluation Cache / Diagnostics Semantics: cache invariant Runtime Export evaluation structures and clarify input/live/applied/render FPS terminology. Final integration report/reviews live under `../waves/wave14/` and `../reviews/wave14/`. |
| [player-wave15-plan.md](player-wave15-plan.md) | Completed / final pass | Runtime Snapshot Hot-Path Cleanup: gate heavy snapshot validation and deep runtime-core profiling out of normal live rendering. |
| [player-wave16-plan.md](player-wave16-plan.md) | Completed / final pass; real Runtime Export/iFacial/OBS confidence gate pending | Runtime Core Compiled Evaluator v0: first-class compiled model / target-local instance architecture while preserving snapshot compatibility. Final report/reviews live under `../waves/wave16/` and `../reviews/wave16/`. |
| [player-wave17-plan.md](player-wave17-plan.md) | Completed / final pass; residual OBS/product confidence tracked separately | Compiled Render Frame Fast Path: renderer-facing runtime-core render-frame output that bypasses public snapshot materialization on live Stage / Browser Source paths. |
| [player-wave18-plan.md](player-wave18-plan.md) | Completed / final pass; objective captures recorded, visual/product confidence pending | Lightweight Performance Diagnostics Cleanup: remove product deep-profiling paths and keep lightweight live health / fast-path proof metrics. |
| [player-wave19-plan.md](player-wave19-plan.md) | Completed / final pass; OBS/Chrome comparison confirmed environment limit | Browser Source RAF Cadence Diagnostics: lightweight rAF cadence / render duration / coalescing metrics to explain half-rate OBS Browser Source rendering. Final report/reviews live under `../waves/wave19/` and `../reviews/wave19/`. |
| [player-wave20-plan.md](player-wave20-plan.md) | Completed / final pass; manual packaged app lifecycle smoke pending | Control Window Quit / Stage Reopen Lifecycle: closing Control quits Runtime Player, Stage close alone is recoverable, and Focus Stage reopens a closed Stage. Final report/reviews live under `../waves/wave20/` and `../reviews/wave20/`. |
| [player-wave21-plan.md](player-wave21-plan.md) | Domain A/B pass; Domain C pending | Runtime Dynamics Tune Profile: Player-side per Runtime Export dynamics quick tuning profile, Control Window `Dynamics Tune` page, live Native Stage / Browser Source parity, and Runtime Export immutability. Domain reports/reviews live under `../waves/wave21/` and `../reviews/wave21/`. |
| [player-wave22-plan.md](player-wave22-plan.md) | Domain A/final integration pass; real-device vowel gate pending | Runtime Player Wave22: Vowel Lipsync Mouth-Open Coupling v0. Evidence indexes: [../waves/wave22/](../waves/wave22/) and [../reviews/wave22/](../reviews/wave22/). |
| [player-wave23-plan.md](player-wave23-plan.md) | Domain A/final integration pass; real-speech vowel gate pending | Runtime Player Wave23: Vowel Lipsync Shape Blend v0. Evidence indexes: [../waves/wave23/](../waves/wave23/) and [../reviews/wave23/](../reviews/wave23/). |
| [runtime-player-wave-planning-conventions.md](runtime-player-wave-planning-conventions.md) | Active convention | Runtime Player wave final integration must update related docs to match agreed implementation facts |
| [body-y-forward-lean-plan.md](body-y-forward-lean-plan.md) | 顔の接近による身の乗り出し | 遠近校正からBody Yへの割当、モデルとPlayerの配布、実機での見え方の確認。 |
