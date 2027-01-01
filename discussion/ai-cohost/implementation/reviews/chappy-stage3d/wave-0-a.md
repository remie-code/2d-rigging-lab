# W0 A　独立レビュー第1回

2027-01-01　**承認。W0 の修正依頼なし。** [A の設計](../../waves/chappy-stage3d/wave-0-a.md)を[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)、[制作・運用の合意](../../../architecture/stage3d-neutral-gaze.md)、[方式C](../../../architecture/stage3d-motion-continuity.md)と照合した。

- `apps/runtime-player/src/main/` の `stage/stage-model.ts`、`role-composition/input-subsystem.ts`、`../control/selection/character-display.ts` で現行の追跡依存と2D停止時の `clearAll` を確認。選択権・保存・出力解放の順序は `runtime-export-load-workflow.ts` と `stage-three-d.ts` に沿う。自律入力と追跡の分離、親のタイマーを一つに制限し、姿勢の引き継ぎを Unity に任せる設計は妥当。
- `stage3d-manifest.ts` の7・19役と指・袖の条件を確認。[B](../../waves/chappy-stage3d/wave-0-b.md)の追加3役、調整ファイル、子の対応判定、順序付き演技と最新フレームの扱いに合う。修正後は Cockpit の接続内の `bodyRevision` を親で検査し、Unity 側は選択ごとの子セッションで区別する点も一致した。
- `speech-motion-assets.ts` の v1/v2 展開規則を使い、Node で配布 JSON を独立集計した。発話15ファイルから44演技ID・52クリップID、重複のない63組を得た。全参照先が存在し、演技ID・注視先・クリップIDの組を整列すると [reviewed.json](../../../experiments/motion-library-astra-63/reviewed.json) と完全一致。待機は19ファイル。[D](../../waves/chappy-stage3d/wave-0-d.md)の配置・必須能力・省略可能な顔役と整合し、片側のみの追加と従来定義の保全を両立できる。
- `stage-channel.ts`、`speech-motion-state.ts`、`channel-neutral-state.ts`、Soul の `channel-client.mjs` と `speech-streamer.mjs` で現行の接続・世代・開始と中断を確認。[C](../../waves/chappy-stage3d/wave-0-c.md)の空候補・旧版失効、視線の期限・優先順、発話を維持する切替と整合する。

W0 は静的照合と資産集計のみ。W1 の身体別候補・履歴・版互換、W2 以降の遅着・割り込み・実機描画・OBS は未検証。裁量として W6 では切替中に次の文の `openSpeech` が届く場合も確認したい。現行 Soul は拒否時に音声再生を中止するため、切替失敗から再試行までを含めて初期未選択との区別が必要になる。W3 の比較後は本人承認まで停止する。
