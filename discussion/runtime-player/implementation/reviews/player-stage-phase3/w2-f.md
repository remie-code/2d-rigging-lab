# Wave 2 F　UnityのSpout2出力と独立受信

[合意](../../../architecture/stage-phase3-decisions.md)・[実施計画](../../orchestration/player-stage-phase3-plan.md)・[配信枠の契約](w0-f.md)・[2D基準](w1-f.md)・[受信試験手順](../../../../../experiments/player-stage-phase3/frame/receiver/README.md)。

**独立レビュー1回目で合格。** Gnomeのrealが受信モジュールとCPU試験を担当し、Aのipcが実機操作を実施。別コンテキストのReview-SylphのfreviewがCPU試験6件と保存画像の再検算を実施し、DLL・受信機・ヘルパーのハッシュ、モデル画像11枚の寸法とハッシュをStageの記録と照合した。Unityの元PNG4枚と受信RGBAが一致し、修正前の上下反転も独自に再現した。演技中の代表画像は正立。幅1080の `hidden-live` では傾いた帽子が左端に接しており、必要な余白は使う姿勢と構図で変わる。

## 試験と判定範囲

Windows x64、RTX 4070 SUPER、D3D11、Node 24.19.0。Aの[実行スクリプト](../../../../../experiments/player-stage-phase3/stage/w2.mjs)からCの隔離用 `Stage3D.exe` を起動し、Unity側の送信を切り替えた。Fの[独立受信機の呼出し](../../../../../experiments/player-stage-phase3/frame/receiver/receiver.mjs)は、既存の別プロセス `probe-sync-isolated.exe` を使って共有テクスチャを読み取る。送信名を明示し、名簿と実テクスチャの[照会](../../../../../apps/runtime-player/src/main/outputs/spout2/spout2-inspect.ts)も併用した。各実行で専用UUIDを生成。隔離名簿とバイナリのSHA-256を検査し、通常名簿、OBS、UDP 49983は使っていない。

### 静止画の向きと透過

最終実行は `stage/local/static-2Cxw2J` と `frame/receiver/local/run-fPggRh`。ここからの実行フォルダーは `experiments/player-stage-phase3/` 基準。最終の `StageSpout.dll` はSHA-256 `e5cdea963f6fd6a2d8b50a038a6c7959e2822abbc2ab20ba57343212aa7ab751`。Unityの[送信前の描画結果](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageEvidence.cs)を固定姿勢で保存し、独立受信したRGBAの上から順に比較した。

| 受信記録 | 寸法 | 透明黒 | 中間α | 不透明 | 比較 |
|---|---:|---:|---:|---:|---|
| portrait | 1080×1920 | 1,000,571 | 5,402 | 1,067,627 | sender-1.png |
| hidden-moving | 1080×1920 | 1,150,790 | 3,541 | 919,269 | 非表示中に右230・下90へ移動 |
| hidden | 1080×1920 | 1,150,790 | 3,541 | 919,269 | sender-2.png、再開前とハッシュ一致 |
| restored | 1080×1920 | 1,000,571 | 5,402 | 1,067,627 | sender-3.png、初回とハッシュ一致 |
| wide | 1080×1280 | 904,941 | 3,511 | 473,948 | sender-4.png、論理1620×1920 |

送信PNGのある4枚、計 **7,603,200画素** でストレートRGBA・白背景・黒背景の差はすべて0。上下反転や色順の変換は受信後に加えていない。初回の中間αのうち3,559画素で色成分の最大値がαより大きく、乗算済みとして扱えない。白黒背景は両方の画像から同じ式でCPU合成したもので、実OBSでの合成は未確認。

### 停止、競合、再取得

- 初回の不在、各送信中の同名・寸法・DXGI 28、各停止後の不在を確認。停止時は400 msの受信待ちが期限切れになり、その前後の照会が両方とも不在の場合だけ合格にした。静止画では送信OFF 3回と送信中の子終了1回を検査した。
- 寸法変更後に別プロセス（PID 33688）が同じ名前・同じ1080×1280・同じDXGI 28で先に送信した。試験のこの1回だけStageの事前拒否を通さずUnityへ送信を要求し、`OUTPUT_CONFLICT` を確認。拒否の前後にそのプロセスが送った異なる色の画像（番号2、3）を全画素で確認した。別送信者の画像が更新され続け、Unityの送信成功と誤認されなかった。別送信者を正常終了した後、Unityが同名を再取得してwideを送れた。子PID 548の終了後も不在。
- 演技は `stage/local/tracking-rA2Eu9` と `frame/receiver/local/run-k4IBPH`。録測入力で傾き、プレビューの×、非表示中の移動、再表示、寸法変更を含め計6枚を受信し、PNGと生データ、透過、白黒背景を検算した。閉じた後の2枚もハッシュが異なる。子PID 10088の終了と不在を確認。演技中の6枚は同じ時点の送信PNGとは比較していない。

## 初回の失敗と修正

1. `static-Qfvh18` は最初の送信で `OUTPUT_FAILED`。`static-ZDlU8m` で送信ハンドル照合失敗を確認。Cは[プラグイン](../../../../../apps/player-3d/native/sender.cpp)でSDKが32ビットに格納し符号拡張して返すハンドルの比較を修正した。両回とも終了後の不在を確認した。
2. 次の `static-lQHcwx` と `run-39b3fi` では最初の1080×1920で1,527,736画素が不一致、うちαの差は915,788画素だった。Fが受信(x,y)と送信PNG(x,1919−y)を診断用に比較すると全画素で一致。Cが[送信用の描画先](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageRenderer.cs)だけ上下を補正し、受信側の条件を保ったまま静止・演技を再実行した。修正前の演技試験は最終判定に含めていない。

## 再現と次の確認

リポジトリ直下で [CPU試験](../../../../../experiments/player-stage-phase3/frame/receiver/check.test.mjs)を実行し、別名・寸法・上下・透明・古い色・欠測の拒否を含む6件が合格。実GPU試験はAと共同で行い、専用ビルドを照合してから `node --experimental-transform-types experiments/player-stage-phase3/stage/w2.mjs` に `--static` と `--tracking` を順に渡した。保存済みの証拠は以下で検算できる。画像・モデル・ログ・実行ファイルはGit管理外。

```powershell
node --test experiments/player-stage-phase3/frame/receiver/check.test.mjs
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-fPggRh --static
node experiments/player-stage-phase3/frame/receiver/recheck.mjs run-k4IBPH
```

受信のframe番号は0。毎回接続後100 ms以上経過した静止画像を取得した。今回の単発受信ではフレームレートや連続性、切替時の空白を判定しない。Wave 4では同じ受信プロセスを維持した監視を併用し、2D→3D→2Dでの復帰、前画像、強制終了後の不在、別Stageへの影響を確認する。3DのSDK複製で加えた名簿満杯や登録失敗時の対策も2D側と照合する。
