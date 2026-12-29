using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static void LaughBreath(float t){
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.09f,a,a+.145f);
  float r=Sin(PI*.5f*t),b=.45f*r,px=-.009f+.002f*r,pz=-.005f,dip=.005f;
  float hy=-1,hz=0,hx=0,cx=3+b,cy=-3,cz=-1+.3f*r;
  float x=5+b,y=-6+.5f*r,z=-2-b,gx=-.1f,gy=-.23f,blink=W(.66f)+W(6.92f),joy=0,smile=.08f,a=0,o=0;
  float shrug=.3f*r,asym=0,arm=0,fore=0,spread=0,drift=0,curl=0,think=0,hand=0,reach=0;

  float warmth=H(1.1f,1.86f,5.87f,8.62f),glance=H(1.1f,1.43f,5.99f,6.57f);
  float turn=H(1.29f,2.14f,5.98f,7.38f),sway=H(1.53f,2.84f,6.12f,7.94f);
  float inhale=P(1.39f,2.02f,2.94f),release=P(2.03f,3.45f,5.33f),tail=P(4.39f,5.23f,6.58f);
  float openLaugh=H(1.81f,2.27f,3.53f,4.37f),little=P(4.63f,5.14f,5.73f);
  float laugh=P(2.02f,2.31f,2.63f)+.76f*P(2.54f,2.79f,3.12f)+.54f*P(3.03f,3.25f,3.57f)+.3f*P(3.46f,3.69f,4.03f);
  float lift=P(2.12f,2.39f,2.7f)+.68f*P(2.63f,2.89f,3.18f)+.47f*P(3.14f,3.34f,3.67f)+.24f*P(3.61f,3.82f,4.11f);
  float floatBack=P(3.77f,4.57f,5.51f),linger=P(5.12f,5.91f,7.46f);
  joy=H(1.78f,2.18f,3.83f,4.39f)+H(4.76f,5.03f,5.29f,5.77f);
  smile+=.82f*warmth+.08f*openLaugh;a=.17f*inhale+.39f*openLaugh+.32f*laugh+.34f*little+.08f*floatBack;
  gx+=.38f*glance-.14f*turn;gy+=.26f*glance-.09f*linger;
  x+=-11*inhale+5.6f*P(2.29f,3.58f,4.93f)+1.05f*lift-4*floatBack+3*tail-2*linger;
  y+=17*turn-4*release+2*linger;z+=4.4f*turn+6.1f*release+3*tail-1.3f*linger;
  cx+=-5.4f*inhale+6.2f*release+.53f*lift-1.6f*floatBack+2.8f*tail;
  cy+=8*sway+2*tail;cz+=2*sway+2.6f*release+1.2f*tail;
  px+=.024f*sway-.008f*release;pz-=.026f*release+.009f*tail-.009f*inhale;
  dip+=.009f*release+.002f*tail;hx=3.6f*release+1*tail;hz=1.35f*sway;
  shrug+=4.3f*inhale+2.45f*laugh+1.1f*release+1.85f*little;asym=1.1f*turn-.9f*release;
  arm=-3.1f*inhale-4.3f*release-2*tail;fore=-9*P(1.65f,2.74f,4.61f)-3.2f*release-4*tail;
  drift=2*release-1.4f*floatBack;spread=1.4f*inhale+.7f*lift;curl=4*openLaugh+1.6f*tail;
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
   float armTurn=cy*.8f,sl=sign*drift;
   Bone("UpperArm"+side,Q.Slerp(Q.Euler(arm+sl+.3f*r,armTurn,sign*(-5.3f+spread)+drift),Q.Euler(-47,-10,-23),m)*Q.Euler(-5*q,0,4*q));
   Bone("LowerArm"+side,Q.Slerp(Q.Euler(-5+fore+sl,armTurn-sign*spread*1.85f,sign*(-8+spread*.8f)+1.65f*drift),Q.Euler(-158,-10,-42),m)*Q.Euler(-37*m-40*q,0,-4*q));
   Bone("Hand"+side,Q.Slerp(Q.Euler(-6+fore*1.1f+sl,armTurn-sign*spread*2.5f,sign*(-12+spread*.88f)+2*drift),Q.Euler(-154,-12,-45),j)*Q.Euler(-45*j-35*q,0,0));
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
 public static void Laugh(){
  var seq=LaughShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
 static System.Collections.IEnumerator LaughShots(){
  for(int k=1;k<=3;k++){
   slip=0;Start();var swing=new SwingDriver(binding,model.motion.swings);
   var dir=Out+"/laugh/E"+k;Directory.CreateDirectory(dir);
   for(int i=-36;i<FPS*10;i++){
    float t=i/(float)FPS;
    float TimeAt(float u)=>k==2?u-Clamp(u-1.1f,0,6)/3:u;
    if(k==3)LaughBreath(t);else Gesture(TimeAt(t),4);
    swing.Apply(TimeAt(t)-TimeAt((i-1)/(float)FPS));
    if(i<0 || (k==1 && i<240))continue;
    yield return null;
    string stem=dir+"/"+i.ToString("D3");
    Shot(stem+"p.jpg",0,1.301f,.96f,720,864);
    Shot(stem+"f.jpg",0,.846f,1.87f,576,1008);
    Shot(stem+"s.jpg",65,1.19f,1.28f,720,864);
   }
   Debug.Log("ACT34 "+k+" slip mm "+slip*1000);
  }
 }
}
