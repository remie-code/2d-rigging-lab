# Wave 2 A　小窓と設定窓の独立レビュー

**判定は合格。** 初回確認、修正後の再確認、Windowsでの寸法修正後の確認、共通通知変更後の最終確認の4回。[計画](../../orchestration/player-stage-phase5-plan.md)・[合意](../../../architecture/stage-phase5-decisions.md)・[UI基準](../../../screens/player-stage-phase5/ui-basis.md)・[W1の残件](w1-a.md)に照合した。コード参照は `apps/runtime-player/src/` 基準。

## 適合と修正の再現

- `control/{player-root,compact-player}.tsx` は窓の種別と能力を取得してから面を構成する。StrictModeで同じAPIを二度使っても起動時復元は一度。別の起動枠では独立し、設定の再表示で復元・自動開始を繰り返さない。復元通信の失敗には再試行がある。小窓の歯車から設定を開き、設定の閉じると小窓の終了を分ける。Stageの重複描画はない。
- `settings/settings-window.tsx` は本人6群、相方5群。3Dでは個別割当と揺れものを除く。タブの矢印・Home・End操作を確認。初回はページ変更のたびに旧設定の親が再生成され、入力と購読がリセットされた。修正後は親を維持し、スクロール位置だけを戻す。
- `control/control-window-app.tsx` で旧購読の解除処理を修正。初期取得中の通知を優先し、購読解除後の応答を破棄する。設定で停止中に小窓で受信を再開すると、古い停止応答が状態を戻し得た。操作後に現況を再取得し、取得中の状態・診断の各通知を優先する試験が通った。正面合わせは表示種別を照合し、対象と世代を指定してpreloadに渡す。
- Channel・ブラウザソースはmainの取得・操作応答・通知で小窓向けの認証付きURLを除外する経路を確認。旧設定の成功通知は共通トーストへ移し、エラーは本文にも残す。両方に `player-ui.ts` の `notificationText` を通す。HTTP・WSの混在する文でURLを伏せる試験に合格し、HTTPS・WSSも対象であることをコードで確認。

## 画像・実寸

[小窓](../../../screens/player-stage-phase5/main.png)と[キャラクター](../../../screens/player-stage-phase5/characters.png)に対し、Eの隔離撮影結果を独立に比較した。以下は `apps/runtime-player/local/Phase5/screens/` 配下のローカル証跡。

- `renderer-w1SdbQ` では選択中の3Dが無効色で暗かった。`renderer-dwN4fZ` と最終の `renderer-CnMzMJ` ではミント色・下線・外枠を確認。最終の `main.png` と `3.png` は架空の猫画像と頭文字、両役の行構成、設定の選択状態が明瞭。`4,5,9,10,11,12,13.png` で接続異常・長文・複数出力時にも操作とStage表示が収まる。Eの100・125・150%の両役6条件で横はみ出しなし。
- Eの実Electron初回計測では小窓が424×324と424×248。小窓だけ `thickFrame: false` と `useContentSize: true` に修正。`build-91cH9w/window-metrics.json` の100%全8件を読み、初回と同じ起動枠での再起動とも、外枠・内容・viewport・scrollが本人440×332、相方440×256、設定1000×656で一致し、位置も保持された。両役同時起動、設定の再開閉、最小化と復帰、片方の終了後の他方の継続、終了コード0・ロック解放・プロセス終了はEの報告による。

## 独立試験・裁量・残件

Gnomeと同じ対象を `apps/runtime-player` で独立再実行。140件の合格後に通知の秘匿試験が加わり、最終 **21ファイル141件すべて合格、型検査は終了コード0**。窓と受信はモックを使用した。

```powershell
..\..\node_modules\.bin\vitest.cmd run -c vitest.config.ts src/main/runtime-player-main.test.ts src/main/window-management src/main/live-parameter-bridge-handlers.test.ts src/preload/runtime-player-bridge. src/runtime-player-boundary.test.ts src/control/control-window- src/control/live-controller-page.test.ts src/preload/input-profile-three-d.test.ts src/settings
..\..\node_modules\.bin\tsc.cmd --noEmit -p tsconfig.json
```

設定の「登録・詳細」以下には旧本文が残る。Wave 2の合意どおり外枠・配線を判定し、本文の置換と旧操作権限の整理はWave 3へ引き継ぐ。反転は合意を優先して小窓に置かない。Wave 2 Aの未解消差分なし。レビュー担当は実プロファイル、実ソケット、CUA、実Electron起動を使用していない。
