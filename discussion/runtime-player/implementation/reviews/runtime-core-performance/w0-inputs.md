# Wave 0 C　2D 評価用入力の独立レビュー

**判定　合格（ループ 1 / 1）**。[計画](../../orchestration/runtime-core-performance-plan.md)の入力要件 5 項目を確認した。対象は基点 `4e78939d` の Player と、[入力生成・読み出し](../../../../../experiments/runtime-core-performance/inputs/)の新規 6 ファイル。性能や描画品質の判定は A・B の記録を参照する。

## 設計適合

1. **モデル選択**　両スロットの `%APPDATA%/@private-2d-rigging-lab/runtime-player/slots/<slot>/startup-state/runtime-player-startup.json` を読み、`lastRuntimeExportDirectory` と生成先モデルのパスを照合した。下表のディレクトリは `C:/workspace/remie/rigging/` からの相対表示。各 `runtime-export.json` の `sourcePackage.packageRevision` と `paths.model`（両方とも `runtime/model.json`）を確認した。生成器はモデルの相対パスと版を固定し、起動設定との照合はレビュー時に実施した。

   | スロット | Runtime Export | 版 | modelId |
   |---|---|---:|---|
   | tracking-default | second-rigging-6-sol/runtime-export | 2242 | self-r2242 |
   | autonomous-default | astra-chan/exports/astra-chan-runtime | 844 | chappy-r844 |

2. **本人の 2D 処理**　`apps/runtime-player/src/main/input-session-state.ts` の解析・正規化と `model-mapping-bridge-handlers.ts` の `createRuntimeParameterFrame` を使用する。tracking-default の有効な校正のハッシュが一致した。モデル識別子に対応する保存済み割当を別途読み出し、警告 0 件、復元済み、有効 18 / 18、解決後の割当ハッシュ一致、母音推定有効を確認した。手動の中立姿勢は記録がないため `sessionNeutral: null`。身体追従と母音推定は各々 1 回初期化して区間をまたいで保持する。
3. **実記録と欠測**　既存の `recordings/1.json` から `7.json` のハッシュ・順序・経過時間を全 5,699 件で照合した。公称 95 秒を休憩なしで連結し、受信時刻の先頭と末尾の差は 94,990.6512 ms。元パケットの `trackingStatus-0` は 1252–1799、1935–1991、2094–2151、4067–4080 の計 677 件。復帰は 1800、1992、2152、4081 で最初は区間境界。追跡できなかった間も受信値を処理し、独自の補間や除外はない。復帰はフラグの変化で判断した。
4. **チャッピーの連続動作**　同梱の `glance-game`（4,270 ms）と `shared-laughter-partner-v1`（5,480 ms）のハッシュを照合した。直接入力 37 項目の既定値から同じ `SpeechMotionPlayback` で 60 Hz、10 秒、両端込み 601 件を生成する。顔の左右角は 113 で約 12.30、ニュートラル再生中の 180（3 秒）で笑いのクリップを開始し、179・180・181 で約 3.39・2.94・2.79 と遷移した。笑いの値は 189 で正になり、210 で約 0.987、305 で最大約 1、600 で 0。最後の顔の左右角は約 −0.175。録音・実会話、自律的な選択、Stage 移動・拡縮は含まない。
5. **安全性と再現性**　`git status -uall` で新規対象は `.gitignore`、`README.md`、`generate.mjs`、`read.mjs`、`inputs.test.mjs`、`sample.json` のみ。生成物の `local/` と元の `recordings/` は `git check-ignore` で除外、`git ls-files` で追跡なしを確認した。生成器は保存先名を英数字・ハイフン・下線に限定し、新規ディレクトリと排他的ファイル作成を使う。既存の記録、モデル、設定への書き込みや配信操作はない。

## 入力契約と照合結果

`readInput` は 0 始まり連番の `frameIndex`、先頭 0 で以後非負の `deltaTimeMs`、有限数の `parameterValues` を検査する。生成器は直接入力対象も確認する。Stage では値を `authoredParameterValues` として渡す。識別子は順に `{ manifest, model }`、`frames`、`config` を `JSON.stringify` した UTF-8 の SHA-256。両列について別途再計算し一致した。先頭のハッシュにテクスチャは含まれない。

| modelId | config.modelSha256 | inputId | settingsId |
|---|---|---|---|
| self-r2242 | `c1d09dcb638271b0a08dd5c5f582c7b88aba55a231006c51576781b3a6591255` | `dbba708e80ccf9c9d3e93966d6da269c2b8e27c3546af30004d15ac186ed8257` | `c5989de61a9de8afc92a42216b13b5c440b4660d0e256e559c9d3e744467986b` |
| chappy-r844 | `90e2fa95f83189973b0b97df3bd2f16fce643e8da6c4eeb033c74e5a5e0872a5` | `84702db50d49e413bbf6d500e3c11ccce61af98fa8d3fcece005ab68f90db36f` | `10d4e88aa874c7b2145b61520272eb194731064d9a1ec117beb0b8857a5ef68d` |

## テスト適合・結果

Node.js 24.19.0 で `node --test experiments/runtime-core-performance/inputs/inputs.test.mjs` を独立実行した。通常は合成入力の読み出し・異常値拒否が 2 / 2 合格、実データ 1 件はスキップ。`$env:CHECK_LOCAL_INPUTS='1'` で 3 / 3 合格。新しい名前で再生成した両ファイルが `local/w0/` とバイト単位で一致し、同名再生成は `EEXIST` で拒否された。フレーム数、追跡の変化、開口・顔向き・笑い、設定と入力のハッシュもテスト対象。

## 裁量判断・残課題

- 全列再生ではフレーム 0 から既定のバリアント・物理で状態を引き継ぐ。A/B 共通の抜粋では各区間ごとに新規インスタンスの `packageLoad` スナップショットから開始し、元のフレーム番号と時間差を保持する。本人は 2600–2619 を準備、2620–2699 を測定、チャッピーは 140–159 を準備、160–239 を測定する。入力生成時の過去の動きは値に反映されるが、区間前の Core の物理状態は復元しない。全列再生の同番号と出力が同じとは限らない。
- 合成 2 フレームは形式確認用。実記録の全受信を処理する今回の条件では、描画負荷に応じた最新入力への集約、無受信、実機の再接続は検証できない。本人の共通抜粋には追跡欠測が含まれず、チャッピーの共通抜粋には笑いへの遷移が含まれる。実機条件は後続 Wave の対象。
- C の範囲で修正を要する差分なし。校正や割当、モデルが変わった場合は別名で生成し、識別子を照合する。
