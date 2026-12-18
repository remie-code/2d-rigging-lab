# Runtime Player Research Map

> Runtime Playerの機能・責務、外部仕様、入力ソース、成立性の調査。

## 2Dと3Dの機能・責務を調べるとき

まず両者の比較を読み、担当箇所や動作確認の根拠を各論でたどる。[切り替えの概念整理](../architecture/character-2d-3d-concept.md)と[調査後の構成方針](../architecture/stage-and-runtime-boundaries.md)を区別する。下段のBrowser Source優先・Spout2保留は従来の2D配信に関する判断。新たに2Dと3Dの共通出力としてSpout2を検証する。

## Files

| Path | Status | Content |
|---|---|---|
| [両Playerの比較](player-responsibility-comparison.md) | 2026-12-18・静的調査 | 同じ操作を担う場所の違いと、共通化を考える前に残る問い |
| [現行Runtime Player](runtime-player-responsibilities.md) | 2026-12-18・静的調査 | 2Dの入力・自律制御・モデル再生・OBS表示がつながる経路 |
| [旧Avatar Player](avatar-player-responsibilities.md) | 2026-12-18・静的調査 | 3Dのモデル登録、DesktopとUnityの分担、トラッキング、揺れ、映像出力 |
| [closed-eye-smile-tracking.md](closed-eye-smile-tracking.md) | 実測・採用方針 | 配信者の口角でにっこり閉じ目を動かす根拠と実機で判断する点 |
| [ifacialmocap-input-adapter-research.md](ifacialmocap-input-adapter-research.md) | Draft / initial research captured | iFacialMocapのUDP/TCP/VMC関連仕様、desktop host必要性、adapter設計含意 |
| [body-y-forward-lean-tracking-evidence.md](body-y-forward-lean-tracking-evidence.md) | 2026-12-06 実装・実測調査 | 身を乗り出す Body Y の入力候補。実測7姿勢の頭の位置・回転、既存の距離校正と Stage 拡縮、モデルの負側キーを照合 |
| [broadcast-capture-paths.md](broadcast-capture-paths.md) | Direction updated through Wave19; bounded cadence evidence recorded, product-confidence checks pending | OBS Browser Sourceをfixed primary broadcast pathとし、native Stage Windowはlocal preview/fallback、Spout2はBrowser Sourceのcritical failureまでdeferredとする方針。Wave10 suspension/resync境界とWave19 OBS/Chrome/Edge cadence observationを反映 |

## Current Research Basis

- iFacialMocap公式developer pageに、PCソフトを介さないUDP/TCP受信仕様がある。
- Warudo documentationは、iFacialMocap / FaceMotion3DをARKit系face tracking sourceとして扱っている。
- Browser-only runtimeは任意UDP/TCP受信に向かないため、desktop hostが必要になる可能性が高い。
- Broadcast outputはWave10後、Browser Source fixed primary pathである。Runtime Playerは`127.0.0.1` loopback server、tokenized Browser Source URL、token-gated Runtime Export/live parameter transport、transparent model-only Browser Source Stage client、Control diagnosticsを実装済み。
- Native Stage Windowは`Local Preview / Fallback`として残る。Wave8のWindow/Game Capture-first assumptionはprimary pathとしてはsuperseded。
- Browser Source client接続中はnative local preview live renderingだけをsuspendする。Browser Source rendering、input processing、mapping、body follow、dynamics、Runtime Export state、Stage transform syncはactiveのまま維持する。
- Controlはlocal preview suspensionを表示し、live-frame statusとrepeated renderer diagnosticsをsampleしつつ、server/client/export/renderの重要transitionを即時に反映する。
- Browser Source Runtime Export resyncは同一payload適用をde-duplicateし、replacement payload、reload、reconnectを維持する。
- Waves11–18 add Stage Motion, Variant switching, frame pacing, evaluation cache, compiled/render-frame fast paths, and lightweight product diagnostics. Wave18 removes product deep-profile transport; internal deep profiling is developer/test-only.
- Wave19 tracked captures compare OBS/CEF with Chrome/Edge and Native Stage. They are objective cadence evidence only; platform/URL provenance, alpha/WebGL2/model parity, subjective smoothness, and real iFacialMocap motion remain unverified product gates.
- Wave21 Runtime Dynamics Tune is Domain A/B pass with Domain C parity/persistence/reset/isolation/artifact checks pending. Waves22/23 source/test/review pass but real vowel-rig speech behavior remains pending.
- Spout2、obs-websocket、automatic OBS source creation、automatic OBS capture verificationは未実装でout of scope。

## Next Research

1. Real Runtime Export + OBS Browser SourceでURL、alpha、WebGL2、model/live motion、body follow/dynamics, Stage Motion/Variant parity、local preview suspension/resume、reload/resync、audio meterを実機確認する。Wave19 logs remain objective evidence, not acceptance.
2. Real iFacialMocap + vowel-rigでWave22/23 gate（closed-vowel coupling, transition smoothness, “e” parasitism, “u” jitter, unsmoothed-step acceptability）を確認する。
3. Packaged/dev Electron lifecycle smoke（Control close quit, direct Stage close recovery, Focus Stage reopen）とWave21 Dynamics Tune persistence/reset/isolation/artifact immutabilityを確認する。
4. 2D・3Dの切り替えに向けて、ブラウザソースを維持しつつ2DのSpout2送信の成立性を調べる。
5. 現行iOS版iFacialMocapでの実設定画面とhandshake挙動、UDP/TCPの安定性・遅延・長時間運用時の挙動を実機で確認する。
