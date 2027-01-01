from pathlib import Path
import json
data=json.loads(Path('suite/timing.json').read_text(encoding='utf8'))
cs="""0.92 聞き耳
1.21 結果を待つ
1.26 相方をチラ見
1.2 返事を待つ
0.35 ほっとする
0.22 息を吐く
1.24 届いた
1.32 出てくるかな
1.46 話の続き
0.88 身を寄せる
2.65 仕掛けを追う
0.05 うん
2.07 階段の先
2.24 隙間をのぞく
2.3 もう一度見比べる
3.11 箱に目を戻す
1.03 どこにあった？
2.19 ひと息
2.28 笑いがうつる
2.38 思い出し笑い
1.68 僕もうれしい
0.02 やった！
0.79 僕だった
1.69 得意げに
2.85 お礼
1.1 見守る
1.31 笑顔がうつる
1.61 じんとくる
0.48 きれい！
1.15 好機
2.05 勝利の余韻
1.05 笑顔がこぼれる
2.12 二度目の共感
0.02 身を引く
1.59 気づく
0.12 視線で追う
0.27 のぞき込む
1.21 驚きから笑みへ
0.46 数え直す
0.65 相方に知らせる
0.34 前脚に注目
1.93 視線を移す
0.28 それでいこう
0.86 出なかった
0.26 顎に手を添える
0.8 戸惑い
0.25 首を振る
2.08 相方に共感
2.35 肩が落ちる
3.04 笑いをこらえる
1.02 視線をそらす
3.11 提案に移る""".splitlines()
assert len(cs)==len(data)==52
out=[]
for c,r in zip(cs,data):
 i=r['id'];d={k:r[k] for k in ('id','group','title','lines')}
 t,n=c.split();d.update(cue=[float(t),n],path=f'../take{i}' if 47<=i<=50 else f'{i:02}')
 out.append(d)
Path('suite/index.html').write_text(Path('suite/template.html').read_text(encoding='utf8').replace('DATA_HERE',json.dumps(out,ensure_ascii=False)),encoding='utf8')
print(sum(r['duration'] for r in data)/1000)
