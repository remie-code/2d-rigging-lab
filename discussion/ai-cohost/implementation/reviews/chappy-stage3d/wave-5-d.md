# W5 D　発話演技52本と比較映像の独立レビュー

2027-01-01　**合格。ループ1、要修正なし。** [計画](../../orchestration/chappy-stage3d-wave-plan.md)、[W0の契約](../../waves/chappy-stage3d/wave-0-d.md)、[W3の承認対象](wave-3-d.md)、[W4の待機と視線](wave-4-d.md)と照合した。

## 設計と試験

リポジトリ直下から以下を再実行し、全件成功した。撮影済みの作業先を使用した。

```powershell
$exp = 'experiments/chappy-stage3d-motion'
node "$exp/catalog/product.mjs"
node "$exp/product/author/verify.mjs" tmp/chappy-w3-d
python -B -X utf8 "$exp/product/capture/verify.py" tmp/chappy-w3-d
node "$exp/product/neutral/verify.mjs"
node "$exp/product/cinema/verify.mjs" tmp/chappy-w4-d
python -B -X utf8 "$exp/product/neutral-capture/verify.py" tmp/chappy-w4-d --chin-take chin-final
node "$exp/product/library-author/verify.mjs" tmp/chappy-w5-d
python -B -X utf8 "$exp/product/library-capture/verify.py" tmp/chappy-w5-d
```

- [共通定義](../../../../../apps/runtime-player/assets/performances/)と[3D参照](../../../../../apps/runtime-player/assets/performance-bindings/3d/)は各44件。旧2Dの説明と例、採用一覧の演技ID・注視先・クリップIDを別途照合した。63組が[52本](../../../../../apps/runtime-player/assets/stage3d-motions/speech/)を参照し、11本はゲームと視聴者が共有する。再生成済みの52本と校正は配布元とバイト一致。
- W3の6本はハッシュが一致し、1,558標本の再評価と7場面の引き継ぎも合格した。W4の22本、72条件・610候補、映画館版2,253標本、3作品の39反応と3分間のログも合格。
- [追加46本](../../../../../experiments/chappy-stage3d-motion/product/library-author/)は9,772標本、116,244キー。標本時刻での最大差は回転0.008026度、腰0.016193 mm、顔と視線は0.000301以内。48〜50の個別処理は採取側にあり、製品では共通の曲線を使う。母音、Ink、脚の解、揺れを焼き込んでいない。
- [撮影](../../../../../experiments/chappy-stage3d-motion/product/library-capture/)に使った製品コード28件は冒頭のSTAGE_HOST定義を除き一致。旧入力52件と保全ハッシュ、旧発話47本の原画30,192枚と配置先のハッシュを照合した。10・11・19・34・45はW3の振付で比較元を撮り直した。19は400コマ、他4本は320コマ。47は従来の292コマを維持。
- 旧・製品それぞれ11,744コマ、3画角計70,464枚。承認ハッシュ、25 ms刻みの時刻、5母音と注視優先度1を確認した。製品の顔の引き継ぎ、実測のまぶたと開度を使って、笑い目、口角、4方向の視線、驚き、苦笑、MouthFlatを全時刻で再計算し、記録との差は最大1.32×10⁻⁷未満。10と45の母音は全時間ゼロ。
- [比較ページ](../../../../../experiments/chappy-stage3d-motion/product/library-page/)と `tmp/chappy-w5-d/review/index.html` はデータ挿入以外で一致。全52行のID・注視先・尺を照合し、ffprobeで全156本が無音の単一H.264、40 fps、所定の寸法で合計35,232コマと確認した。全21枚の比較一覧、実MP4の追加抽出、幅390・1024・1280・1440の実画面を確認した。Chromeの全動画のコマ移動、検索、絞り込み、速度、連続再生、直接リンクの操作結果は制作担当の `encode/verify.log` と `encode/screens` を参照した。

## 映像の所見と裁量

19の9コマ目では待機から移る製品の腕が旧版より開く。足首の最大ずれはこのときの0.611505 mm以内で、靴の位置に目立つ差は見えない。112コマでは頭を傾けて笑い、20の130コマは顔を伏せて笑う。34の79コマは上体が反り両手が前へ出る。38は17コマの驚きから96コマの笑い目へ変わる。49の155コマは肩を落とし、苦笑の重みが0.99になる。

45の144コマは正面で右手を顎に添え、側面では旧・製品とも指先と輪郭の間に隙間が見える。接触重み1は115〜214コマ。手首と計算目標の距離は保持中最大0.20605 mm、接近中の101コマで最大0.356151 mm以内だった。

追加46本は単独試作の先頭から入り、引き継ぎ時間に11・34・47の値を使う。比較は35-liteの制作Prefab、固定乱数、無音の単体再生。共有11本はゲームを指定し、視聴者との対応はデータで確認した。実際の親からの全組選択、実音声の同期、OBS、別体格、指と肌や靴底と床の表面距離はこの審査の対象外。独立レビューでUnityの起動や再撮影は行っていない。
