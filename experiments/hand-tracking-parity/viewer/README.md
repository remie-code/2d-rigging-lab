# アバターの同期比較

専用 worktree のルートから実行する。既存の実験用 Python、Tk、Pillow、PowerShell 7 を使う。試行 ID は比較生成担当が確定した小文字16進32桁に置き換える。自動で別の試行を開くことはない。

~~~powershell
$p = 'C:/workspace/remie/private/hand-tracking/B/gpu/venv/Scripts/python.exe'
$run = '<試行 ID>'
& $p -B experiments/hand-tracking-parity/viewer/compare.py $run
~~~

左は実験版、右は製品版。最初は「指の形」の先頭で停止する。上段で8区間を切り替えると、その区間の先頭に戻る。再生中は速度を 0.25、0.5、1、2 倍から選べる。スライダーをクリックまたはドラッグすると停止し、指定コマを左右同時に表示する。スペースは再生・一時停止、左右キーは1コマ送り・戻し、Home は先頭。末尾では停止し、再生すると先頭から始まる。

時刻は先頭を 0 秒として 60 Hz 換算。画面のコマ番号は1始まりなので、1 コマ目は 00000000.png に対応する。通常再生では実時間に合わせて左右そろってコマが飛ぶ場合がある。細かい差は一時停止してコマ送りで見る。表示速度は製品の推定・描画の性能指標に使わない。

## 入力と検査

外部専用領域 C:/workspace/remie/private/hand-tracking/product/D の w1-inputs.json、指定した試行内の comparison.json、各区間の left・right のアバター PNG のみを読む。起動時に所有者と ACL、再解析ポイント、8区間の描画数、左右の連番と 960×540 のヘッダーを確認する。画像の復号に失敗した場合も再生を中止する。描画時刻の一致は生成側で確認し、表示は同じフレーム番号の組だけを扱う。実写・顔入力・UDP・カメラ・ネットワークは使用しない。

~~~powershell
& $p -B experiments/hand-tracking-parity/viewer/test_compare.py -v
& $p -B experiments/hand-tracking-parity/viewer/compare.py $run --check
~~~

最初のコマンドは合成のみで台帳・欠番・寸法・左右の同期と操作を検査する。次のコマンドは実際の試行を非表示で開き、全区間の先頭・中間・末尾を復号・描画して「指の形」を半速で短く再生する。全 PNG の復号と動きの目視評価はこの検査に含まない。
