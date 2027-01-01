# W2 A　自律3Dの入力とモデル選択

[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)と[W0の入力契約](wave-0-a.md)・[W1の身体別カタログ](wave-1-a.md)に基づく。以下は `apps/runtime-player/src/main/` 起点。

## 自律 Channel

- `stage/stage-channel.ts` と `controllers/autonomous/control-channel/channel-body.ts` で、同じ Stage のサーバーと口形タイムラインを共有する。3D は起動時に検査した資産を承認対象として渡し、activate 後に返った ID と能力で `forThreeD` を確定する。2D はモデルの parameters と slots で `forTwoD` を確定する。解除済みの 3D 入力は閉口を返し、新しい身体の状態を消さない。
- `channel-server.ts` は接続時に版と現在の候補を通知する。モデル選択より早く接続したクライアントにも、選択時に `server.capabilities` で候補全量を届ける。解除時は空候補。旧クライアントの版なし `intent.motion` は初回 hello の版でのみ有効。接続中に身体版が変わった場合は旧クライアントの再接続が必要になる。
- `channel-request-dispatch.ts` と `speech-motion-state.ts` で親が版と組を照合し、接続・発話世代・文番号の順序判定を両身体で共用する。3D の begin/play/end/cancel はフレームを待たず通知し、通常終了後の余韻も cancel できる。診断用 stageY は 2D 専用。
- `channel-intent-validation.ts` と `control-channel-overlay-store.ts` は既存の発話・ストリーム検査を共用する。3D は口形を備えたモデルだけが起動でき、個別操作は中断用の mouth-open=0 のみ受ける。中断時はストリームを閉じ、5母音と開度を一緒に解放する。基本待機と瞬きは Unity が担い、W2 の neutral と gaze は null。

### 検証

`apps/runtime-player/` で以下を通常環境から実行し、13ファイル223件成功。既存の履歴試験はハードリンクを使う。

```powershell
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts channel-body.integration.test.ts stage-channel.test.ts channel-request-dispatch.test.ts channel-server.test.ts channel-server-events.test.ts channel-intent-validation.test.ts control-channel-overlay-store.test.ts speech-sentence-motion-integration.test.ts speech-motion-distribution.test.ts speech-motion-assets.test.ts channel-neutral.test.ts speech-timeline-state.test.ts chappy-stage3d-catalog-compatibility.test.ts
```

新規 `channel-body.integration.test.ts` は実際のループバック WebSocket と模擬した Unity 応答・入力先を使用した。Soul の実クライアントと固定判定で 3D 候補選択、begin/play、発話ストリーム開始を確認。別途、割り込み・重複・遅着、5母音の和と開度、閉口後の再発話、接続交代、選択前の接続と旧版拒否、選択済み 2D への版なし要求を確認した。この試験単独では音声出力・3D 描画・OBS を確認できない。身体交換中の音声維持と障害復帰は W6 に残る。

独立レビューで、未切断の旧接続が後着の単発発話や open で新しい発話を上書きできることが判明した。3D の発話所有者を接続世代順に制限し、旧接続の open・単発発話を拒否する。旧接続からの中断、end、切断を経ても現行の append・end が完了し、閉口することを実 WebSocket で再確認した。

## 入力、選択と出力

- `role-composition/input-subsystem.ts` と新規 `role-composition/autonomous-three-d.ts` で自律入力を起動する。選択中の子だけが activate し、接続が有効な間は 60 Hz のタイマーが同じ Channel の口形を送る。入力失敗や切替で解除し、2D のタイマーとは併走させない。顔・手・較正は追跡側に残した。
- `stage/runtime-player-stage.ts`、`stage/stage-character.ts`、`stage/stage-model.ts` と `../preload/character-bridge-contract.ts` を接続。`../control/selection/` の character-display、character-editor、character-page は自律側でも 3D 選択に対応する。B と合わせて自律は初回フレームの送信受付後（Unity の受領 ACK は非同期）に出力を開始し、追跡は従来の順序を維持する。

### 検証

入力担当が `apps/runtime-player/` で以下を実行し、11ファイル203件と型検査が成功。模擬 Spout2 で送信名と既定外のサイズ維持を確認した。実機・実音声・実際の OBS 受信は E の検証と区別する。

```powershell
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts input-subsystem.test.ts autonomous-three-d.test.ts stage-model.test.ts stage-three-d.integration.test.ts input-profile-three-d.test.ts runtime-player-main.test.ts character-picker.test.ts character-page.test.ts chappy-stage3d-tracking-compatibility.test.ts output-runtime.test.ts runtime-spout2.test.ts
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```
