from pathlib import Path
import json,numpy as np
import sys
assets=Path(sys.argv[1])
out=Path('neutral').resolve()
def asset(n):return json.loads((assets/(n+'.json')).read_text(encoding='utf8'))['clip']
read=asset('screen-read');line=asset('follow-line')
def val(points,t):
 a,b=zip(*points);return float(np.interp(t*1000,a,b))
frames=[]
for i in range(720):
 t=i/30
 v={k:val(pts,t) for k,pts in read['tracks'].items()}
 for s in [7.12,13.58,18.85]:
  if s<=t<s+3.23:
   for k,pts in line['tracks'].items():v[k]+=val(pts,t-s)
 o=1-max(float(np.interp(t,[x-.092,x,x+.153],[0,1,0])) for x in [2.61,7.21,11.23,15.92,17.29,21.14])
 v.update(param_eye_left_open=o,param_eye_right_open=o,param_brow_right_y=0,param_brow_left_y=0,param_mouth_open=0)
 breath=np.sin(1.47*t+.36*np.sin(.88*t))
 v['param_body_angle_z']+=.31*breath
 frames.append([dict(values=v,y=val(read['stage']['y'],t)+1.1*breath,z=val(read['stage']['scale'],t))])
(out/'paper.jobs.json').write_text(json.dumps([dict(id=1,frames=frames)]))
