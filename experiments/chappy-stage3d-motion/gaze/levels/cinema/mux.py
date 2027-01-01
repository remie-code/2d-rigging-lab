import subprocess as sp

def compare(baseline, original, movie, prefix):
 for name,w,paths in [('front',656,[baseline+'/%03d.jpg',movie+'/%03d.jpg']),('side',800,[original+'/%03ds.jpg',movie+'/%03ds.jpg'])]:
  cmd=['ffmpeg','-loglevel','error','-y']
  for path in paths:cmd+=['-framerate','30','-i',path]
  f=''.join(f'[{i}:v]scale={w}:800:in_range=full:out_range=tv,format=yuv420p,setsar=1[v{i}];' for i in range(2))
  f+=f'[v0][v1]hstack,pad=iw:864:0:64:0x181e29,drawbox=x={w-1}:y=0:w=2:h=864:color=0x9296a4:t=fill'
  for j,l in enumerate(['前回の C','映画館　／　正面のスクリーン']):
   f+=f",drawtext=fontfile='C\\:/Windows/Fonts/meiryob.ttc':text='{l}':fontsize=25:fontcolor=0xedf2ff:x={w//2+w*j}-tw/2:y=32-th/2"
  sp.run(cmd+['-filter_complex',f,'-threads','6','-crf','15','-preset','veryfast','-movflags','+faststart',prefix+name+'.mp4'],check=True)

compare('../1C','0','1','')
for n in (0,2):
 compare(f'../{n}C',f'others/{n}',f'others/{n+1}',f'others/{n}')
