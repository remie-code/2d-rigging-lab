# 第2回のローカル比較サーバー

実験のルートで Node.js 24 を使用する。[照合結果](../matching/README.md)と前回のローカル動画が必要。第1回のポート4179とは独立している。

```powershell
node --test recall/server/main.test.mjs
node recall/server/main.mjs
```

[比較画面](http://127.0.0.1:43782/)を開く。前面起動時は Ctrl+C で終了する。Windows でバックグラウンド起動する場合、前面起動の代わりに次の手順を使う。停止操作は、このスクリプトの起動コマンドとプロセスが一致した場合だけ可能。

```powershell
./recall/server/background.ps1 start
./recall/server/background.ps1 status
node recall/server/verify.mjs
```

終了時は `./recall/server/background.ps1 stop`。資料はクリップごとに初回の読込結果を保持するため、再生成後は停止してから起動し直す。

## 配信範囲と検証

127.0.0.1 だけで待ち受ける。アセットは画面と再計算モジュールの許可リストに限定。動画は各録画の無音の replay.mp4 に対する単一バイト範囲に対応する。ローカルの他プロセスからはアクセスできるため、画面やポートを外部共有しない。

- `/api/clip/<clipId>` は1本分の照合結果と現在入力。手掛かり、出典対応、現在入力の SHA-256、固定版と日記資料の整合を検査する。
- `/api/cue/<clipId>/<experienceId>` は上位30に一度でも現れた経験の手掛かりと方式ごとの出典位置。BとCが異なる原文を指し得るため、個別に `sourceIndices[方式][index]` を使う。
- `/api/source/<clipId>/<experienceId>/<sourceIndex>` は指定した経験の出典1本文を行ごとに返す。開始・終了行は1始まりで両端を含む。ブラウザからファイルパスは受け取らない。

`verify.mjs` は起動中のサーバーの静的ファイル、3本の現在入力と照合結果、映像の範囲指定、各録画の手掛かりと原文の標本を検査する。全41,400候補の出典と対応する原文抜粋は同じ索引をローカルで再構築して検証する。
