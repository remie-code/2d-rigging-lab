using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static void StillPose(float t,float[] v){
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.09f,a,a+.145f);
  float r=0f,b=.45f*r,px=-.009f+.002f*r,pz=-.005f,dip=.005f;
  float hy=-1,hz=0,hx=0,cx=3+b,cy=-3,cz=-1+.3f*r;
  float x=5+b,y=-6+.5f*r,z=-2-b,gx=-.1f,gy=-.23f,blink=0,joy=0,smile=.08f,a=0,o=0;
  float shrug=.3f*r,asym=0,arm=0,fore=0,spread=0,drift=0,curl=0,think=0,hand=0,reach=0;


  x+=v[0];
  y+=v[1];
  z+=v[2];
  gx+=v[3];
  gy+=v[4];
  blink+=v[5];
  joy+=v[6];
  smile+=v[7];
  cx+=v[8];
  cy+=v[9];
  cz+=v[10];
  px+=v[11];
  pz+=v[12];
  dip+=v[13];
  hx+=v[14];
  hy+=v[15];
  hz+=v[16];
  shrug+=v[17];
  asym+=v[18];
  arm+=v[19];
  fore+=v[20];
  spread+=v[21];
  drift+=v[22];
  curl+=v[23];
  think+=v[24];
  hand+=v[25];
  reach+=v[26];
  void Shape(string name,float val){binding.Renderers[name.StartsWith("Ink")?"Ink":"Portrait"].SetBlendShapeWeight(binding.Shapes[name],100*Clamp01(val));}
  float open=1-Clamp01(blink+joy);
  Shape("GazeLeft",-gx*open);Shape("GazeRight",gx*open);Shape("GazeUp",gy*open);Shape("GazeDown",-gy*open);
  Shape("Blink",blink);Shape("EyeSmile",joy);Shape("MouthSmile",smile);Shape("Mouth_A",a);Shape("Ink_A",a);Shape("Mouth_O",o);Shape("Ink_O",o);
  rig["Hips"].position=pos["Hips"]+new V(px,-dip,pz);
  Bone("Hips",Q.Euler(hx,hy,hz));
  Bone("Spine",Q.Euler(cx*.54f+hx*.32f,cy*.56f,cz*.48f));
  var torso=Q.Euler(cx,cy,cz);Bone("Chest",torso);
  var face=Q.Euler(x,y,z);Bone("Neck",Q.Slerp(torso,face,.43f));Bone("Head",face);
  foreach(int sign in new[]{-1,1}){
   string side=sign==1?".R":".L";Plant(side,hy);
   float m=sign==1?think:0,j=sign==1?hand:0,q=sign==1?reach:0;
   Bone("Shoulder"+side,torso*Q.Euler(0,-14*m,sign*(shrug+sign*asym)));
   float turn=cy*.8f,sl=sign*drift;
   Bone("UpperArm"+side,Q.Slerp(Q.Euler(arm+sl+.3f*r,turn,sign*(-5.3f+spread)+drift),Q.Euler(-47,-10,-23),m)*Q.Euler(-5*q,0,4*q));
   Bone("LowerArm"+side,Q.Slerp(Q.Euler(-5+fore+sl,turn-sign*spread*1.85f,sign*(-8+spread*.8f)+1.65f*drift),Q.Euler(-158,-10,-42),m)*Q.Euler(-37*m-40*q,0,-4*q));
   Bone("Hand"+side,Q.Slerp(Q.Euler(-6+fore*1.1f+sl,turn-sign*spread*2.5f,sign*(-12+spread*.88f)+2*drift),Q.Euler(-154,-12,-45),j)*Q.Euler(-45*j-35*q,0,0));
   int index=0;
   foreach(string digit in new[]{"Index","Middle","Ring","Little"}){
    float bend=5+index*2.1f+r+curl+(index==0?10:18+3*index)*j;
    for(int joint=1;joint<=3;joint++){
     string n=digit+joint+side;var delta=rig[n].parent.rotation*Q.Inverse(rot[rig[n].parent.name]);
     Bone(n,delta*Q.Euler(0,0,-sign*bend*(joint==3?.55f:1)));
    } index++;
   }
  }
 }


 static void Watch(float t,int k){
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.1f,a,a+.15f);
  float[] v=new float[34];
  float first=H(.17f,.35f,2.69f,2.94f),second=H(2.69f,2.94f,4.99f,5.23f);
  float line=H(5,5.23f,8.58f,8.79f),page=H(8.58f,8.79f,11.18f,11.34f);
  float close=H(11.18f,11.34f,14.5f,14.68f),low=H(14.5f,14.68f,18.88f,19.12f);
  float anew=H(18.9f,19.12f,22.1f,22.3f),end=S(t,22.1f,22.3f);
  v[3]=-.27f*first+.17f*P(.6f,1.64f,2.62f)+.27f*second-.19f*line+.14f*P(6,6.82f,7.95f)
        -.33f*page+.29f*close-.18f*low+.18f*H(15.94f,16.09f,17.58f,17.8f)
        -.26f*anew+.2f*end+.21f*H(20,20.22f,21.55f,21.78f)-.26f*S(t,23.83f,24.17f);
  v[4]=.08f*first-.02f*second-.14f*line+.21f*page+.06f*close-.13f*low+.17f*anew-.06f*end;
  v[5]=W(2.75f)+W(8.68f)+W(13.56f)+W(18.97f)+W(19.36f)+W(23.92f);
  float a=H(.39f,1.67f,2.72f,4.06f),b=H(2.91f,4.31f,5.24f,6.99f),c=H(4.82f,6.41f,8.54f,9.83f);
  float d=H(8.89f,9.86f,11.14f,12.53f),e=H(11.4f,12.72f,14.71f,16.51f);
  float f=H(14.69f,16.32f,18.88f,20.51f),g=H(19.11f,20.74f,22.21f,23.6f),h=S(t,22.31f,24.13f);
  v[0]=1.1f*a+2*b+3.4f*c-2.7f*d+1.2f*e+3*f-2*g+1.34f*h;
  v[1]=-3*a+3.3f*b-2.2f*c-3*d+3.8f*e-1.7f*f-2*g+1.8f*h;
  v[2]=2.7f*a-1.4f*b+1*c-1.8f*d+2*e+.8f*f-1.7f*g-.6f*h;
  v[7]=-.055f*H(2.1f,5.21f,16.32f,20)+.04f*P(19.66f,21.81f,25.12f);
  float dip=P(13.32f,13.68f,14.53f);
  v[0]+=5.2f*dip;v[8]=1.3f*P(13.41f,13.82f,14.77f);v[4]+=.11f*dip;
  float settle=S(t,1.18f,4.22f),shift=S(t,17.89f,20.86f);
  v[11]=.012f*settle-.016f*shift;v[10]=1.4f*settle-1.54f*shift;v[16]=1.13f*settle-1.3f*shift;
  v[8]+=1.47f*c-.72f*d+1.5f*f;v[9]=-1*a+1.47f*b-1.53f*d+1.4f*e;
  v[17]=-.87f*P(2.45f,3.72f,5.94f);v[18]=-1.42f*settle+1.62f*shift;v[20]=-2*settle;
  if(k==1){
   float forward=S(t,1.83f,4.61f),ease=S(t,17.81f,20.89f);
   v[0]+=3.11f*forward-1.2f*ease;v[1]+=5*forward-3*ease;v[2]+=4*forward-6*ease;
   v[8]+=12.5f*forward-3.8f*ease;v[9]+=5*forward-3*ease;v[10]+=1.8f*forward-3*ease;
   v[11]+=.014f*forward-.009f*ease;v[12]=-.046f*forward+.012f*ease;
   v[13]=.011f*forward-.003f*ease;v[14]=5*forward-2*ease;
   v[17]+=1.9f*forward-1*ease;v[19]=-4*forward;v[20]-=7*forward;v[21]=2*forward;v[4]+=.12f*forward;
  }
  if(k==2){
   float rest=S(t,1.65f,4.44f),up=S(t,2.24f,4.05f);
   v[0]-=2.9f*rest;v[1]-=12*rest;v[2]-=7*rest;v[3]+=.28f*rest;v[4]+=.19f*rest;
   v[8]+=1.7f*rest;v[9]-=6.8f*rest;v[10]-=5.2f*rest;
   v[11]-=.059f*rest;v[12]=-.012f*rest;v[13]=.006f*rest;v[16]-=4.87f*rest;
   v[18]+=5.8f*rest;v[22]=-2*rest;v[24]=up;v[25]=S(t,2.41f,4.18f);v[26]=P(2.18f,2.92f,4.08f);
  }
  StillPose(t,v);
 }
 static System.Collections.IEnumerator StayShots(){
  var score=System.Array.ConvertAll(File.ReadAllLines(Out+"/suite/19/score.txt"),l=>System.Array.ConvertAll(l.Split(' '),x=>float.Parse(x,System.Globalization.CultureInfo.InvariantCulture)));
  for(int k=0;k<3;k++){
   string root=Out+"/stay/"+("ABC"[k])+"/";Directory.CreateDirectory(root);
   Start();slip=0;var swing=new SwingDriver(binding,model.motion.swings);
   cam.backgroundColor=new Color(.906f,.898f,.922f,1);
   var held=new Act(t=>Watch(t,k),4.5f,1,2,90,1,k==2);
   var laugh=new Act(t=>{
    var row=score[Clamp(RoundToInt(t*40),0,score.Length-1)];StillPose(t,row);
    for(int j=0;j<5;j++)foreach(string key in new[]{"Ink","Mouth"}){
     string name=key+"_"+"AIUEO"[j];
     binding.Renderers[key=="Ink"?"Ink":"Portrait"].SetBlendShapeWeight(binding.Shapes[name],100*row[29+j]);
    }
   },0,.86f,3.25f,.16f,1.22f);
   Link contact=null,join=null;
   for(int i=-30;i<960;i++){
    float t=i/30f;
    if(i<=135||k!=2&&i<=780)Watch(t,k);
    if(i==135&&k==2)contact=new Link(held,held);
    if(i>=135&&i<=780&&k==2)contact.Tick(t-4.5f);
    if(i==780)join=new Link(held,laugh);
    if(i>=780)join.Tick(t-26);
    swing.Apply(1f/30);
    if(i<0)continue;
    if(i%4==0)yield return null;
    string stem=root+i.ToString("D3");
    Photo(stem+"p.jpg",0,1.323f,.914f,832,880);
    Photo(stem+"q.jpg",47,1.22f,1.25f,664,880);
   }
   FlushLib(0);File.WriteAllText(root+"done","feet "+slip+" grip "+contact?.miss+" release "+join.miss);
  }
 }
 public static void StayFilm(){
  var seq=StayShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
