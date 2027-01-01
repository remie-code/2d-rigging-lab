import subprocess as sp,sys,json
from pathlib import Path
for k,c in enumerate(json.loads(Path('clips.js').read_text()[12:])):
 if not Path(str(k)+'/finished').exists():raise RuntimeError('Run Act34.GazeFilm first')
 src=Path(sys.argv[1])/c['name']/'replay.mp4'
 sp.run(['ffmpeg','-loglevel','error','-y','-ss',str(c['offset']),'-t','25','-i',src,'-framerate','30','-i',str(k)+'/%03d.jpg','-filter_complex','[0:v]crop=712:400:124:12,scale=1136:640,setsar=1,fps=30[g];[1:v]scale=524:640:in_range=full:out_range=tv,setsar=1[c];[g][c]hstack=shortest=1,format=yuv420p[v]','-map','[v]','-an','-crf','16','-preset','veryfast','-movflags','+faststart',c['name']+'.mp4'],check=True)
