import subprocess as sp
from pathlib import Path
labels=['A   視線と首','B   重心移動','C   顎に手を添える','D   上体もよく動く']
if not Path('D/done').exists(): raise RuntimeError('Capture first')
for key,file in [('p','front'),('q','side')]:
 cmd=['ffmpeg','-loglevel','error','-y']
 for k in 'ABCD':cmd+=['-framerate','30','-i',k+'/%03d'+key+'.jpg']
 f=''.join(f'[{j}:v]'+('crop=452:532:190:68,' if key=='p' else 'crop=664:782:0:22,')+f'scale=544:640:in_range=full:out_range=tv,format=yuv420p,setsar=1[v{j}];' for j in range(4))
 f+='[v0][v1][v2][v3]hstack=inputs=4,pad=iw:ih+64:0:64:0x191d28'
 for j,l in enumerate(labels):
  f+=f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{l}':fontsize=23:fontcolor=0xedf2ff:x={272+544*j}-tw/2:y=32-th/2"
  if j:f+=f',drawbox=x={j*544-1}:y=64:w=2:h=640:color=0xb6b6c3:t=fill'
 sp.run(cmd+['-filter_complex',f,'-an','-c:v','libx264','-crf','15','-preset','veryfast','-movflags','+faststart',file+'.mp4'],check=True)
 print(file,flush=True)
page=Path('index.html')
text=page.read_text(encoding='utf8').replace('<nav class="no-paper">','<nav>')
if not Path('paper.mp4').exists():
 page.write_text(text.replace('<nav>','<nav class="no-paper">'),encoding='utf8')
 print('Skipped optional 2D pairs (paper.mp4 missing)')
 raise SystemExit(0)
page.write_text(text,encoding='utf8')
for i,c in enumerate('ABCD'):
 sp.run(['ffmpeg','-loglevel','error','-y','-i','paper.mp4','-i','front.mp4','-filter_complex',f"[0:v]setsar=1,pad=544:704:0:64:0x191d28,drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='2D   画面を読む':fontsize=23:fontcolor=0x95ebd9:x=272-tw/2:y=32-th/2[a];[1:v]crop=544:704:{544*i}:0[b];[a][b]hstack,drawbox=x=543:y=64:w=2:h=640:color=0xb6b6c3:t=fill,format=yuv420p",'-an','-c:v','libx264','-crf','15','-preset','veryfast','-movflags','+faststart',c+'.mp4'],check=True)
