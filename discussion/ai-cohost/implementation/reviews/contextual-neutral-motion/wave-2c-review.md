# Wave 2C　配布作品と実モデル映像の独立レビュー

**第1巡で合格。修正必須の指摘はない。** [合意](../../../architecture/contextual-neutral-motion.md)・[試作](../../../experiments/neutral-continuity.md)・[Wave 計画](../../orchestration/contextual-neutral-motion-wave-plan.md)・[完了記録](../../waves/contextual-neutral-motion/wave-2c-completion.md)

制作担当とは別の Review-Sylph が配布データ、試験、映像の生成手順と最終 MP4 を確認し、Orch-Sylph が判定と根拠を記録した。

## 作品と試験

[配布元](../../../../../apps/runtime-player/assets/neutral-motions/README.md) の持続12件と一時7件について条件と倍率を独立に再計算した。全36状態で制作記録と一致し、休止時間の適用前は持続3〜5件と一時3〜6件が適合する。集中中に長い息抜きや相方への目配せを避け、傾聴だけでは相方へ向き直らない。既存の `receive` と `brief-relief` を活かした間、軸別の接続と重みの例、追加・再起動の手順とリンクを確認した。

実モデル検査を有効にして、資産5件、[作品10件](../../../../../apps/runtime-player/src/main/control-channel/neutral-motion-library.test.ts)、接続19件、自律選択15件の計49件が合格した。Player の型検査も合格した。r844 の書き込み可能な37軸と自動マッピングで全作品が適合した。

## 再現と映像

製品の生理動作、マッピング、`SpeechMotionPlayback` と実モデルの評価、WebGL2 描画までの経路を確認した。ソース等の指紋44件が一致した。[独立の再生成](../../../../../tmp/speech-motion/neutral-wave-2c/review/rerun.cjs) では直接再生と持続交代時に旧姿勢を解放する再生のどちらも、個別6本の描画入力6,640コマとバイト単位で一致した。1A の修正後、#19 の開始角±0.001°による5.50秒の差は約1.2×10⁻⁹°だった。

最終6本と比較1本の計8,000コマを復号し、独立抽出した200コマを目視した。見出しを除いた個別映像と元の描画の平均 PSNR は47.16〜48.06 dB。

| 最終 MP4 からの抜粋 | 確認したこと |
|---|---|
| [比較](../../../../../tmp/speech-motion/neutral-wave-2c/review/comparison.jpg)・[ゲーム](../../../../../tmp/speech-motion/neutral-wave-2c/review/game.jpg) | 5.475秒では同じ姿勢。6.70秒にはゲームの顔は−1.33°、胴は−2.75°で相方側に残る。傾聴の顔は−21.75°。待機は目を閉じて力を抜く。 |
| [相方](../../../../../tmp/speech-motion/neutral-wave-2c/review/partner.jpg)・[待機](../../../../../tmp/speech-motion/neutral-wave-2c/review/rest.jpg)・[コメント](../../../../../tmp/speech-motion/neutral-wave-2c/review/chat.jpg) | 相方の23.50秒で肩を残して画面を確かめ、26.80秒で戻る。待機の見上げと座り直し、コメントで目を上げてから長く息を吐く動きも読める。 |
| [微笑み](../../../../../tmp/speech-motion/neutral-wave-2c/review/smile-switch.jpg)・[驚き](../../../../../tmp/speech-motion/neutral-wave-2c/review/recoil-switch.jpg) | 8.475秒と8.05秒での割り込み前後各16コマに、急な正面復帰や開眼の飛びは見られない。驚きの左開度は0.318 → 0.440 → 0.447。 |

視聴者を上方に置くこと、短時間で全件を確認するための固定順は妥当と判断した。長い沈黙中の凝視、上向きの長さ、似た動作の反復と間は3Bで実際の自律選択と合わせて評価する。実配信・VC は未確認。
