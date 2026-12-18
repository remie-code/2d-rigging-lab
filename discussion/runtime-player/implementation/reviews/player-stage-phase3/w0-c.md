# Wave 0 C　制作物の受け渡しと3D描画

[計画](../../orchestration/player-stage-phase3-plan.md)・[合意事項](../../../architecture/stage-phase3-decisions.md)・[Phase 1の比較基準](../player-3d-feasibility/_map.md)。

## 実証と独立レビュー

**ループ1・合格。** [Unity の往復試験](../../../../../experiments/player-stage-phase3/unity/README.md)で、Remie v1.7 Knot を単一の外部 AssetBundle と JSON で受け渡せた。正常読込・ハッシュ不一致の2ケースとも期待どおり。Wave 0 C の要修正差分なし。以降の節は後続の実装に向けた取り決め。

### 実装と証跡の照合

Review-Sylph がソースと生成先の C#、空シーン、依存関係、ビルド・実行ログを照合し、PNG を目視して Pillow の ImageChops で全画素を独立集計した。以下のパスは実験の Git 対象外の `local/` 起点。レビューでは Unity を再起動していない。

- `first-Export.log`、`first-Player.log` と `build-Export.log`、`build-Player.log` で両プロジェクトの成功を確認。制作側の `bundles/avatar.bundle.manifest` は Avatar.prefab だけで外部依存ゼロ。再生側の `Player/Assets/Empty.unity` はルート0件で、同プロジェクトにモデルも lilToon パッケージもない。`build/BundleProof.exe` は x64。受け渡した `model/` は JSON と 31,092,968 バイトの bundle のみ。実物の SHA-256 は `b4839f562f3b4bbdd735bc205144caa0b68ea843d692810e79be806633882cf0` で JSON、初回・再ビルドの出力および読込ログと一致。`first-report.json` と `evidence/report.json` も同一。再ビルドは同じ作業先で実施し、クリーンビルド間の再現性は未検証。
- 初回の制作側 Editor で Shader Unsupported が160行。`first-probe.log` と `probe.log` では警告はなく、RTX 4070 SUPER、D3D11、Linear、Unity 2022.3.22f1 で Crown、Garment、Hair、Portrait、Stride の全5件が lilToon supported=True、各169本の骨参照を確認。`bad-hash.log` は `Bundle hash mismatch` で、LOADED・PASS ともなし。`test.ps1` は負例で終了コード1、正常時に0と画像の更新を要求する。
- `evidence/rest.png` は1280²で透明1,075,824、中間α 4,089、不透明558,487画素。Phase 1 の `sender.png` とαは全画素一致。RGBには24,150画素で差があり、いずれかの差が16階調以上は5画素、最大32階調。`head.png` は15度の傾きに帽子・眼鏡・髪が追従し310,435画素が変化。`face.png` は両目が閉じ、口が開き10,672画素が変化。`restored.png` は元の静止画とRGBA全画素一致。

### 再現と裁量

Phase 1 の準備済み `local/Unity` と比較用 `local/evidence/sender.png` を用意し、`experiments/player-stage-phase3/unity/` で `./build.ps1`、`./test.ps1` の順に実行する。初回を保存する場合は再実行前にログと集計を退避する。比較のため平行投影と既知の骨・表情名を採用した。正式なモデル別設定、透視投影での構図と描画、他の破損・非互換、連続動作と負荷、プレビュー・送信の検証は後続に残る。

## Wave 1 の受け渡し

骨と表情の全役割、揺れの係数と単位は[Dの引継ぎ](../../../../../experiments/player-stage-phase3/motion/contract.md)を参照。

