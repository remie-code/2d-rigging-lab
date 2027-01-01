import json,numpy as np
from pathlib import Path
data=json.loads(Path("suite/timing.json").read_text(encoding="utf8"))
keys='x y z gx gy blink joy smile cx cy cz px pz dip hx hy hz shrug asym arm fore spread drift curl think hand reach wry start'.split()
def take(k,words):
 global T,t,d,m,L,X,row
 row=data[k-1]; d=Path('suite/%02d'%k);d.mkdir(exist_ok=True)
 m=np.array(row["mouth"])
 L=len(m);T=L/40;t=np.arange(L)/40; X=np.zeros((L,34))
 assert len(words.split())==len(row['starts'])
 for q,(s,word) in enumerate(zip(row['starts'],words.split())):
  ix=np.where((t>=s-.04)&(t<(row['starts']+[T])[q+1]-.04)&(m>.035))[0]
  if not len(ix):continue
  u=np.interp(t,t[ix],np.linspace(0,len(word)-1,len(ix)))
  for j,c in enumerate(word):
   X[ix,29+'aiueo'.index(c)]+=np.maximum(0,1-np.abs(u[ix]-j))*m[ix]*.89
 for j in range(29,34):X[:,j]=np.convolve(X[:,j],[.21,.58,.21],'same')
def S(a,b):
 u=np.clip((t-a)/(b-a),0,1);return u*u*(3-2*u)
def move(a,b,c,e=None,**kw):
 if e==None:e=c;c=b
 f=S(a,b)-S(c,e)
 for n,v in kw.items(): X[:,keys.index(n)]+=v*f
def gaze(a,b,c,x,y=0,dt=.14):
 move(a,a+dt,b,c,gx=x,gy=y)
def blink(*ts):
 for u in ts:move(u-.085,u,u+.138,blink=1)
def face(a,b,c,e,y=0,x=0,z=0,**kw):
 move(a,b,c,e,x=x,y=y,z=z,**kw)
def body(a,b,c,e,lean=0,yaw=0,roll=0,shift=0,**kw):
 move(a,b,c,e,cx=lean,cy=yaw,cz=roll,px=shift*.001,hx=max(0,lean)*.36,pz=-max(0,lean)*.0034,dip=abs(lean)*.00091,hy=yaw*.25,hz=roll*.31,**kw)
def partner(a,b,c,e,y=32):
 gaze(a,a+.24,a+.61,.46,.25)
 move(a+.19,b,c-.16,e-.29,gx=.31,gy=.27)
 face(a+.09,b,c,e,y,-5)
 body(a+.25,b+.25,c+.08,e+.22,1,y*.41,0,y*.68,drift=-1.5)
def nod(u,v=10,w=.62):
 move(u,u+w*.41,u+w,x=v,gy=.12)
 move(u+.07,u+w*.55,u+w+.13,cx=v*.24,shrug=-.15*v,fore=-2)
def grin(a,b,c,e,amount=.67):
 move(a,b,c,e,smile=amount)
def done():
 for j in [5,6,27,28]: X[:,j]=np.clip(X[:,j],0,1)
 X[:,5]*=1-X[:,6];X[:,7]=np.clip(X[:,7],-.08,.92)
 np.savetxt(d/'score.txt',X,fmt='%.5f')
 (d/'ready').touch()
 print(d,L)
