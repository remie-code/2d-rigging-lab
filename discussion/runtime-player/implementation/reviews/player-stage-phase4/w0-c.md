# Wave 0 C　OBS の保存シーンと二人の接続先

[合意事項](../../../architecture/stage-phase4-decisions.md)・[移行計画](../../orchestration/player-stage-phase4-plan.md)・[A の保全と復旧](w0-a.md)

**独立レビュー1回で合格。** 保存設定を読み取り、OBS の変更候補を共有ソースの受信名1か所に絞った。**第3・第4・第7シーンでは、移行後に本人が映らなくなる可能性がある。** これらのシーンを使う場合は適用前に扱いを確認する。Wave 0 ではアプリの起動、接続、設定変更を行っていない。

## 保存されたシーン

OBS の `user.ini` と `global.ini` の `[Basic]` にある `SceneCollectionFile` は、前者のみ拡張子込み。拡張子を揃えると同じ JSON を指し、両方の `SceneCollection` と内部名も一致した。スタジオモードはオフ、保存上の現在シーンと番組シーンはともに第2。番号はこの時点の `scene_order` の先頭を1とする。

| 保存順 | 本人 Spout2 | 本人 Browser | チャッピー Browser |
|---|---|---|---|
| 1、2 | 可視 | 可視 | 可視 |
| 3 | 非表示 | 可視 | 可視 |
| 4、7 | 未配置 | 可視 | 可視 |
| 5、6 | 未配置 | 未配置 | 未配置 |

Spout2 の定義は1件。Browser 全10定義のうち、通常版の二人に対応するものは各1件。対象3定義とも有効でフィルターなし。グループや別シーン経由の参照も、同じ経路の可視項目の重複もない。第1・第2では本人の2経路に同時に絵が出ると二重表示の恐れがある。可視フラグだけでは映像の有無や前面の素材による遮蔽は判定できない。

第2の保存キャンバスは1920×1080。いずれも回転0、境界枠なし、通常合成。倍率は小数第6位まで。

| 項目 | 左上の座標 | 横・縦の倍率 | クロップ |
|---|---|---|---|
| 本人 Spout2 | 18, 143 | 0.505556, 0.505729 | なし |
| 本人 Browser | 547, −15 | 1.661145, 1.661667 | 右136 |
| チャッピー Browser | 1240, 340 | 1.015000, 1.015000 | なし |

本人の出力が試用時と同じ1080×1280なら、第2の Spout2 の右下はおよそ (564, 790)。第1では左上が (−284, 305) で左端が枠外になる。旧 Browser と Spout2 の配置は異なる。人物の実際の見切れ、透過、切替中の空白と復帰は受信画像で確認する。[以前の独立試験](../../../../../experiments/player-obs-spout/README.md)では合成モード4が乗算済みアルファに対応した。[試用時の測定](../player-stage-phase3/w5-f.md)も今回の実受信の証拠には含めない。

## 旧版の起動と候補版の設定

タスクバーの旧版 `resources/app.asar`（SHA-256 先頭 `55e506743f77`）内の `out/main/main.js` で、共通の起動処理が `browserSourceServer.start()` を無条件で呼ぶことを確認した。`121fa4cd^` の `apps/runtime-player/src/main/runtime-player-main.ts` とも一致。旧版が試みる起動の成否は未測定。

候補版の[出力管理](../../../../../apps/runtime-player/src/main/outputs/output-manager.ts)で読む通常設定は、本人が Browser 無効・Spout2 有効、チャッピーはどちらも未保存で既定の Browser 有効・Spout2 無効。これを旧版の挙動には当てはめられない。本人 Browser が従来映っていた場合、第3・第4・第7では本人の代わりの表示経路がない。第3の非表示解除や第4・第7への追加配置は自動変更に含めない。

両 Browser の保存先は各通常スロットの経路・認証情報と一致。本人のみ外側に空白があり、URL として解釈して比較した。チャッピーの[制御チャネル](../../../../../apps/runtime-player/src/main/controllers/autonomous/control-channel/channel-slot-ports.ts)は映像と別の接続で、Cockpit の前回接続先と一致。[Cockpit の起動処理](../../../../../apps/soul/agent/src/cockpit/startup/run-cockpit.mjs)では起動引数による上書きが優先される。接続の継続と演技は別に確認する。Browser 接続中の[ローカルプレビュー休止](../player-stage-phase3/device-switch-f.md)を配信停止と混同しない。

## A への依頼と再確認

適用直前に対象の両 INI、保存シーン、稼働状況、退避時からの差分を再確認する。選択中 JSON の `sources` で `id` が `spout_capture` の定義が1件で、`settings.spoutsenders` が `RiggingLab-Stage-remie-phase3` の場合に、その値だけを `RiggingLab-Stage-tracking-default` に替える。第1・第2の可視項目と第3の非表示項目は同じ定義を共有する。合成モード4、配置、表示、両 Browser、Cockpit は保持する。選択や対象の一意性が変わった場合は差分を再評価する。

## 再現とレビュー

Gnome が[保存設定の照合](../../../../../experiments/player-stage-phase4/verify/saved.mjs)、[合成試験](../../../../../experiments/player-stage-phase4/verify/saved.test.mjs)、[起動件数の確認](../../../../../experiments/player-stage-phase4/verify/processes.ps1)を実装。リポジトリ直下で次を実行した。

```powershell
node --test experiments/player-stage-phase4/verify/saved.test.mjs
node experiments/player-stage-phase4/verify/saved.mjs
& .\experiments\player-stage-phase4\verify\processes.ps1
```

設定の既定値、コレクション選択、経路の重なりと匿名化、認証不一致、親の表示と循環、未知の送信名を検査し6件全件合格。CIM の読み取りが制限された環境では取得不能。読み取りを許可した再実行で OBS、Runtime Player、Node の Cockpit スクリプト、引数を読めない Node は各0件だった。別名での起動やポートの空き、実際の配信・受信状態は判定対象外。

別の Review-Sylph が試験を再実行し、実ファイルの別手順による照合、旧版の起動処理、候補版の設定、プロセス件数、保全範囲と変更案を確認した。修正要求なし。
