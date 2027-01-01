# W3 A　代表6本の独立レビュー第1回

2027-01-01　**親側の配布・演技制御を承認。修正依頼なし。** [A の記録](../../waves/chappy-stage3d/wave-3-a.md)と[D の制作記録](../../waves/chappy-stage3d/wave-3-d.md)を、[計画](../../orchestration/chappy-stage3d-wave-plan.md)、W0 の [A](../../waves/chappy-stage3d/wave-0-a.md)・[B](../../waves/chappy-stage3d/wave-0-b.md)・[D](../../waves/chappy-stage3d/wave-0-d.md)、[W2 の親入力](../../waves/chappy-stage3d/wave-2-a.md)に照らした。

- [台帳](../../../../../experiments/chappy-stage3d-motion/catalog/takes.json)の10・11・19・34・45・47を独自に展開し、共通定義5件と3D対応5件、6クリップ、注視先込み8組を照合。旧2Dの説明・注視先・参照IDと全件一致した。19は既存の笑いのIDで、今回の演出はE3。全6本に腰移動・指・視線があり、母音の焼き込みはない。
- `apps/runtime-player` で `stage3d-speech-distribution.integration`、`body-motion-catalog`、`channel-body.integration`、`autonomous-three-d`、`speech-motion-distribution` の Vitest 5ファイル43件を独立再実行し全件合格。3D単独、旧2Dの63組との併用、能力・承認IDの欠落9条件を確認。実WebSocketと製品の親入力、制御した時計、模擬Unityで、考え込みから3.6秒後の笑い、重複・旧文・割り込み、8組の終了後に余分な取消が届かないことを確認した。

**照合した版**　身長1.61796 mの調整後。ファイルの SHA-256 の先頭16桁を試験の前後で照合した。台帳順に10 `41957c10f59d9d23`、11 `034545f7735d977c`、19 `2e0919bfd798066d`、34 `d73d89a3ce8a8d0f`、45 `ef836f561914455e`、47 `0e3bdb33cbfaebb7`。別途確認した `chappy-33-lite` の調整ファイルは `5b0932b7a7139071`。

D が演技を変更した場合は配布試験で承認ハッシュ・8組・能力条件・イベント順を再確認する。調整の変更時は実モデルの能力と接触・接地を B・D・E で照合する。今回は Unity 描画、映像の印象、実出力を判定していない。W3 の本人確認までは W4 以降に進まない。
