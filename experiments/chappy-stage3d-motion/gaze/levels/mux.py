import subprocess as sp,json
from pathlib import Path
clips=json.loads(Path('../clips.js').read_text()[12:])
for k in (1,2,0):
 if not Path(str(k)+'D/done').exists():raise RuntimeError(k)
 cmd=['ffmpeg','-loglevel','error','-y']
 for label in 'BCD':cmd+=['-framerate','30','-i',str(k)+label+'/%03d.jpg']
 f=''.join(f'[{i}:v]scale=656:800:in_range=full:out_range=tv,format=yuv420p,setsar=1[v{i}];' for i in range(3))
 f+='[v0][v1][v2]hstack=inputs=3,pad=iw:864:0:64:0x181e29'
 for j,l in enumerate(['B    顔  下 3°     瞳  中央','C    顔  水平     瞳  中央','D    顔  水平     瞳  上 10%']):
  f+=f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{l}':expansion=none:fontsize=25:fontcolor=0xedf2ff:x={328+656*j}-tw/2:y=32-th/2"
  if j:f+=f',drawbox=x={j*656-1}:y=0:w=2:h=864:color=0x9296a4:t=fill'
 sp.run(cmd+['-filter_complex',f,'-threads','6','-crf','15','-preset','veryfast','-movflags','+faststart',clips[k]['name']+'.mp4'],check=True)
