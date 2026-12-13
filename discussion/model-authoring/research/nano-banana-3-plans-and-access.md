# Nano Banana 3 のレイヤー分解を使えるプランと料金

2026年12月11日 JST 確認。日本の個人アカウントと Google の提供経路を対象とする。

**手元の立ち絵を Flow で一度分解するなら、Google AI Plus（400 GB、通常月額725円）が最安。** Image Extract の上限は Plus と Pro が同じ1日30回で、1回で最大6枚の透過PNGレイヤーを得られる。月額契約なしで複数レイヤーを得るなら Gemini Developer API にも公式手順がある。少数回の画像出力は数十円規模で、初めて有料 API に切り替える場合は最低 US$5 相当の前払いが必要になる。Gemini アプリの無料枠は、閉じ目や髪飾りなど単体の透過抽出を試す入口になる。 [Flow の機能別ヘルプ](https://support.google.com/flow/answer/16729550?hl=en#zippy=%2Cfind-use-flow-tools-for-images) · [日本の月額料金](https://gemini.google/jp/subscriptions/?hl=ja) · [API の分解例](https://aistudio.google.com/docs/image-generation#decompose-poster-layers) · [API の課金設定](https://aistudio.google.com/docs/get-started) · [Gemini アプリの画像編集](https://support.google.com/gemini/answer/14286560?hl=en)

## Flow で観測したこと

2026年12月11日、無料の個人アカウントで Flow の `Tools → Templates → Image Extract` を開き、アップロード済みの立ち絵を選択した。`Extracting layers` に進んだ後、有料プランを案内する `Unlock Flow's Pro Tools` が表示され、`Could not slice image: この機能は現在のプランではご利用いただけません。` で終了した。レイヤー出力は得られず、購入もしていない。この観測は Image Extract テンプレートについてのもので、画像エディタの単体抽出は実機未確認。

## 日本の通常料金と利用枠

| プラン | 通常月額 | 通常年額 | Flow Image Extract |
| --- | ---: | ---: | --- |
| Google AI プランなし | 0円 | — | 利用不可 |
| Google AI Plus（400 GB） | **725円** | 7,250円（報道で確認） | **最大30回／日** |
| Google AI Plus（2 TB） | 1,450円（国内提供元の資料と報道で確認） | 14,500円（公開価格報道で確認） | 最大30回／日 |
| Google AI Pro（5 TB） | 2,900円 | 29,000円（公開価格報道で確認） | 最大30回／日 |
| Google AI Ultra（5倍／20倍） | 14,500円／32,000円 | 月払いのみ | 最大120回／日（公式表は Ultra 一括） |

400 GB の Plus、Pro、Ultra の円建て月額は日本向けの Gemini 公式に掲載。Google One ヘルプでは Plus と Pro は月払い・年払いに対応し、Ultra は月払いのみ。公開の Google ページでは今回、日本円の年額を再確認できなかったため、年額の金額は比較の目安として記載した。Plus の2 TB 版は同じ機能枠で容量を増やす選択肢。 [Gemini 日本向けプラン](https://gemini.google/jp/subscriptions/?hl=ja) · [Google One の支払い周期](https://support.google.com/googleone/answer/9004013?hl=en) · [Plus 400 GB の年額改定報道](https://www.itmedia.co.jp/news/article/2606/09/1260609077.html) · [KDDI 提供規約](https://www.kddi.com/content/dam/kddi-com/extlib/files/corporate/kddi/kokai/keiyaku_yakkan/pdf/googleone.pdf#page=2) · [年払い通常額の掲載例](https://www.youtube.com/watch?v=vmOz7RS5anU)

一般向けの日本公式料金ページで、今回のアカウントに適用できる初回割引は確認できなかった。2026年1月の「Plus 月額1,200円、初回2か月50%引き」は提供開始時の告知。現行の学生向け特典は、利用資格のある18歳以上の大学生に Plus を12か月無料で提供し、申込期限は2026年12月31日。対象には新規ユーザーと、2025年の Plus トライアルが終了した学生が含まれる。支払い方法の登録が必要で、継続時は月額725円。特典経由での Flow 利用は実機未確認。 [Plus 開始時の告知](https://blog.google/intl/ja-jp/company-news/technology/google-ai-plus/) · [現行の学生向け特典](https://gemini.google/jp/students/?hl=ja)

Nano Banana 3 の発表記事は Flow の追加ツールを Pro／Ultra 向けとまとめている。Image Extract はツール別のヘルプに Plus 対応が明記されている。通常の画像生成・アップスケールは現在0 Flow クレジットで、Nano Banana 3 のネイティブ1K生成はプランなしで最大20回／日、Plus・Proで150回／日、Ultraで600回／日。Image Extract には上表の専用回数枠がある。 [Nano Banana 3 発表](https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/) · [Flow のツール別・画像生成枠](https://support.google.com/flow/answer/16729550?hl=en)

## Flow 以外で何ができるか

| 経路 | 通常生成・透過PNG・対象抽出 | 1枚の元絵から複数レイヤー | 利用条件 |
| --- | --- | --- | --- |
| Flow Web | 画像生成、背景除去、選択した対象1点のフルキャンバス透過PNG保存。単体抽出は Nano Banana 3 の日次枠を使用 | Image Extract で最大6枚。ツール内で並べ替え、個別保存 | Plus 以上。単体抽出の無料アカウントでの動作は実機未確認。 [Flow ヘルプ](https://support.google.com/flow/answer/16729550?hl=en) |
| Gemini アプリ | 18歳以上向けに展開。透過背景の生成や、既存画像から1つの対象を取り出して透過PNGで保存。無料枠があり、利用上限はプランによる | Image Extract に相当する分解・レイヤー管理画面は公式案内で確認できなかった。複数枚の生成機能も提供されている | 無料から。 [Gemini アプリ公式発表](https://blog.google/innovation-and-ai/products/gemini-app/nano-banana-3-gemini-app/) · [画像編集ヘルプ](https://support.google.com/gemini/answer/14286560?hl=en) |
| Google AI Studio | Nano Banana 3 を試せるブラウザー開発画面 | API 自体には分解機能がある。Studio の画面で全レイヤーを個別保存できるかは未確認 | Google AI Pro／Ultra、または有料 API キー。Plus からでも有料キーで利用できる。 [Google 公式発表](https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/) |
| Gemini Developer API | 通常生成、RGBA PNG、対象抽出。モデルIDは `gemini-nano-banana-3` | 元絵と分解指示から複数の画像ブロックを受け取る。公式例は補完した背景と透過した各対象を同じキャンバスに配置し、重ね順でPNG保存 | 有料 API プロジェクト。Google AI サブスク契約は不要。 [画像生成ガイド](https://aistudio.google.com/docs/image-generation#layer-decomposition) · [公式料金](https://aistudio.google.com/docs/pricing#gemini-nano-banana-3) |
| Google Cloud の Gemini platform（Vertex AI 系） | 通常生成、RGBA PNG、対象抽出 | 複数の位置合わせ済みPNGを返す分解を公式にサポート。Cloud コンソールの Studio でもレイヤーごとの表示と `images.zip` での一括保存が可能。別機能でラスターレイヤー入りSVGも出力 | Google Cloud プロジェクトと Cloud 側の利用課金。公式仕様のモデル提供先は `global`。 [Cloud のモデル仕様](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3) · [Cloud の分解手順](https://docs.cloud.google.com/gemini/platform/models/capabilities/transparent-images#decompose-an-image-into-raster-layers) · [Cloud のモデル料金](https://cloud.google.com/model-garden/pricing) |

## API で数回試す場合の概算

Standard の画像出力は Developer API と Cloud の `global` とも1Kで **US$0.0336／枚**、2Kで **US$0.0504／枚**。背景を含め、返った画像1枚ごとに計上する。画像出力だけで4枚を1回なら1Kで US$0.1344、2Kで US$0.2016。4枚の分解を3回行う場合は1Kで US$0.4032、2Kで US$0.6048。便宜上1ドル150円と置くと約60円／約91円に相当する。入力とテキスト・思考出力の費用、決済時の換算や税を別途見込む。 [Developer API 料金表](https://aistudio.google.com/docs/pricing#gemini-nano-banana-3) · [Cloud 料金表](https://cloud.google.com/model-garden/pricing) · [Cloud のレイヤー課金仕様](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3#output-image-tokens-and-multi-layer-billing)

Developer API には当モデルの無料枠がない。新規の有料設定は最低 US$5 相当を前払いする案内で、同じ仮定なら支払いは約750円から。前払い残高は12か月で失効し、返金不可。Google One の Google AI 契約と API の Cloud Billing は別で、Pro／Ultra の Studio 内アクセスも API の有料プロジェクト枠とは別扱い。Google Cloud の一般 Welcome credit は Developer API／AI Studio では原則使えない。Cloud 側のクレジット適用可否はプロジェクトの条件による。 [API 開始ガイド](https://aistudio.google.com/docs/get-started) · [API 課金ヘルプ](https://aistudio.google.com/docs/billing)

## 立ち絵での未確認事項

Flow と API に複数レイヤーの出力機能がある。今回の立ち絵で前髪・後ろ髪・顔・目・衣装の分け方をどこまで指定できるか、隠れた線と塗りの補完、元絵への重ね合わせ、必要な手修正時間は未実測。最初の判断は元絵と重ねた位置・縮尺、髪を少し動かしたときの隠れ部分、まつ毛などのアルファ境界を見る。前回の用途調査に、閉じ目の差分1枚から試す場合の観察項目もある。 [パーツ制作の先行調査](nano-banana-3-model-parts-survey.md)
