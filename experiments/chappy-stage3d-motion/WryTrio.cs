using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static void WryPose(float t,int k){
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.09f,a,a+.145f);
  float r=Sin(PI*.5f*t),b=.45f*r,px=-.009f+.002f*r,pz=-.005f,dip=.005f;
  float hy=-1,hz=0,hx=0,cx=3+b,cy=-3,cz=-1+.3f*r;
  float x=5+b,y=-6+.5f*r,z=-2-b,gx=-.1f,gy=-.23f,blink=W(.66f)+W(6.92f),joy=0,smile=.08f,a=0,o=0;
  float shrug=.3f*r,asym=0,arm=0,fore=0,spread=0,drift=0,curl=0,think=0,hand=0,reach=0;


  if(k==47){
   float check=P(.04f,.35f,.73f),no=P(.45f,.91f,1.37f)-.88f*P(.91f,1.37f,1.86f)+.51f*P(1.37f,1.86f,2.53f);
   float tired=H(.41f,1.25f,2.18f,3.13f),sideways=H(2.37f,3.06f,4.55f,5.99f);
   float again=P(2.92f,3.37f,3.83f),exhale=H(3.67f,4.25f,4.47f,5.71f);
   float lift=P(.2f,.63f,1.38f)+.8f*P(2.5f,3.26f,4.11f);
   blink=H(.66f,.78f,1.19f,1.44f)+W(2.45f)+W(4.06f)+W(6.22f);
   gx+=-.27f*check-.24f*no+.46f*H(2.28f,2.46f,4.35f,4.64f)-.22f*sideways;
   gy+=.25f*sideways-.11f*tired+.14f*check;
   x+=-6*check+8*tired-6*sideways+6*again+5*exhale;
   y+=-9*check+20*no+24*sideways-5*exhale;
   z+=-5*check-6*tired-3*no+9*sideways+4*exhale;
   smile+=.34f*tired+.46f*sideways+.16f*exhale;
   cx+=-3*lift+4*tired+4*exhale;cy+=2.3f*no+8*H(2.6f,3.33f,4.75f,6.37f);
   cz+=-3*tired+3.5f*sideways;
   px+=-.022f*H(.54f,1.62f,2.72f,4.21f)+.015f*exhale;dip+=.005f*tired;
   shrug+=4*lift-2*tired;asym=3*sideways-2*tired;
   arm=-3*lift;fore=-9*lift-4*sideways;spread=3*lift;drift=1.8f*sideways;curl=2*lift;
  }else if(k==48){
   float hit=P(.19f,.52f,1.17f),focus=H(.63f,1.59f,2.04f,2.85f);
   float look=H(2.14f,2.35f,4.79f,5.09f),meet=H(2.23f,2.98f,4.92f,5.95f);
   float lean=H(2.46f,3.36f,4.67f,6.44f),nod=P(3.03f,3.37f,3.94f),echo=P(3.87f,4.19f,4.81f);
   blink=.49f*hit+W(2.34f)+H(3.12f,3.27f,3.38f,3.59f)+W(5.12f);
   gx+=-.23f*focus+.67f*look-.45f*meet;gy+=.32f*look+.14f*nod-.11f*focus;
   y+=-9*focus+34*meet-3*nod;x+=-7*hit+4*focus-6*meet+12*nod+3*echo;
   z+=4*hit+4*focus-10*meet-3*lean+2*nod;smile+=.13f*focus+.37f*lean+.1f*echo;
   cx+=-3*hit+4*focus+5*lean+3*P(3.09f,3.47f,4.16f);
   cy+=-4*focus+15*lean;cz+=1.8f*focus-4*lean;
   hx=3*lean;hy+=4*lean;hz=-1.8f*lean;px+=.031f*lean;pz-=.019f*lean+.013f*focus;dip+=.006f*lean;
   shrug+=4*hit+1.5f*focus-1.9f*nod;asym=2.2f*lean;arm=-4*hit-3*lean;fore=-9*hit-7*lean;
   drift=-2*lean;spread=1.3f*focus;curl=4*hit+2*lean;
  }else{
   float sly=H(.29f,1.21f,1.7f,2.48f),list=H(1.84f,2.64f,3.49f,4.42f);
   float beat=P(1.06f,1.41f,1.81f),peek=H(3.28f,3.91f,5.21f,6.44f);
   float wait=P(3.46f,4.22f,4.69f),hah=P(4.28f,4.71f,5.24f),after=P(5.05f,5.46f,6.39f);
   float tilt=H(4.18f,4.86f,5.67f,7.17f),press=H(2.17f,3.43f,4.08f,4.74f);
   blink=W(1.47f)+W(3.28f)+W(6.16f);
   joy=.92f*H(4.47f,4.64f,4.87f,5.15f);
   gx+=-.23f*sly+.26f*list+.5f*H(3.13f,3.32f,5.36f,5.67f)-.31f*peek;
   gy+=.59f*H(1.65f,1.93f,2.97f,3.27f)+.22f*peek;
   y+=-7*sly+6*list+27*peek-9*hah;x+=3*beat-8*list+2*press-5*wait+11*hah+4*after-3*tilt;
   z+=6*sly-7*list-4*peek+15*tilt;smile+=.19f*sly+.3f*press+.23f*peek+.46f*tilt;
   cx+=3*sly-4*list+6*press-4*wait+9*hah+3*after;cy+=10*H(3.46f,4.23f,5.28f,6.85f);
   cz+=2*sly-3*press+4*tilt;px+=-.021f*list+.028f*tilt;pz-=.019f*press+.023f*hah;dip+=.011f*hah;
   hx+=4*hah;hy+=3*peek;hz+=2*tilt;shrug+=2*beat+4*wait+4*hah+1.7f*after;
   asym=-4*press+3*tilt;arm=-4*press-6*hah;fore=-12*press-10*hah-4*after;spread=2*wait+2*hah;curl=4*press;drift=2*tilt;
  }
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

 static System.Collections.IEnumerator WryShots(){
  foreach(int k in new[]{47,48,50}){slip=0; Start();var swing=new SwingDriver(binding,model.motion.swings);
  var exp=ExpressionDriver.Create(binding);
  var env=File.ReadAllLines(Out+"/take"+k+"/lips.txt");
  cam.backgroundColor=new Color(.906f,.898f,.922f,1);
  for(int i=-48;i<env.Length;i++){
   float t=i/40f; WryPose(t,k);

   void Cue(int frame,float w,float d){if(i==frame)exp.Response.Set(0,w,d);}
   if(k==47){Cue(9,.96f,.65f);Cue(79,.68f,.5f);Cue(110,.92f,.49f);Cue(155,.55f,1);Cue(203,0,1.47f);}
   if(k==48){Cue(8,.75f,.43f);Cue(69,.49f,.6f);Cue(105,.96f,.68f);Cue(158,.64f,.67f);Cue(187,0,1.45f);}
   if(k==50){Cue(65,.34f,.88f);Cue(112,.62f,.61f);Cue(171,.99f,.38f);Cue(202,.72f,.62f);Cue(229,0,1.28f);}
   string[] lips=env[Max(0,i)].Split(' ');
   for(int j=0;j<5;j++)foreach(string key in new[]{"Ink","Mouth"}){
    string n=key+"_"+"AIUEO"[j];
    binding.Renderers[key=="Ink"?"Ink":"Portrait"].SetBlendShapeWeight(binding.Shapes[n],100*float.Parse(lips[j],System.Globalization.CultureInfo.InvariantCulture));
   }
   exp.Apply(.025f);swing.Apply(.025f);
   if(i<0)continue;
   yield return null;
   string stem=Out+"/take"+k+"/"+i.ToString("D3");
   Shot(stem+"p.jpg",0,1.323f,.914f,832,880);
   Shot(stem+"q.jpg",43,1.28f,1.04f,832,880);
   Shot(stem+"s.jpg",90,1.25f,1.1f,832,880);
   Shot(stem+"f.jpg",0,.846f,1.87f,576,1008);
  }
  Debug.Log("feet mm "+slip*1000); }
 }
 public static void WryTrio(){
  var seq=WryShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
