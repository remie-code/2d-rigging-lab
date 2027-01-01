# W1 A　独立レビュー第1回

2027-01-01　**承認。W1 の修正依頼なし。** [A の変更記録](../../waves/chappy-stage3d/wave-1-a.md)を[実装計画](../../orchestration/chappy-stage3d-wave-plan.md)と W0 の [A](../../waves/chappy-stage3d/wave-0-a.md)・[B](../../waves/chappy-stage3d/wave-0-b.md)・[C](../../waves/chappy-stage3d/wave-0-c.md)・[D](../../waves/chappy-stage3d/wave-0-d.md) に照らして確認した。

- `stage3d-manifest.ts` と Unity の `StageFormat.cs` で7・19・22役と描画先が一致する。追加3役の部分指定、未知・重複、描画先違いを親でも拒否する。指・袖の有無、選択時の再検査と旧登録の維持を共有 fixture で確認した。骨の実体とウェイトは Unity が検査する。
- `input-subsystem.ts` と `stage-model.ts` は入力元ごとの bind を使う。自律側は Stage の同じ overlay store を使用し、2D の時計を止めてから模擬3D入力を開始する。交代後に旧解除関数を呼んでも新入力は止まらない。追跡の顔・手・較正は独立。自律の実接続はまだ有効にしていない。
- `speech-motion-assets.ts`、読込・アーカイブ・2D/3D検査と待機条件を照合。身体別の広告と解決は同じ候補から作られ、3D は Unity の許可 ID と必須能力の両方を満たす組に絞る。片側限定、同 ID の後付け、意味と参照の競合、旧 v2 の親単位保存、編集前の履歴、配布63組の回帰を確認した。Unity の応答は模擬。
- 契約の JSON・TS・交換例と `channel-protocol-messages.ts` を Soul の `channel-client.mjs` と照合。版なし hello、版付き hello、空候補を含む全量更新と初回版に限る版省略の扱いが整合する。視線は型とスキーマのみで、利用可能な操作として広告していない。

**独立再試験**　`apps/runtime-player` で A の記録の Vitest 2群をまとめて実行。隔離環境で先行した7ファイルは218件成功、ジャンクション作成の2件が EPERM。通常権限で既存2Dモデルの `NEUTRAL_MOTION_MODEL_JSON` を指定し、全13ファイル269件成功。口形の自動割当試験を含む。`tsc --noEmit -p tsconfig.json` も成功した。

W2 の実接続・調整ファイル照合、W4 の視線入力、W6 の実サーバーでの候補更新と旧版拒否、OBS は未検証。W6 では切替失敗から再試行までに次の文の `openSpeech` が届く場合も確認することを推奨する。
