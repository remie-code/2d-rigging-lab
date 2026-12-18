# Wave 0 A・E　Stageの交換と観測の受け渡し

基点は `121fa4cd`。[合意](../../../architecture/stage-phase3-decisions.md)と[工程](../../orchestration/player-stage-phase3-plan.md)に沿った次工程の契約。今回動かしたものは [StageのIPC試験](../../../../../experiments/player-stage-phase3/stage/) だけ。製品の起動・配信・速度・描画は未判定。以下で既存ファイルは特記のない限り `apps/runtime-player/src/main/` 相対。

## Phase 2からの接続と担当

| 着手 | 所有と変更箇所 | 他担当との境界 |
|---|---|---|
| W1 A | `characters/character-registry.ts` と同所の試験、 新規 `models/three-d/` の検査、`stage/three-d/` のNode子管理・IPCとmock試験 | 2D呼び出しは変更不要にする。Node境界は設定・観測・inspectを注入し、Electron・Unity実機やFの実装待ちにしない |
| W1 F | 配信枠と旧構図移行、Playerの共有型・描画・出力・UI、`outputs/spout2/spout2-inspect.ts`、native helper | 既存のStage起動・保存・preload等の共用ファイルはW1中Fに一本化。AはW3で接続 |
| W1 B/C | Bが書出し。Cが読込検証、Unity共通設定と `apps/player-3d/Unity/Assets/Stage/{Runtime,Contract}` | manifestの例と異常例をB/C/Aで共用。AはC#に依存しない。W0検証で形式が変わった場合は三者で揃えてからW1へ |
| W2 E/D/C | Eが `controllers/tracking/`、`role-composition/input-subsystem.ts`、Nodeへの入力、Unityの `Stage/Input` の入力DTO・受信・欠落判定。Dが `Stage/Motion` から入力型を参照。CがUnityの起動・IPC制御・描画・送信を統合 | Eが校正と未加工観測の組を発行。Dが差分・身体表現へ変換。Cが入力を描画ループに渡す。EはUDP受信を増やさない |
| W3 A | `stage/runtime-player-stage.ts`、`stage/stage-{character,model,output,windows}.ts`、`stage/selection/`、`runtime-export-loader/runtime-export-load-workflow.ts`、`outputs/output-manager.ts`、`window-management/control-window-recovery.ts` と共有preload・Control・配布 | FはBrowserの透明化と復帰を専用ファイルで確認。Aは共通起動・選択・終了を単一化。Cのビルド一式を `apps/runtime-player/package.json` のextraResourcesでasar外に配置。モデル本体は同梱しない。欠落時は3D選択だけ理由付きで失敗 |

## 登録、保存、復元

- [登録簿](../../../../../apps/runtime-player/src/main/characters/character-registry.ts) の共有先は引き続き defaultUserDataPath の `character-registry.json`。既存v1は2Dとして読む。3D初追加時にv2へ更新し各モデルの `kind: "2d" | "3d"` を必須化、以降はv2を維持。旧版が3Dを2Dと解釈するのを防ぐ。旧版からv2は読めない。SQLite書込ロック下で再読込し、重複・未知の人物・古い改名・破損を拒否、原子的置換を維持。
- [Controlの登録入口](../../../../../apps/runtime-player/src/main/stage/selection/character-bridge-handlers.ts) はメインフレームを確認し、2Dは従来のフォルダー、3Dは `model.stage3d.json` を選ぶ。絶対パスはmainが解決。3Dの候補はUTF-8、`schemaVersion:1`、非空の `modelId,displayName`、`unityVersion:"2022.3.22f1",target:"StandaloneWindows64",bundle:"avatar.bundle",asset:"avatar"` と `sha256`（小文字hex64桁）。隣接ファイルの実体が同じ実ディレクトリにあり整合することを登録時・選択時・Cの読込時に検査。モデルの指示で実行ファイルや任意のパスを選ばない。
- [Cの正式な書出し形式](w0-c.md)にはW1でカメラ、骨・描画先・表情の役割情報も加わる。Aは共通項目・ファイルの検査、B/Cは役割と実体の照合を担う。W0用の最小モデルは登録対象外。登録簿の `modelId` はStageが使うUUID。書出し側の安定IDは3Dの `packageId` に入れ、同一性を `(kind,realpath(directory),packageId)` で照合。同じ場所とIDの再書出しはハッシュが変わっても同じ登録。選択中の途中差替えは読込結果と要求ハッシュが異なれば中断し再選択。別のIDや場所に旧構図を自動移植しない。二重登録時の別人物への割当は拒否する。
- [選択](../../../../../apps/runtime-player/src/main/stage/selection/stage-selection.ts) と `stage/framing/stage-framing-store.ts` はslot下の `stage-selection/runtime-player.json` で `selectedModelId` と登録UUID別の構図を保持。旧Exportの移行・保留と復旧は2Dだけに限定し、3Dで完了させない。編集時のIDを固定し500 ms後または交換・終了時にflush。壊れた設定や外部更新は上書きせず、保存失敗なら現在の表示と未保存編集を保ち警告・再試行。出力ON/OFFは既存 `outputs/{browser,spout2}.json` を維持。Stage別frame、モデル別viewの単位はFと共有。
- Controlに人物・モデル名・種別、選択要求/表示中/最後の保存成功、出力状態と失敗理由を分けて示す。登録・一覧は両Stageで共有。3D演技には追跡を供給するStageだけが対応し、自律側での選択は理由を表示し既存演技を維持。3D時に2D用バリアント・PNG捕捉・割当や演技Channelへ架空の2D payloadを渡さない。起動時に最後の3Dが読めない場合、他の人や2Dへ自動で替えず空にし、再試行と明示再選択を用意する。

