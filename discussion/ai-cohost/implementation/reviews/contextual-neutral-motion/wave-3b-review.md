# Wave 3B　自律動作の連続映像の独立レビュー

**第1巡で合格。修正必須の差分なし。** [合意](../../../architecture/contextual-neutral-motion.md)・[試作](../../../experiments/neutral-continuity.md)・[Wave 計画](../../orchestration/contextual-neutral-motion-wave-plan.md)・[完了記録](../../waves/contextual-neutral-motion/wave-3b-completion.md)

制作を担当した Gnome と別の Review-Sylph が製品経路、再現性、試験、完成映像を検査した。Orch-Sylph が結果を記録した。

## 製品入力と試験

- [生成処理](../../../../../tmp/speech-motion/neutral-wave-3b/generate.cjs) は製品の `composeStaticInputSubsystem` と `createAutonomousFrameHeart` を通る。模擬の文脈と演技を入力し、姿勢と仕草は ID も時刻も指定していない。描画は試験時計で40 fps。Stage Presence は既定のオフ、試験音声と対応する口開度を使う。実 WebSocket の往復や Soul の運転は3Aの担当。
- r844 の入力用と描画用の37軸で値域と既定値が一致。[指紋101件](../../../../../tmp/speech-motion/neutral-wave-3b/sources.json) を照合し、製品入力用と描画用のコードも独立再ビルドで一致した。[出力とプロファイルの隔離先を替えた再生成](../../../../../tmp/speech-motion/neutral-wave-3b/review/replay.cjs) では、本編の9,600コマ、50イベント、追加16系列の履歴がバイト単位で一致した。サンドボックスで発話履歴のハードリンク作成が拒否されたため、隔離先を保って通常環境で実行した。
- [実モデル指定の試験手順](../../../../../tmp/speech-motion/neutral-wave-3b/README.md) により、外部資産5件、作品10件、演技接続19件、自律選択15件、実配線3件の計52件が合格した。全17系列の255動作で状態・世代・重み・休止を独立照合した。9発話の口開度は試験入力と一致し、無言8,433コマは閉口した。

## 完成した映像

[本編](../../../../../tmp/speech-motion/neutral-wave-3b/session.mp4) の全7章を毎秒1コマ、25区間を連続8コマずつ、さらに48コマを拡大した。[比較](../../../../../tmp/speech-motion/neutral-wave-3b/laughter.mp4) は0.5秒ごとに24コマ、分岐前後を連続12コマ。延べ524コマを完成版から独自に抽出して確認した。

| 確認した範囲 | 判定の根拠 |
|---|---|
| [黙読](../../../../../tmp/speech-motion/neutral-wave-3b/review/larger-focused.jpg)・[長話](../../../../../tmp/speech-motion/neutral-wave-3b/review/moment-listen.jpg) | 黙読の6.2〜44.275秒は開眼時の視線が一定でも不規則な瞬き14回と頭・髪の微動が続く。相方を長く見る間にも顎を引き、上を向く。静かな集中と傾聴として読める。 |
| [ボス戦](../../../../../tmp/speech-motion/neutral-wave-3b/review/moment-boss.jpg)・[ロード](../../../../../tmp/speech-motion/neutral-wave-3b/review/moment-rest.jpg)・[雑談](../../../../../tmp/speech-motion/neutral-wave-3b/review/moment-chat.jpg) | 驚きや連続演技から急に正面に戻る瞬間は見当たらない。顎引きと見上げの組み合わせは2回現れるが、間隔と姿勢が違う。視聴者への上向きは目立つものの、極端に仰向く様子や画面端への偏りはない。 |
| [割り込み](../../../../../tmp/speech-motion/neutral-wave-3b/review/larger-chain.jpg)・[笑いの分岐](../../../../../tmp/speech-motion/neutral-wave-3b/review/moment-compare.jpg) | 219.5秒の微笑みは振り向いた先で自然に減速する。比較の6.5秒から左は相方を向き続け、右は頭を先に画面へ戻して胴が追う。双方とも笑った姿勢を引き継ぐ。 |

全フレームの提示間隔は25ミリ秒。原本と本編の描画範囲9,600コマ、比較左右と対応する本編各480コマを照合し、最低 PSNR は順に44.62、45.71、45.31 dB。元音声と時刻を合わせた相関は本編0.999982、比較0.999951。手順書と時系列図も出力に整合した。

この映像を根拠に19資産の動きや重みを変更する理由は見つからなかった。映像評価は4分間の1系列とその比較に限る。3Aで観測したより長い視線保持や実配信・VCの印象は判定範囲外。
