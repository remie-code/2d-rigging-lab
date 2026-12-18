# Phase 5 の保存照合

Windows x64、Node 24.19.0 でリポジトリ直下から実行する。前提は [Phase 4 W2-C](../../../discussion/runtime-player/implementation/reviews/player-stage-phase4/w2-c.md) の固定済み `probe/data` と Player の依存関係。通常版の設定やモデル実体は開かない。

```powershell
node --no-warnings experiments/player-stage-phase5/saved/exercise.mjs
node --no-warnings experiments/player-stage-phase5/saved/challenge.mjs
```

[実行側のガード](../runtime/guard.mjs)の固定IDと SHA-256 で108件を検査し、実行ごとに新しい `local/Phase5/runtime/<UUID>/data` に複製する。専用の2スロットに試験用の接続設定と起動設定を7件生成する。両スクリプトとも保存処理だけを呼び、ネットワークや描画を開始しない。出力は件数と失敗段階に限る。複製は私用データを含むためローカルに保つ。

- `exercise.mjs` は本人の2D→3D→2D、相方の2D、保存処理の再初期化、旧名簿の退避、改名、重複、同時使用、移転、解除、旧移行による復活防止を検査する。追加モデルと旧v1名簿はダミーを使う。
- `challenge.mjs` は専用複製の選択・構図・動作・割当・出力・接続などを個別に壊し、照合が拒否することを確認する。合成した3D正面姿勢も別途固定し、再起動後と名簿更新後の保持を検査する。
- [計測側](../runtime/run.mjs)は両プロセスの終了後に `verifySaved` を呼ぶ。選択文書2件はv2への更新と人物・種別ごとの直近ID追加だけを許す。窓文書2件は既存の枠と動作・環境を保ち、座標、寸法、時刻と旧構図の変換または選択中の2D構図への更新を許す。残る保存ファイルはバイト一致を求める。録測では入力プロファイルに対応する検証済みの校正1件も比較対象に加える。
- 返却値の `mappings` は履歴を含む保存文書数。本人の現行版は1文書に16枠が保存され、残る `eye-smile` と `body-y` は自動割当である。実行中の18枠の反映は録測側で確認する。

## 画像

GPU計測と時間を分けて次を実行する。

```powershell
node experiments/player-stage-phase5/saved/image.mjs
```

`local/Phase5/saved/image-*` にユーザーデータと一時ディレクトリを隔離してElectronをウィンドウなしで起動する。ファイル選択は試験内で固定し、実際の `nativeImage` と名簿保存処理で透過PNGの縮小、再読込、不正画像と取消時の保持、画像解除を確認する。