## 交換と終了の順序

1. [現行の交換処理](../../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-load-workflow.ts) の要求番号と排他列をStage共通へ引き上げる。手動・復元・再試行・同モデル再選択を一か所へ通す。ダイアログ取消は無効化しない。確定した新しい要求だけが世代を進め、旧世代の読込・通知・保存・起動を無効にする。世代外の子も必ず自分の終了処理へ送る。
2. 旧表示への配布を止め、BrowserはONなら同じURLで透明にし、再接続にも空状態を再送。OFFなら待受なし。2Dの表示・最終フレーム・動作履歴・Channel紐付けも切る。旧人物が残らないようにし、旧IDの構図と各モデル用プロファイルをflush。保存失敗で別IDへ編集を流用しない。交換中の出力停止で利用者のON希望を上書きしない。
3. 2D送信停止は購読解除とhelperのEOF・close、3Dは `output(false) → outputState(false) → stop → stopped → exit`。停止前後の遅延通知は世代と要求番号で棄却。Fの `inspectSpout2Sender(helperPath,name)` で旧送信の消滅を確認。競合、不明、タイムアウトなら新規送信を禁止し、当該出力に理由を示す。他人の送信は停止しない。
4. 検証済み2Dを従来経路へattach、または専用子を起動し初描画を確認。世代を再確認しviewを適用・表示確定、同じIDの再選択でも再読込する。ここでのみ `commitSelection`。読込失敗は空表示、再試行先は要求したID、永続選択は変更しない。送信失敗はモデル読込と分離しローカル確認を維持。起動時 `outputManager.restore()` が選択解決前に2D senderを一度立ち上げないよう、希望の復元と実際の取得を分ける。
5. Spout2希望ONのときだけ直前の `absent` を確認し、Stageが決めた `RiggingLab-Stage-<slotName>` を現在の一者に許可。Fの `present` で明示名・寸法・DXGI 28を照合し、Cからも実際に取得した名前を確認。要求名の復唱や `sender.enabled` だけで成功にしない。競合による自動改名、測定不能、名前違いなら自分の送信を止めて失敗。CはUnityのnative plug-inからspoutDXのSendTexture前後でGetNameを照合する案をW2で実証する。3DはUnityから直接送信し、両出力OFFでもプレビューを保つ。透明合成はストレートα。
6. プレビューの×は非表示だけ。再表示・リサイズで配信や視点を変えない。Control終了では `stopDelivery` で新規要求と観測を閉じ、子停止に必要な制御経路は残す。`RuntimePlayerQuitController` の重複しない終了待ちに保存・入力停止・出力と子の停止を含める。交換と終了で同じ停止Promiseを待ち、slot解放を最後にする。停止応答が来なければ所有するChildProcessだけを終了しexitを確認。子の急死時は配布を切り、診断と再試行を出す。親EOF時に子は送信を解放して終了。親の強制終了と子のハング併発時はWindows Jobの終了連動を含めW4で孤児対策を実証する。

