# Nano Banana 3でLive2Dのパーツ制作を短縮できるか

調査日 2026-12-11（JST）。公開資料を調査した。手元のキャラクターでの生成・分解・組み込みは未実施。

**最初に試すなら、既存モデルにない閉じ目の差分を1枚作り、透過PNGとして既存の顔に重ねる。** Nano Banana 3では、元絵の一部を編集し、指定した部位だけをアルファ付きで書き出せる。まつ毛の細線を拾えるか、同じキャラに見えるか、位置・縮尺を合わせる修正が減るかは実物で判断する。眉の上下など既存の部品で作れる動きは、その部品を変形した結果を比較の基準にする。 [Google公式発表](https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/) · [Gemini APIの対象抽出仕様](https://aistudio.google.com/docs/image-generation#object-segmentation)

## 正式名称と公開日

Googleの正式名は **Nano Banana 3**（開発者資料では **Gemini Nano Banana 3**）、モデルIDは **`gemini-nano-banana-3`**。2026年12月8日に発表し、同日から展開を開始した。Google Cloudのモデル仕様では同日付で一般提供。Nano Banana 2（`gemini-3.1-flash-image`）、2.1（`gemini-nano-banana-2.1`）、Nano Banana Pro（`gemini-3-pro-image`）は別モデル。 [Google公式発表](https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/) · [Google Cloudモデル仕様](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3) · [Gemini API画像生成ガイド](https://aistudio.google.com/docs/image-generation)

## 公式仕様と、パーツ制作への見立て

| 用途 | 公式仕様 | この制作で確かめること |
| --- | --- | --- |
| 目元・眉の局所編集 | GeminiアプリとFlowの編集画面で対象を選んで編集できる。Gemini APIの `v1beta` では元絵と同寸の二値PNGマスクを渡して白領域だけを編集する。APIの元画像は512×512以上、2K相当の上限で、縦横比は最大8:1。 [Geminiアプリ公式発表](https://blog.google/innovation-and-ai/products/gemini-app/nano-banana-3-gemini-app/) · [APIマスク仕様](https://aistudio.google.com/docs/image-generation#hard-mask-editing) | 既存の虹彩や眉の単純な移動には既存部品を使い、笑い閉じ目、まぶた線や眉の別形状を描き足すときに生成を試す。マスク外の画素に加え、内側でも目尻・目頭や前髪との継ぎ目が元絵に合うかを見る。 |
| 絵柄と同一性 | Googleは複数ターンでの被写体・構図の一貫性向上を公表。APIは参照画像を合計最大14枚。ガイドの内訳は高忠実度の物体参照最大10枚、キャラクターの一貫性向け最大4枚。Flowも最大14枚。 [Google公式発表](https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/) · [API参照画像仕様](https://aistudio.google.com/docs/image-generation#use-14-images) · [Flow公式発表](https://blog.google/innovation-and-ai/models-and-research/google-labs/google-flow-nano-banana-3/) | 正面の原画を土台にし、同じキャラの既承認の表情見本があれば1枚補助に使う。生成後はシルエット、線幅、色、左右の非対称性と特徴的な描き癖が残るかを見る。 |
| 眉・まつ毛・髪束の抽出 | APIで対象を透明RGBA PNGに切り出せる。合成用に元キャンバス上の配置を指定できる。透明背景の生成と、透過PNGを編集するときのアルファ維持も公式対応。 [API対象抽出仕様](https://aistudio.google.com/docs/image-generation#object-segmentation) · [APIアルファ仕様](https://aistudio.google.com/docs/image-generation#native-alpha-transparency) | 透明表示を見たうえでファイルのアルファチャンネルを確認する。まつ毛と眉が別々に取れるか、肌・髪の付着や細線の途切れが出るか、再配置の手間がかかるかを比較する。 |
| 隠れた髪・肌の補完とレイヤー分解 | APIの分解は1リクエストで全キャンバスのラスターPNGを3〜6枚出力する。最下層は前景を除いた領域を補完し、上の層は対象を元の位置・縮尺で配置した透明PNG。Flowにもレイヤー抽出がある。 [API分解仕様](https://aistudio.google.com/docs/image-generation#layer-decomposition) · [Flow公式発表](https://blog.google/innovation-and-ai/models-and-research/google-labs/google-flow-nano-banana-3/) | 前髪を動かしたときに見える額や、顔に隠れた後ろ髪を補う候補。一般的な背景補完の仕様から、アニメ絵の各髪束の隠れ部分まで一度に復元できるとは判断できない。前髪をずらして、露出した線や塗りが自然につながるかを確認する。 |
| PSDへの受け渡し | Googleの公式資料で確認できる出力は、PNG・JPEGと、専用タスクの編集可能なレイヤー付きSVG。調査範囲のGeminiアプリ、Flow、Gemini APIの公式資料でPSD直接出力は確認できなかった。CubismのPSD取り込みでは、パーツごとに線画と塗りをまとめたRGB／8 bitのレイヤーを準備する。 [Google Cloudモデル仕様](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3) · [APIのレイヤー付きSVG仕様](https://aistudio.google.com/docs/image-generation#svg-layering) · [CubismのPSD取り込み](https://docs.live2d.com/cubism-editor-manual/psd-import/) · [PSD作成上の注意点](https://docs.live2d.com/cubism-editor-manual/precautions-for-psd-data/) | 透明PNGを同じ座標で重ねて、名前と前後関係を付けてから制作に取り込む。リグ、メッシュ、クリッピング、パラメータへの割り当ては別工程。 |

Flowはネイティブ1K・2K、アップスケールは最大8K。APIの出力サイズ指定は1K・2K・4K・8Kで、直接アップスケールも用意されている。細線を検証する初回は、原画と出力のピクセル寸法や縮尺をそろえる。解像度の引き上げで描線やアルファ境界が改善するかは別途確認する。 [Flow公式発表](https://blog.google/innovation-and-ai/models-and-research/google-labs/google-flow-nano-banana-3/) · [Google Cloudモデル仕様](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3)

## 試せる入口と費用

- **Geminiアプリ**は18歳以上向けに展開され、上限は契約で変わる。画像をアップロードして目元の編集候補を試す入口。日本語ヘルプにはNano Banana 2の手順が残っていたため、利用アカウントで新しい画像編集画面と実際のモデル表示を確認する。 [Geminiアプリ公式発表](https://blog.google/innovation-and-ai/products/gemini-app/nano-banana-3-gemini-app/) · [Gemini日本語ヘルプ](https://support.google.com/gemini/answer/14286560?hl=ja-jp)
- **Google FlowのWeb版**は対象選択、透過PNGの保存、レイヤー抽出を試す入口。公式ヘルプでは画像生成・アップスケールは0クレジットで、Google AIプランなしのNano Banana 3のネイティブ1K生成は1日最大20件。ネイティブ2Kは有料プラン向けで8KアップスケールはUltra向け。Webの新画像エディタやFlow Toolsはプランで利用範囲が異なる。公式のツール別ヘルプでは Image Extract は Plus・Pro で最大30回／日、Ultra で最大120回／日。無料アカウントで単体の対象抽出が通るかは未確認。 [Flow公式発表](https://blog.google/innovation-and-ai/models-and-research/google-labs/google-flow-nano-banana-3/) · [Flowの画像生成・編集と割り当て](https://support.google.com/flow/answer/16729550?hl=ja)
- **Google AI Studio／Gemini API**。AI Studioは有料APIキーまたはGoogle AI Pro／Ultraで利用可能と公式発表。Gemini Developer APIには当モデルの無料枠がない。Standardの画像出力1枚相当は1K **$0.0336**、2K **$0.0504**、4K **$0.113**、8K **$0.3402**。入力は100万トークンあたり$1.50、テキスト・思考出力は$7.50、画像出力は$30。分解で1K画像を4枚出した場合、画像出力分の単純計算は$0.1344で、入力や思考の分が加わる。Gemini for businessのGoogle Cloud APIにも提供。 [Google公式発表](https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/) · [Gemini API公式料金表](https://aistudio.google.com/docs/pricing#gemini-nano-banana-3) · [Google Cloud公式発表](https://cloud.google.com/blog/products/ai-machine-learning/announcing-nano-banana-3)

**2026年12月11日の実機観測。** 無料アカウントの Flow で Image Extract を開き、アップロード済みの立ち絵を選ぶと、処理開始後に有料プラン案内が出て、現行プランでは利用できない旨のエラーで終了した。レイヤー出力は得られず、購入もしていない。 [プラン、料金と代替経路の調査](nano-banana-3-plans-and-access.md)

## 公開作例と既存のSee-through

**公開作例。** がちもとさんは実写風のマスコット画像を4レイヤーに分け、HTML／JavaScriptで表情と動きを付けたと報告。鴉神の記事では、不可避ですさんが立ち絵から18パーツを作って動かした作例を紹介している。どちらもCubism外での作例。抽出素材を使ったアニメーションの実例として参考になり、手元の閉じ目線の精度、18パーツを出す際の呼び出し回数、Cubismに持ち込む際の修正時間は別途確かめる必要がある。 [がちもとさんの制作記録](https://note.com/fujimotec/n/n7973c0ffcfad) · [鴉神の作例紹介](https://karasukami.com/news/momotomo1-nano-banana-3-live2d-style-18-parts-self-intro-no-cubism/)

**プロジェクトで確認済みの基準。** 手元のSee-through NF4 WebUIでは、すでにある閉じ目参照を分解し、太いまつ毛の弧と薄いまぶた線を拾ったPSDを試作に使っている。See-throughは既存の絵を複数の部位に分け、隠れを補完して描画順付きのPSDへ出す工程に向く。Nano Banana 3は新しい閉じ目や眉の描画、または対象1〜数点の抽出で先に比較する価値がある。生成した閉じ目の絵をSee-throughに渡す方法もあり、同じ絵を使えば分解結果の差を見られる。 [このプロジェクトのSee-through調査](see-through-update-survey-2026-11.md) · [See-through公式README](https://github.com/shitagaki-lab/see-through)

## 初回試験

1. 現在のモデルから正面・通常表情の元絵と、すでに使っている閉じ目参照または既存パーツを用意する。先にGeminiアプリまたはFlowのWeb版で、目の周りを選んで「両目を笑い閉じ目に。目頭・目尻の位置、顔の大きさと角度、前髪、眉、線幅と色を元絵に合わせる。元と同じキャンバス」と頼む。アプリで範囲を安定して指定できない場合は、同寸の二値マスクを使うAPIを比較候補にする。
2. 生成した閉じ目の絵から、まつ毛とまぶた線を元キャンバスの座標で抽出し、透過PNGを保存する。同じ閉じ目の絵をSee-throughでも分解できれば、生成の良し悪しと抽出の良し悪しを、それぞれ同じ条件で見られる。
3. 元絵と重ね、目頭・目尻、左右の幅・角度、線の細さ、肌・髪の混入を目視する。黒・白・肌色の背景でアルファ境界を確認し、実際に通常／閉じ目を切り替えて顔の位置や輪郭が跳ねないかを見る。生成回数、待ち時間、位置合わせ・境界修正を含む作業時間を記録し、既存の閉じ目素材を作った手順と比較する。
4. 閉じ目の処理で手修正が減ったら、前髪1束をずらしたときに見える額または後ろ髪で補完を試す。実際に動かした状態まで確認して、利用範囲を決める。

未確認なのは、手元の素材でのキャラクター同一性、マスク内外の位置と縮尺、細線と半透明縁の品質、隠れ部分の補完、各入口のダウンロード仕様とアカウントでの利用可否、PSDに組み込むまでの所要時間。既存方式より制作が速くなるかは、実物と時間を比較して判断する。
