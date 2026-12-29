# W0 D　RTMW の利用条件と独立比較の基準

[統合計画](../../orchestration/hand-tracking-product-plan.md)・[採用判断](../../../architecture/hand-tracking-product.md)

**当該 ONNX の収益化配信への利用と第三者への再配布は、どちらも許諾を確認できていない。** 重みは製品、インストーラー、更新配信、テスト資材に含めず、自動取得もしない。配信に映るのがアバターだけでも、推論への商用利用の確認は残る。利用者による別途取得で解決するのは同梱の問題だけである。

## 配布物の特定

[OpenMMLab 配布 ZIP](https://download.openmmlab.com/mmpose/v1/projects/rtmw/onnx_sdk/rtmw-dw-l-m_simcc-cocktail14_270e-256x192_20231122.zip) は [RTMLib の lightweight 設定](https://github.com/Tau-J/rtmlib/blob/main/rtmlib/tools/solution/wholebody.py) と実験版 tracking/README.md が指すもの。ローカルの既存 ZIP を読取専用で調べた。下記は入手物の同一性を判別する SHA-256 であり、配布元の署名ではない。

| 対象 | SHA-256 |
|---|---|
| rtmw-dw-l-m_simcc-cocktail14_270e-256x192_20231122.zip | `a6d08a575c9d8b8da7ce6c13e1c7341047fca35594a6d35de04b739eba51139c` |
| ZIP 直下の end2end.onnx | `68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76` |

ZIP の他の5件は deploy.json、detail.json、pipeline.json、結果画像2点。独立した許諾文書はなく、JSON に license 表記も見当たらなかった。detail.json は MMPose 1.2.0、opset 11、元の pth 名は l-m の cocktail14、設定ファイル名は rtmw-m の cocktail13。名前だけで学習元の一覧を確定できない。[MMPose のモデル表](https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose) のサイズや名称が近い他の重みへの差し替えは不可。比較時は両方のハッシュを検査し、異なれば中止する。

## 利用と配布を分けた判断

| 対象 | ローカル利用・収益化配信 | 配布時の条件と残件 |
|---|---|---|
| 当該重み | 既存の隔離した実験資材を参照。非公開の評価を含む一般的な利用許諾は断定できず、収益化は保留 | ZIP、ONNX 単体、変換版とも保留。結果画像も除外 |
| [MMPose のコード](https://github.com/open-mmlab/mmpose/blob/main/LICENSE) | Apache-2.0 適用部分は商用利用可。[例外一覧](https://github.com/open-mmlab/mmpose/blob/main/LICENSES.md) と個別ヘッダーも確認する。実験では ONNX を直接実行し、MMPose・RTMLib 本体は不要 | コードを取り込む場合はライセンス全文、変更ファイルの変更表示、該当する著作権等の表示・NOTICE を維持。重みに適用する根拠にはしない |
| [Microsoft.ML.OnnxRuntime.DirectML 1.22.0](https://www.nuget.org/packages/Microsoft.ML.OnnxRuntime.DirectML/1.22.0/License) | ORT 本体は MIT。商用利用可 | 著作権・許諾表示を添付し、実際のビルドの [ThirdPartyNotices](https://github.com/microsoft/onnxruntime/blob/v1.22.0/ThirdPartyNotices.txt) を照合。DLL ごとに依存と同梱物を確定する |
| [Microsoft.AI.DirectML 1.15.4](https://www.nuget.org/packages/Microsoft.AI.DirectML/1.15.4/License) | §1 の対象は Windows・Xbox。Windows 上の対象用途で収益化を排除する条項は確認されない。使用で条項を受諾する旨と §2 のデータ収集規定に注意 | §1 の対象アプリ等に組み込む場合に限定。DLL の単体配布や表示の削除等は §3 で制限。§4 輸出条件、第三者通知も確認。LICENSE-CODE.txt の MIT を DLL に広げない |
| [Visual C++ ランタイム](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files?view=msvc-170) | 採用ビルドのランタイム要件を確認。Windows 標準機能は OS 側で使用 | 再配布時は利用する Visual Studio のライセンスと配布可リストを照合。未確認の開発環境 DLL をコピーしない |
| 実験用 Python 環境 | tracking/requirements-rtmw.txt の CPython 3.11、[onnxruntime-directml 1.22.0](https://pypi.org/project/onnxruntime-directml/1.22.0/)、OpenCV、NumPy、Tk 等は比較用。C++ 版に引き継ぐ前提は置かない | Python 同梱案に戻る場合は全13パッケージ、Python 本体、Tk、wheel 内の第三者バイナリを対象に別途確認。現時点で一括配布は保留 |

[RTMLib 作者の商用利用に関する注記](https://github.com/Tau-J/rtmlib/blob/main/README.md?plain=1) は重みについて学習データごとの条件確認を求めている。[MMPose #3062](https://github.com/open-mmlab/mmpose/issues/3062) の商用利用に関する回答は Body7 が対象。当該 ZIP について学習データの制約が重みに及ぶか、上流で解決済みかは不明。データの条件から禁止も許可も推定しない。

**上申範囲**　配布元・権利者が上記ファイルを対象に示す条件で、①非公開評価、②本人の PC で推論して収益化配信に使うこと、③第三者への原形・変換後の再配布、④学習元の追加条件と表示義務を個別に確認する。②のみ確認できれば、許された入手経路から本人が正規に用意したもののローカル利用に限定し、③が確認できるまで再配布しない。確認できなければ手機能の配信投入を留保し、代替モデルの選定は別判断とする。今回、問い合わせや規約への代理同意は行っていない。

## 独立比較の手順

W2 で A・B・D が使う重みは本人が既にローカルに保有する上記の1点に限る。非公開の移植比較として、実験版・製品版とも同じ録画時刻・顔入力・画角で映像入力から姿勢と描画までを通す。この検証方針は収益化や配布の許諾を意味しない。

1. 実験側は experiment/player-hand-tracking の `4f3990d4878dd3a3721faf06560ed1730547f8ef` に固定。以下のパスは同版の experiments/player-hand-tracking/ 配下。製品側は検査対象のコミットとビルド、OS、GPU・ドライバー、ORT・DirectML 版、モデル、衣装、画角、解像度、反転設定を試行ごとに記録する。製品の処理を期待値生成に流用しない。
2. 公開静止画は tracking/probe.py の DIGESTS で pose.jpg、woman_hands.jpg、male_full_height_hands.jpg を検査。両者に同じ復号済み RGB を与える。黒画像・左右非対称の合成入力も用意する。基準は同ファイルの rtmw_result。全画面、余白1.25倍、幅192×高さ256、正規化後 NCHW、SimCC の x/y 各133点×384/512、ピーク位置を2で割り逆変換、両ピーク値の小さい方が非正なら欠測。変換後テンソル、復号座標、スコア、本人左右の腕3点・手21点、有効性を段階別に突き合わせる。
3. 動画は許可済みの正面上部 EMEET C960、tracking/replay.py の front_high 完了試行を使用。talk、raise、wave、gestures、both、touch、return、free の各試行 ID、映像・顔入力のハッシュ、連番範囲、元時刻、寸法を外部台帳に固定。欠落や逆行、別配置を除き、非鏡像・回転なしの同一入力と顔パケットを共通時刻で再生する。各試行冒頭で履歴を初期化し、区間を切り出す際も同じ先行入力を与える。試行を自動選択しない。
4. 基準は tracking/live.py の infer_rtmw → stabilize_rtmw、avatar/live.mjs の挙手時のみ・姿勢保持、LiveViewer.cs の補間まで。GPU・RTMW 単独、推定上限30 fps、描画目標60 fps。旧 hybrid 比較値を流用しない。黒画像で畳み込みの DirectML 割当を確認し、CPU 割当を分けて記録。GPU 初期化失敗や全面 CPU 移行は比較不成立。
5. 同じ連番を全件順に渡す精度検査と、実時間で最新優先にする検査を分ける。前者は左右・採否・保持・喪失・復帰の不一致箇所と座標差の中央値・95百分位・最大を左右別に報告。短い欠測と長い停止を合成し、保持で新規挙手や保持期限の延長が起きないことを検査。後者は投入漏れ、処理時の置換、表示通知の欠番を別集計し、同一連番の推定と表示通知までの時間を照合。表示通知は実画面の発光時刻を示さない。
6. 同一の通常衣装・画角・顔基準で左右並列の同期映像を作り、反転の有無、ピース保持、頬、画角復帰、手振り、脱力を確認。手首・肘の跳び、掌反転、指形、誤挙手を時刻付きで比較し、差異を要確認として本人ゲート1に渡す。左右取り違えや欠測を新規観測として扱う結果は不合格。数値差だけで合格や実機性能を宣言しない。

実験録画、顔・動作情報、台帳、比較映像、実測、生成物はリポジトリ外の専用領域で管理し、個人データは本人・管理者・SYSTEM に限定。原本と既存出力は上書きしない。実験用の記録機能は製品に持ち込まない。

## W0 で確認した範囲

実験側 HEAD と対象ソースの作業差分なしを確認。PowerShell の Get-FileHash と Python の zipfile・hashlib で公開画像3点と ZIP の既存4件が DIGESTS と一致し、内部 ONNX のハッシュと構成を確認した。製品試作用 NuGet 2件の nuspec、ライセンスと通知ファイルの存在を照合した。録画の台帳作成と比較試験は W1 以降。今回、実機、UDP、推論、個人録画の再生、配布試験は実施していない。

## 独立レビュー

**ループ 1　W0 D の調査・比較設計は合格。** 収益化や重みの配布は引き続き保留。

- 利用条件　RTMLib の対象 URL と商用利用注記、MMPose の LICENSE・例外一覧・Body7 への回答を原文で照合。試作用 NuGet 2件は各 nuspec が指定する同梱条項を確認し、ORT の MIT と DirectML の適用範囲・データ収集・配布制限が区別されている。対象 ZIP への個別許諾は確認できない。
- 再現性　実験 HEAD と対象ソースの差分なし、公開画像3点・ZIP・内部 ONNX の SHA-256 全5件の一致、detail.json の名称差を独立確認。probe.py、replay.py、live.py、avatar/live.mjs、LiveViewer.cs を照合し、8区間の選択、RTMW 単独、挙手・保持、顔入力、描画の比較範囲に差分なし。
- 裁量と残件　全件検査と最新優先の計測を分ける方針は妥当。実験の LiveViewer は LateUpdate で実時間差を使う。W1 で精度検査用の描画時計を観測・顔の時刻と区別し、色順変換を含む入力の同一性を確認する。W2 の本人保有分による非公開比較、実機、配布試験はこの判定に含めない。
