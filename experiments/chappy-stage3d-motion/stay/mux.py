import subprocess as sp
from pathlib import Path
labels=['A   腕を下ろす','B   前に寄る','C   顎に手を添える']
if not Path('C/done').exists(): raise RuntimeError('Capture first')
for key,file in [('p','front'),('q','side')]:
 cmd=['ffmpeg','-loglevel','error','-y']
 for k in 'ABC':cmd+=['-framerate','30','-i',k+'/%03d'+key+'.jpg']
 if Path('../suite/19/ref.mp4').is_file():
  cmd+=['-i','../suite/19/ref.mp4']
 else:
  print('No speech reference for 19, rendering silence')
  cmd+=['-f','lavfi','-i','anullsrc=sample_rate=48000:channel_layout=mono']
 f=''.join(f'[{j}:v]'+('crop=452:532:190:68,' if key=='p' else 'crop=664:782:0:22,')+f'scale=544:640:in_range=full:out_range=tv,format=yuv420p,setsar=1[v{j}];' for j in range(3))
 f+='[v0][v1][v2]hstack=inputs=3,pad=iw:ih+64:0:64:0x191d28'
 for j,l in enumerate(labels):
  f+=f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{l}':fontsize=23:fontcolor=0xedf2ff:x={272+544*j}-tw/2:y=32-th/2"
  if j:f+=f',drawbox=x={j*544-1}:y=64:w=2:h=640:color=0xb6b6c3:t=fill'
 f+='[v];[3:a]adelay=26000:all=1,apad,atrim=duration=32[a]'
 sp.run(cmd+['-filter_complex',f,'-map','[v]','-map','[a]','-c:a','aac','-b:a','128k','-c:v','libx264','-crf','15','-preset','veryfast','-movflags','+faststart',file+'.mp4'],check=True)
 print(file,flush=True)
sp.run(['ffmpeg','-y','-v','error','-ss','23.5','-i','front.mp4','-c:v','libx264','-crf','15','-preset','fast','-c:a','aac','-movflags','+faststart','laugh.mp4'],check=True)
