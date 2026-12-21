# Wave 2A　2Dリップシンクの独立レビュー

2026-12-21、Review-Sylph、ループ1。**合格。要是正なし。** [実装計画](../../orchestration/facial-response-plan.md)・[採用条件](../../../architecture/facial-response-decisions.md)・[Wave 1の受け渡し](w1.md)に沿って、推定器・橋渡し・パラメーター変換と試験・比較基準の計8ファイルを確認した。

## 設計との照合

- `vowel-lipsync-estimator.ts` の8成分、欠けた側を0とする左右平均、口角を除いた活動量、口角を含む各見本との距離を `FaceResponse.cs` の `Mouth` と照合。活動量0.055〜0.175での立ち上がり、距離差を0.085で割る混合、口角0.25〜0.65と下唇0.18〜0.70の積で「あ」0.35「い」0.55へ寄せる順序が一致する。各母音を33msで補間して合計を開口とする。
- `runtime-parameter-frame.ts` は現行の校正があれば見本に使い、退避分だけなら既定値を使う。母音別強度は補間後に一度だけ適用し、合計を元の開口へ正規化する。強度を全て0にすると母音は0のまま、開口は補正前の合計を維持する。開口スロット固有の強度・反転は `headless-slot-resolver.ts` で従来どおり適用。母音OFF・非対応時は顎の校正を使い母音キーを送らない。
- `runtime-player-stage.ts` が生成した状態を `input-subsystem.ts` → `model-mapping-bridge-handlers.ts` → `createRuntimeParameterFrame` へ渡す。観測ごとに推定は最大1回。古い非同期要求を状態更新前に破棄し、同時刻の再送や鏡像変更で補間を重ねない。モデル変更・明示クリア・入力リセット・プロファイル変更や欠落・母音ON/OFFでは履歴をリセットする。橋渡し試験で連続受信、OFFからの復帰、プロファイル欠落後の復帰、明示クリア、別モデルの初回値を確認した。
- 初回は1/60秒、以後は受信時刻差を使う。`trackingStatus=0` の受信中は80ms保持後に時定数140msで減衰し、復帰時は120msかけて時定数を通常値へ戻す。省略する旧送信元は追跡中と扱う。完全無受信中は従来どおり出力を保持し、`input-bridge-handlers.ts` が1秒超でUIに stale を通知する。次の有効受信時の間隔が100ms超なら、`StageMotion.cs` 同様に最後の1/60秒を残して空白を追跡喪失として処理する。
- `runtime-parameter-frame.test.ts` の笑顔入力で左右のまぶたと口角がON/OFFで一致。`runtime-parameter-frame-equivalence.golden.json` の差分は母音ONの「あ」と強度調整した「い」の開口・母音だけで、計11値。自律発話は `input-subsystem.ts` で別の生成経路を使い、共通の変換処理にも差分がない。

## 独立実行

専用ツリー直下で `$env:PLAYER_LIP_REPLAY_DIR=(Resolve-Path ../remie-lip-abc/dynamics-pendulum).Path` として実行。下表のVitest共通部分は `node node_modules/vitest/vitest.mjs run --root apps/runtime-player -c vitest.config.ts`。重複分は合算しない。

| コマンドまたはVitest対象 | 結果 |
|---|---|
| `src/main/controllers/tracking/vowel-lipsync-estimator.test.ts src/main/models/two-d/mapping/runtime-parameter-frame src/main/models/two-d/mapping/model-mapping-bridge-handlers.test.ts src/main/role-composition/input-subsystem.test.ts` | 5ファイル101件合格。実測比較を含む |
| `src/main/controllers/tracking/vowel-lipsync-estimator.test.ts src/main/controllers/tracking/input-profiles/input-profile-vowel-references.test.ts src/main/controllers/tracking/input-bridge-handlers.test.ts src/main/controllers/tracking/input-session-state.test.ts src/main/models/two-d/mapping src/main/role-composition/input-subsystem.test.ts src/main/controllers/autonomous` | 49ファイル518件中513件合格。外部モデル2件を省略。自律発話の保存関連3件が失敗し、うち1件はEPERM。実装担当の権限付き再実行で3件とも合格 |
| `node node_modules/typescript/bin/tsc --noEmit -p apps/runtime-player/tsconfig.json` | 終了コード0 |
| `git diff --check -- apps/runtime-player/src/main/controllers/tracking/vowel-lipsync-estimator* apps/runtime-player/src/main/models/two-d/mapping/model-mapping-bridge-handlers* apps/runtime-player/src/main/models/two-d/mapping/runtime-parameter-frame*` | 改行形式の予告のみ。空白エラーなし |

試作の `input.csv` の時刻を使い、区間の境界で履歴をリセットした。`samples.csv` の同一区間・同時刻840件に対し、最大絶対誤差を百万分の一単位で切り上げて示す。Unity単精度の時刻差と小数6桁への丸めを含む試験許容差3×10⁻⁵を全て下回った。

| 出力 | 開口 | あ | い | う | え | お |
|---|---:|---:|---:|---:|---:|---:|
| 最大絶対誤差の上限（×10⁻⁶） | 4.586 | 0.620 | 1.673 | 0.508 | 2.193 | 0.929 |

実装担当からの全体試験報告では、権限付き実行の初回に `reference-driver-sustained-drive` の1件が失敗し、対象を含む直列76件は合格。最終的に上記の `PLAYER_LIP_REPLAY_DIR` と `STAGE3D_REQUIRE_RECORDINGS=1` を設定し、`node node_modules/vitest/vitest.mjs run --root apps/runtime-player -c vitest.config.ts --maxWorkers=3 --minWorkers=1` で207ファイル1895件合格。`NEUTRAL_MOTION_MODEL_JSON` を要する自律系2件を省略した。

## 裁量と残課題

同時刻の強度変更は即時反映し、補間の履歴自体を変えない。受信時刻は `input-session-state.ts` の既存の `Date.now()` に由来する。過去時刻の入力を無視するため、OS時計を大幅に戻すと前の時刻に追いつくか履歴がリセットされるまで口の補間が進まない。録測の比較は2D変換関数から出力値まで。実際の受信間隔や描画、2D→3D→2Dの往復と出力はWave 3、普段の操作での確認は本人に残す。