## A・C・Eのローカル通信 v1

Windows名前付きパイプはポート不要だが、Unity側の動作とアクセス制御の検証が別途必要。今回はNodeとC#の双方向ストリームで同じ試験を組めるTCPループバックを採る。測定による速度比較はしていない。

- Stageが `127.0.0.1:0` で待ち受け、配布済み固定exeをshellなしで起動。引数 `-stagePort <割当番号> -stageSession <起動ごとの乱数>`、子専用環境 `STAGE_TOKEN` で別の使い捨て乱数を渡す。認証前にモデル情報を送らず、不一致の接続は閉じる。一つの子を認証後に待受を閉じる。トークンや生入力は記録しない。
- UTF-8のJSONオブジェクトをLF区切り、1行最大64 KiB。全行に `{v:1,session,seq,type}` と下表のフィールド。方向別にseqは1から連番、応答の `replyTo` は要求seq。非有限値、上限超過、壊れた行、未知の版、不正遷移は診断しその接続からの適用を停止。IPCの切断は同じ子への再接続をせず、再試行で別sessionへ。観測元だけの途絶なら子を維持。

| 要求 | 応答・判定 |
|---|---|
| 子→親 `hello(token)` | 親→子 `configure(manifestPath,modelId,sha256,frame,view,revision,senderName,previewVisible)`。modelIdは書出しID。Cは初描画後に `ready(replyTo,modelId,sha256,pixelWidth,pixelHeight,enabled:false)` |
| 親→子 `output(enabled)` | `outputState(replyTo,enabled)`。trueは `senderName,pixelWidth,pixelHeight` も確認。falseは解放後。モデル交換と設定変更は直列化 |
| 親→子 `preview(visible)`、`view(view,revision)`、`frame(frame)` | `previewState(visible,replyTo?)`、`viewState(replyTo,revision)`、`frameState(replyTo)`。子の×は自発的なpreviewState。子の `viewChanged(view,baseRevision)` は現世代・現revisionだけ親が保存し新revisionのviewを返す。frame変更は送信を解放して再構築し再許可 |
| 親→子 `input` | `inputAck(replyTo)`。受け渡し済みを確認。制御応答は入力待ちにしない |
| 親→子 `ping`、`stop` | `pong(replyTo)`、解放後 `stopped(replyTo)` と子exit。失敗は `error(code,message,replyTo?)`。起動30秒・制御5秒・停止3秒、稼働時ping毎秒で5秒無応答を初期試験値にしW4で調整 |

[Fとの共通型](w0-f.md)は `frame={logicalWidth,logicalHeight:1920,pixelWidth,pixelHeight}`、`view={coordinateSpace:"stage-frame-center-v2",zoomScale,pan:{x,y}}`。Stage別の `outputs/frame.json` に `{version:1,frame}` を置く。正面固定の基準1080×1920で中心から右下正の論理移動。幅だけ左右対称に増やし、解像度変更で構図を動かさない。2DのStage Motionで補正される表示用panは保存しない。W1のF検証を移行式・範囲の正本にする。

## 観測と正面合わせ