- 1モデル1フォルダー。AはUTF-8の `model.stage3d.json` を登録し、その絶対パスと登録時の `modelId` をCに渡す。Bは再出力時に同じモデルのIDを維持する。AはこのIDを登録簿の `packageId` に保持し、実ディレクトリ・種別・IDが同じなら再出力後も登録UUIDを維持する。構図の保存キーはStageのスロットと登録UUIDの組。ファイル内容の変更は別途ハッシュで見分ける。
- 入口の共通項目は整数 `schemaVersion=1`、文字列 `modelId`、`displayName`、`unityVersion="2022.3.22f1"`、`target="StandaloneWindows64"`、`bundle="avatar.bundle"`、`asset="avatar"`、`sha256`（bundle全体の小文字16進64桁）。同階層の単一ファイルにPrefabとmesh、material、texture、shaderの依存を収める。Unity生成の付随manifest、制作プロジェクトへの参照、任意のスクリプトは実行時の依存にしない。SHA-256は破損や取り違えの検出用。対象は信頼する制作環境で専用Exporterから出したものに限る。
- Bは制作側で脱力姿勢を焼き込み、Animatorによる上書きを止め、正面+Z、上+Y、長さmとする。固有設定を再生側に埋め込まない。Wave 1では上記の最小情報に、`camera:{heightM,distanceM,verticalFovDeg}` と `bones:[{role,path}]`、`renderers:[{role,path}]`、`shapes:[{role,renderer,name}]` を加える。pathはPrefabルートから辿る相対Transform名を `/` で連結し、空要素・親参照・同名兄弟による曖昧さを認めない。roleはDと共有した論理名で、例は `Head`、`Eye.L`、`Fall0_1`、`Fall0_End`、`Tie04`、rendererの `Portrait` と `Garment`、shapeの `Blink`。shapeのrendererはrendererのroleを指し、nameはmesh上のBlendShape名。接触面・揺れ・顔の調整値はDのモデル設定に従う。C/Dがこの姿勢の回転とリンク長を取得し、身体、顔、髪、ネクタイの順に同じ秒刻みで更新する。
- Bは出力前、Cは読込時にバージョン、ID、パス、ハッシュ、実体、必須参照と重複を確認。欠損、非互換、未対応shader、壊れた参照は対象と原因をAに返す。別のモデルや既定の素材に置き換えず、準備完了も送信許可も出さない。再出力の途中では不一致を検出して再読込を待つ。Wave 0の最小試験データは正式な登録用モデルから除く。Wave 2でDが調整する接触面・振り子などの係数には `motion.version` を設け、値の意味を特定できるようにする。

| 担当 | Wave 1以降の配置と依存 |
|---|---|
| CからB・Cへ | `packages/stage3d-format/Runtime` のローカルUPMパッケージに、共用する直列化用の型と検査だけを先に用意する。Editorや制作用データに依存させない |
| B | `packages/stage3d-exporter/` を制作側に取り込む。上記形式、UnityEditor、制作側の設定・素材・lilToonに依存。固有設定はモデル側で管理 |
| C | `apps/player-3d/Unity/` でPackages、ProjectSettings、ビルドと `Assets/Stage/{Runtime,Contract}` を担当。Windows x64、Mono、D3D11、Built-in、Linear。受け渡し形式、制御メッセージ、描画、後続のSpout2に責任を持つ |
| E・D | 同じ `Assets/Stage/` 配下の `Input/` はE、`Motion/` はD。Eは観測と校正を受け、Dはモデル上の動きに変換する。Cは時刻、接続・解放、描画順を統合する。Unityの起動とビルドは一度に一つだけ行う |

## 後続のプレビューと送信

基準は[振り子版のカメラと描画](../../../../../experiments/player-3d-runtime/Assets/LiveStage.cs)と[線形でのαの割り戻し](../../../../../experiments/player-3d-runtime/Assets/Resolve.shader)。基準モデルの正面カメラは高さ1.33 m、距離2 m、縦画角28.6度。出力の縦横比で透視投影し、射影後の正規化座標に倍率を掛け、右下正の論理移動を `(+2 × pan.x / logicalWidth, −2 × pan.y / 1920)` として加える。モデルの骨や物理の単位は変えない。出力画素数だけを変更しても同じ構図を得る。縦の構図と倍率を固定した時は、論理幅を広げた分が左右に均等に入る。

