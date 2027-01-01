using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static void DeflatePose(float t,int k){
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.09f,a,a+.145f);
  float r=Sin(PI*.5f*t),b=.45f*r,px=-.009f+.002f*r,pz=-.005f,dip=.005f;
  float hy=-1,hz=0,hx=0,cx=3+b,cy=-3,cz=-1+.3f*r;
  float x=5+b,y=-6+.5f*r,z=-2-b,gx=-.1f,gy=-.23f,blink=W(.66f)+W(6.92f),joy=0,smile=.08f,a=0,o=0;
  float shrug=.3f*r,asym=0,arm=0,fore=0,spread=0,drift=0,curl=0,think=0,hand=0,reach=0;

  float gather=H(.28f,1.09f,2.58f,3.02f),hold=H(1.66f,2.22f,2.61f,2.97f);
  float fall=H(2.65f,3.14f,3.40f,5.28f),weight=H(2.69f,3.56f,4.5f,7.48f);
  float chin=H(2.8f,3.23f,3.38f,4.26f),glance=H(3.38f,3.54f,5.26f,5.49f),glancing=H(3.49f,4.18f,5.41f,6.57f);
  float tail=H(3.03f,3.64f,4.71f,6.99f),recover=P(4.11f,4.72f,5.43f);
  blink=W(1.53f)+H(2.78f,2.89f,3.02f,3.24f)+W(5.52f);
  gx+=-.27f*P(.05f,.21f,.94f)+.16f*hold+.56f*glance-.35f*glancing;
  gy+=.11f*hold+.18f*chin+.30f*glance-.11f*glancing-.13f*P(5.38f,5.7f,6.33f);
  x+=-4*gather-2*hold+14*chin+4*tail-5*glancing+2*recover+3*P(5.41f,5.83f,6.74f);
  y+=-6*P(.17f,.76f,1.62f)+6*hold+29*glancing-3*chin;
  z+=-3*gather+12*tail+3*chin-2*recover;
  smile+=.11f*gather+.46f*tail+.16f*glancing;
  cx+=-3*gather-1.6f*hold+11*fall+2*weight-2*recover;
  cy+=2*hold+10*H(3.63f,4.48f,5.5f,6.95f);cz+=-1*gather+5*weight;
  px+=.036f*weight;pz-=.026f*fall+.009f*weight;dip+=.016f*fall+.004f*weight;
  hx=4*fall;hy+=3*weight;hz=2*weight;
  shrug+=3*gather+3.2f*hold-6.6f*H(2.58f,2.96f,3.11f,4.68f)-1.6f*weight;
  asym=1.8f*gather-3.6f*tail;
  float lag=P(2.79f,3.27f,3.89f)-.49f*P(3.27f,3.9f,4.65f)+.23f*P(3.9f,4.6f,5.38f);
  arm=-4*gather-3*hold-6*lag-2*weight;fore=-10*gather-6*hold-9*lag-3*weight;
  spread=2.2f*gather+1.2f*lag;drift=-2*gather+2*lag;curl=4*gather-2*fall;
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

 static System.Collections.IEnumerator Roll49(){
  Start();var swing=new SwingDriver(binding,model.motion.swings);
  var exp=ExpressionDriver.Create(binding);
  var env=File.ReadAllLines(Out+"/take49/lips.txt");
  cam.backgroundColor=new Color(.906f,.898f,.922f,1);
  for(int i=-48;i<284;i++){
   float t=i/40f; DeflatePose(t,i);
   if(i==32)exp.Response.Set(0,.29f,.62f);
   if(i==72)exp.Response.Set(0,.17f,.5f);
   if(i==106)exp.Response.Set(0,.99f,.56f);
   if(i==156)exp.Response.Set(0,.68f,.94f);
   if(i==200)exp.Response.Set(0,0,1.55f);
   string[] lips=env[Max(0,i)].Split(' ');
   for(int j=0;j<5;j++)foreach(string key in new[]{"Ink","Mouth"}){
    string n=key+"_"+"AIUEO"[j];
    binding.Renderers[key=="Ink"?"Ink":"Portrait"].SetBlendShapeWeight(binding.Shapes[n],100*float.Parse(lips[j],System.Globalization.CultureInfo.InvariantCulture));
   }
   exp.Apply(.025f);swing.Apply(.025f);
   if(i<0)continue;
   yield return null;
   string stem=Out+"/take49/"+i.ToString("D3");
   Shot(stem+"p.jpg",0,1.323f,.914f,832,880);
   Shot(stem+"q.jpg",43,1.28f,1.04f,832,880);
   Shot(stem+"s.jpg",90,1.25f,1.1f,832,880);
   Shot(stem+"f.jpg",0,.846f,1.87f,576,1008);
  }
  Debug.Log("feet mm "+slip*1000);
 }
 public static void Deflated(){
  var seq=Roll49();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