- [受信](../../../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers.ts) の `recordReceivedFrame` 時に分岐する。現行 [parser](../../../../../apps/runtime-player/src/main/controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-frame-parser.ts) は `trackingStatus-1` も表情に含め、[normalizer](../../../../../apps/runtime-player/src/main/controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-normalizer.ts) は一律100で割る。Eは受信時の原値0/1を厳密に分離し、表情から除く。欠落・重複・破損・非有限・範囲外は不正として捨てる。既存2D用の正規化、診断、マッピングと切り離し、`onTrackingFrame` の時点で2Dモデルの有無を問わず観測を提供。Unityの旧 `LiveInput` は起動しない。
- `input` の追加項目は `sampleSeq,observedMs,ageMs,tracked,headDeg,positionM,leftEyeDeg,rightEyeDeg,weights,calibration`。sampleSeqは子session内で再接続をまたいで増加、observedMsは親の単調時計での受信時刻、ageMsは送出時点の経過ms。x/y/zは原軸のまま、回転は度、位置はm。trackedはbool、weightsは `[{name,value}]`、0〜100を一度だけ0〜1へ。本人用にはjawOpen・mouthFunnel・mouthPucker・mouthClose、eyeBlink・mouthSmile・mouthStretch・mouthLowerDown・mouthUpperUpの各_L/_R、計14個を含める。他の観測も保持。2Dの最終パラメータや反転済み差分を渡さない。
- `calibration={revision,valid,headDeg,positionM,leftEyeDeg,rightEyeDeg}` は観測と一緒に送る。未校正時はvalid=falseでベクトルは未使用、追跡駆動を始めず正面合わせを案内。既存の正面合わせ操作を3D時にも使い、[採用版の基準](../../../../../experiments/player-3d-runtime/Assets/RuntimeSession.cs) と同じく0.8秒以上かつ10件以上連続、先頭から頭8度以内、位置4 cm以内。頭は最短角差の平均、位置・両目は平均。追跡無効・不正・150 ms超の空白・2秒の期限で中断し前値を保持。成功時のみrevisionを進めDをリセット。既存2DのLook Forwardはセッション値、プロファイルの目は左右共通なので書き換えない。3Dの左右別基準はslot下の専用ファイルに入力profile ID別で原子的に保存し、profileなしの一時既定はセッション限定。切替時に旧profileの校正を再利用しない。
- 親は送信済み1件と未送信の最新1件だけ保持し、ACK後に最新を送る。Cは受信と描画を分離し、Eが最新として取り込んだ後でACK。遅延時は送出時の年齢と受信後の経過を使い、100 msを超えた古い観測を復帰扱いにしない。追跡無効は明示的な `tracked=false`、有効な受信自体が250 ms超なければ無通信。時計の原点が違うため親子の絶対時刻を引かない。Dの欠落時間は最後の有効観測から一度だけ積み、顔80 ms・身体250 ms保持後に各時定数140/400 msで中立へ。新鮮な入力で復帰。IPC遅延・滞留の実測と期限超過の扱いはW2で確認。

## 試験と独立判定

GnomeがNode v24.19.0で `node --test experiments/player-stage-phase3/stage/probe.test.mjs` を6回実行し各5件合格。`wire.mjs` と `mock-runtime.mjs` と試験本体の `node --check` も通過。実TCPで別Node子が初回無送信、開始・停止・exit、40 ms遅い消費で100件中1と100だけを観測と校正の対で確認。誤session、誤token、送信中の子強制終了、親側TCP切断後の子終了を別々に試験した。試験ではconfigureを空にし、入力に合成snapshot、返答にinputSeq・観測の照合値を使う。製品DTOの全項目、実送信解放、親プロセスの強制終了、Unityの速度を確認したものではない。

| 後続試験 | 成功と失敗の観測点 |
|---|---|
| W1 | 旧v1読込・同時登録・別人物衝突・同一ID再書出し・別ID差替え・破損・ハッシュ不一致。IPC分割/連結、上限超過、逆順・旧世代応答、起動拒否、応答なし、停止中の再停止 |
| W2 | [採用版](../player-3d-feasibility/w4-hair-pendulum.md) の `local/dynamics-pendulum/{input,neutral}.csv` で全7区間5,699件、有効5,022件。区間ごとに初期化、先頭は記録先頭時刻、以降は受信差で無効も含め順に照合。ライブの間引きと分ける。区間3の無効、4・7の復帰、模擬無通信、±179度の校正と中断を確認。会話・瞬き・笑み・肩・接近・タイを比較。区間2の156/288番で固定し、60 Hzで3秒間の胸前と後ろ髪の順序・揺り戻しを比べる |
| W3 | 2Dのみ、3Dのみ、両方、保存失敗・再試行、未移行・保留、別slot、変更直後の終了、3Dで再起動、配布物の3D欠落。任意の経路で最後の有効選択と編集の所有者を確認 |
| W4–5 | 出力4通り、同じ受信プロセスで2D→3D→2D、透明・白黒合成・同寸法・空白時間・競合、連打、両側の異常終了、起動直後と交換中の終了。孤児・送信名残留なし、隣の2D演技継続。受信fpsと描画fps、間隔と負荷を単独・併用で別々に測る |

**[独立レビュー](w0-a-review.md)は1回目で合格。** 別コンテキストで再実行して5件合格、構文検査3件も通過した。W1では認証前の誤接続後も正しい子を受け入れること、W2では入力ACKが来ない場合に古い観測を破棄して制御路を維持し、期限切れを通知して再試行できることを追加確認する。W0の判定はA・E間と他担当への接続条件に限る。