透明黒を背景に描き、縮小後のストレートαのRenderTextureを送信と窓で共用する。窓には全体を縦横比維持で収め、操作表示や背景を送信に混入させない。プレビューの閉じる操作は窓の非表示として扱い、Stageから再表示できるようにする。送信OFFでも描画を続け、非表示時には `runInBackground` とフレーム末尾での未描画検出・手動描画を使う。Stageだけが子の停止を指示し、親の切断時には自ら解放して終了する。

1. Aが起動ごとに渡すセッションで認証し、初期設定とモデルを受け取る。初フレームを描いた段階で `ready` でID、ハッシュ、実寸を返す。この時点でSpout2を開かない。窓操作は `previewState`、ドラッグ等は `viewChanged` で通知し、Aが確定した構図と版を `view` で反映する。
2. Aが前の送信者の解放を確認して `output(enabled=true)` を明示した時だけ、Stage指定の名前と画素寸法で送る。Cの `outputState` には実際に登録された名前と寸法を含め、AがFの独立した `inspect NAME` で登録とD3D11の実寸、DXGI 28を照合する。
3. `output(enabled=false)` では送信を止めて描画スレッドの解放処理を待ち、`outputState` で応答する。遅延・異常終了時もA側は同名の不在確認前に次を始めない。枠変更は解放後の `frame` と `frameState` を経て再開する。停止指示に対する `stopped` とプロセス終了は別に確認する。

### 実名をどう確かめるか

Phase 1のローカル版Klak.Spout 2.0.6は `Runtime/SpoutSender_Properties.cs` の `spoutName` に要求名を保持する。実体の作成は `Runtime/SpoutSender.cs` のフレーム末尾に遅延し、`Runtime/Internal/Sender.cs` は作成失敗でも更新が空振りし得る。破棄は描画スレッドへCloseSenderイベントを積む。公開された `GetSourceNames()` では各名と自分の送信者の対応が分からない。例えば事前確認の直後に外部の同寸法の送信者が割り込むと、名簿にもFの検査にも要求名が現れ得る。単にenabledを確認し、外から名前とサイズを調べるだけでは自動改名を見落とす。付属のコンパイル済みDLLを使うだけではFの隔離用名簿にも合わせられない。

Wave 2では既存の[2D送信側](../../../../../apps/runtime-player/native/spout2/sender.cpp)と同じ外部Spout2 SDK 2.007.017と[隔離ビルド方法](../../../../../apps/runtime-player/native/spout2/build.ps1)を使い、Unityの描画スレッドから `spoutDX` を呼ぶ小さなプラグインを第一候補にする。Editor付属の `IUnityGraphicsD3D11.h` でデバイスを借り、CPUへ戻さずGPU上で転送する。SDKの `SpoutDX.cpp` では `SetSenderName` と、最初の `SendTexture` が通る `CheckSender` から呼ばれる `SpoutSenderNames.cpp` の `CreateSender` の両方で名前が変わり得る。

- 名前を設定した直後に `GetName()` を確認し、一致しても登録時の最初の転送には同寸法の透明黒だけを使う。登録後に再度実名と名簿を確認し、一致した場合だけモデルの画像を送る。違っていれば自分の送信者を直ちに解放し、競合として返す。前からあった別人の送信者を解放せず、SDKが自分をアクティブにした時は直前の送信元が残っている場合に選択を戻す。試験版はFと同じ `RiggingLabPhase2SenderList` と `RiggingLabPhase2Active`、個別の `RiggingLab-Stage-test-<UUID>` を使用する。
- Phase 1の `Runtime/Internal/Blit.shader` はTexture送信時にYを反転している。D3D11へ渡す行順とsRGBの扱いを独立受信のRGBA、非対称な上下の目印、白黒合成と照合する。まず同じ720×840で描画と受信の速度を比較し、配信枠の実寸で改めて測る。

これらの送受信・非表示継続・競合・同名の再取得、実寸での負荷はWave 2以降の検証項目。Wave 0では通常の送信名やOBSを使わない。
