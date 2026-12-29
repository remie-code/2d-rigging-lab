# 想起実験の埋め込みと生の類似度

実験のルートで実行する。[前回のE5](../../matching/README.md) と [SigLIP 2](../../matching/vision/README.md) のローカルモデル、環境と毎秒の画像特徴量を再利用する。入力は今回の `tmp/recall/past/<clipId>-cues.json` と `tmp/recall/present/<clipId>.inputs.json`。生成物はすべてローカルの `tmp/recall/embedding/` に入り、前回のファイルは読み取りのみ。

```powershell
python -B recall/embedding/test_raw.py
./tmp/vision/venv/Scripts/python.exe -B recall/embedding/diary.py
python -B recall/embedding/semantic.py
python -B recall/embedding/raw.py
```

- `diary.py` は原文Aを本文のSHA256でまとめ、前回と同じSigLIP 2で63トークンずつ処理する。分割後は各ベクトルを正規化して長さで加重し、再度正規化する。原文変更時は再実行する。
- `semantic.py` は現在Ⅰ〜Ⅲをquery、過去A〜Dをpassageとして役割込みのSHA256でまとめる。動的量子化が別の行の影響を受けないよう1文ずつ推論する。512トークンを超えた場合は各片に同じ役割と開始・終了記号を付け、本文トークン数で加重した正規化ベクトルを再度正規化する。入力本文変更時は再実行する。計測ファイル `e5.json` のqueryには逆順対照も含む。
- `raw.py` は各入力に対応する保存ベクトルを使う。A〜Dのどれかが空の経験は共通母集団から外し、`excluded` に記録。経験ごとの最大コサイン類似度とその手掛かりの添字を残す。画像はⅣで選んだ時刻の対を読み、同一の原文断片で後から前を引き、差が最大の断片の前後の値を保存する。同点は元配列の先頭を採用する。各クリップのJSONには入力ファイルとベクトルのSHA256を含める。
- `points[].order` は複数発言があるⅡ・Ⅲについて時刻枠を維持して話者と発言の組を逆順にした対照。通常の入力とのコサイン類似度とA〜Dの各首位の変化を記録する。発言順への感度を見るためだけに用い、通常の採否や得点には使わない。首位の変化だけで流れを理解できたかは判断できない。
