# W1 A　身体別カタログ・入力境界・登録検査

[計画](../../orchestration/chappy-stage3d-wave-plan.md)と W0 の [A](wave-0-a.md)・[B](wave-0-b.md)・[C](wave-0-c.md)・[D](wave-0-d.md) に基づく。以下は `apps/runtime-player/src/` 起点。

## カタログと Channel

- `main/controllers/autonomous/control-channel/speech-motion-assets.ts` の `loadSpeechMotionSnapshot` は現スロットから起動時に旧 2D、共通の performances、身体別の performance-bindings、stage3d-motions を読む。既存の catalog・resolve は 2D 互換。`forTwoD(parameters, slots)` と `forThreeD(capabilities)` は身体で解決できる組だけを同じ表から広告・再生に使う。3D の解決結果は clipId、待機は neutral に分ける。旧定義の説明と新定義の説明・例を改行結合した値が競合すればその ID を除外し、旧式と新式の 2D 二重登録は 2D の該当 ID を除外する。
- `motion-asset-files.ts`、`two-d-motion-clip.ts`、`motion-definition-archive.ts` に読込、2D の検査、履歴保存を分離。旧 v2 は展開前の親定義単位で従来のハッシュを維持。新形式は意味・身体別参照・実体をまとめて保存する。起動時に不足分を自動導入しない。
- `stage3d-motion-assets.ts` が D の版・種別・ファイル名と ID、entry、トラックの役と重複、キー時刻・次元・範囲・単位四元数、一時仕草の両端、顔に限った optionalTargets を検査する。待機条件は `neutral-motion-assets.ts` と共用。親の承認一覧 `stage3d` はルートと種別別の ID・ファイル SHA-256。Unity から返る speechIds・neutralIds に加え、faceRoles（Startled は MouthFlat も必須）、fingers・legs・chinRight・gaze で絞る。W1 は応答を模擬した。
- `main/control-channel/contract/` の JSON・TS・交換例と `channel-protocol-messages.ts` に、旧 hello と併用できる版付き hello、候補全量の server.capabilities、初回版のみ版省略を許す検査を追加。intent.gaze は型とスキーマのみで広告しない。現行サーバーの接続時の挙動を維持した。

## 入力とモデル

- `main/models/three-d/stage3d-manifest.ts` は共有 fixture の7・19・22役、指・袖を扱い、未知役・重複・部分追加・描画先違いを拒否する。
- `main/role-composition/input-subsystem.ts` と `main/stage/stage-model.ts` は `threeDInput.bind` と `bindAutonomousThreeD` を分け、Stage の Channel を共用し、交換時に旧入力を解除する。追跡側と自律側の入力を同時に流さない。

## 検証

`apps/runtime-player/` で PowerShell を使用。最初の隔離試験は履歴保存用のハードリンク作成で EPERM。通常環境で再実行し、手元の既存 2D モデルの `runtime/model.json` を環境変数 `NEUTRAL_MOTION_MODEL_JSON` に指定して口形マッピングの条件付き試験も確認した。モデル本体と個別の設定は同梱しない。

```powershell
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts body-motion-catalog.test.ts speech-motion-assets.test.ts speech-motion-distribution.test.ts neutral-motion-assets.test.ts neutral-motion-library.test.ts channel-protocol-contract.test.ts speech-sentence-motion-integration.test.ts
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts src/main/models/three-d/stage3d-manifest.test.ts src/main/role-composition/input-subsystem.test.ts src/main/stage/stage-model.test.ts src/main/stage/selection/stage-three-d.integration.test.ts src/preload/input-profile-three-d.test.ts src/main/runtime-player-main.test.ts
.\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

- カタログと Channel は7ファイル72件成功。片側限定・両対応・後付け・不正・衝突・履歴不変・旧2D配布63組・既存の文単位発話と版更新の契約を検証した。
- 入力担当は6ファイル197件成功。型検査も成功。W2 の実接続・調整ファイル照合、W4 の視線入力、W6 の実サーバーでの切替通知・旧版拒否、実機と OBS は今回の検証範囲外。
