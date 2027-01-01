import json,numpy as np
from pathlib import Path
clips=[]
for k,(name,offset,start) in enumerate([('arknights',24,324.),('elden',94,3804.),('endfield',198,898.)]):
 a=np.array(json.loads(Path(str(k)+'/scores.json').read_text()))
 if a.shape!=(250,144) or not np.isfinite(a).all(): raise ValueError(name)
 Y,X=np.indices((9,16));xy=np.stack([(X.ravel()+.5)/16,(Y.ravel()+.5)/9],1)
 events=[];last=-12;point=np.array([.5,.5]);target=point.copy();eyes=np.zeros(2);head=eyes.copy();values=[]
 for i in range(750):
  if i%3==0:
   j=i//3;w=a[j];peak=w.max();idx=w.argmax()
   near=((abs(xy-xy[idx])*[16,9])<=1.1).all(1)
   if peak>=4 and j-last>=8 and (w>3).sum()<52 and (j-last>=16 or peak>=8) and (np.linalg.norm(xy[idx]-point)>.16 or j-last>=21):
    point=np.average(xy[near],weights=w[near].clip(0)**2,axis=0);last=j
    events.append([j/10,*point,round(peak,1)])
  age=i/30-last/10
  if age>=.16:
   target=(point-.5)*2*np.clip(1-(age-1.1)/1.6,0,1)
  eyes+=(target-eyes)*(.58 if age<.36 else .15)
  head+=(target-head)*(.075 if age>.34 else .008)
  strength=[.22,1,.68][k]
  values.append([.28-.79*eyes[0]+.11*head[0],-.14-.74*eyes[1]+.10*head[1],6*head[1]*strength, [0,10,9][k]-8*head[0]*strength])
 np.savetxt(str(k)+'/data.txt',values,fmt='%.5f')
 print(name,len(events))
 clips.append(dict(name=name,start=start,offset=offset,events=events))
Path('clips.js').write_text('const clips='+json.dumps(clips))
