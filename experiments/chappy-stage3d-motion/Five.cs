using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static void Gesture(float t,int k){
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.09f,a,a+.145f);
  float r=Sin(PI*.5f*t),b=.45f*r,px=-.009f+.002f*r,pz=-.005f,dip=.005f;
  float hy=-1,hz=0,hx=0,cx=3+b,cy=-3,cz=-1+.3f*r;
  float x=5+b,y=-6+.5f*r,z=-2-b,gx=-.1f,gy=-.23f,blink=W(.66f)+W(6.92f),joy=0,smile=.08f,a=0,o=0;
  float shrug=.3f*r,asym=0,arm=0,fore=0,spread=0,drift=0,curl=0,think=0,hand=0,reach=0;
  switch(k){
   case 0:{
    float look=H(1.06f,1.23f,5.1f,5.36f),tilt=H(1.39f,2.32f,5.41f,6.61f),body=H(1.63f,2.63f,5.62f,6.94f);
    float more=P(2.97f,3.87f,5.37f),kick=P(1.8f,2.35f,3.11f),weight=H(1.86f,2.91f,5.95f,7.36f);
    gx+=.46f*look-.23f*tilt;gy+=.27f*look;blink+=W(1.43f)+W(4.72f);o=.23f*P(1.55f,2.33f,3.76f);
    z+=19*tilt+3*kick+4*more-1.7f*P(6,6.62f,7.35f);y+=15*tilt-4*more;x+=-6*tilt+4*more;
    cz+=5.3f*body+1.3f*more;cy+=7*body;cx+=2*more;
    px+=.028f*weight;hz=2.1f*weight;dip+=.001f*weight;asym=-3.8f*body-2*more;
    drift=2*P(1.68f,2.19f,2.91f)-2.5f*P(5.68f,6.33f,7.11f);smile+=.35f*P(4.27f,5.11f,6.89f);break;}
   case 1:{
    float see=H(1,1.21f,5.24f,5.49f),go=H(1.35f,2.55f,5.23f,6.57f),back=H(1.51f,2.79f,5.49f,6.89f);
    float peer=H(2.83f,3.75f,4.51f,5.34f),scan=H(2.53f,3,4.17f,4.65f),swing=P(1.53f,2.33f,3.11f)-P(5.37f,6.12f,6.98f);
    gx+=.24f*see-.53f*scan;gy-=.34f*see-.28f*go;blink+=W(2.58f)+W(5.32f);o=.36f*H(1.36f,2.36f,3.13f,4.33f);smile+=.39f*P(4.28f,5,6.48f);
    x+=9*go-5*peer+3*swing;y+=10*go-10*scan;z+=-5*go+9*peer;
    cx+=20*go+5*peer-2*P(6.12f,6.69f,7.39f);cy+=4*go-6*scan;cz-=2*go-3*peer;
    pz-=.072f*back+.009f*peer;dip+=.028f*back+.009f*peer+.007f*Abs(swing);hx=10*back;px-=.015f*scan;
    shrug=2*back;arm=5*swing-3*go;fore=9*swing-4*back;spread=1.8f*go;curl=-2*go;break;}
   case 2:{
    float flinch=P(1.47f,1.84f,2.43f),rock=P(1.59f,1.99f,2.73f),linger=H(1.52f,1.97f,3.13f,4.87f);
    float bounce=P(2.09f,2.5f,3.12f),check=P(3.32f,4.59f,6.55f),defend=H(1.6f,2.05f,2.66f,4.03f);
    blink+=W(1.6f)+W(2.93f)+W(3.29f);gx+=.26f*linger;gy-=.38f*flinch;o=.62f*linger+.18f*flinch;smile+=.43f*P(4.06f,5.31f,7.33f);
    x+=-14*flinch-5*linger+6*bounce+4*check;y+=-10*flinch+9*check;z+=-6*linger+7*check;
    cx+=-12*rock-5*linger+5*bounce+5*check;cy-=6*rock;cz-=3*linger;
    pz+=.034f*rock-.02f*check;dip+=.037f*rock+.006f*linger+.008f*check;px-=.022f*linger;
    shrug+=10*flinch+5*defend;arm=-16*defend+7*rock+4*P(3.44f,4.13f,4.93f);fore=-57*defend-16*P(1.83f,2.21f,2.62f)+5*P(3.65f,4.2f,5.04f);
    spread=13*defend+6*rock;asym=3*defend;curl=-9*defend;drift=4*defend;break;}
   case 3:{
    float gaze=H(1.02f,1.28f,4.91f,5.17f),muse=H(1.36f,2.68f,5.24f,6.66f),lean=H(1.51f,2.96f,5.56f,7.36f),nod=P(4.89f,5.35f,5.94f);
    think=H(1.56f,2.77f,5.34f,6.67f);hand=H(1.72f,2.84f,5.37f,6.77f);reach=P(1.5f,2.02f,2.76f)+P(5.35f,6.07f,6.76f);
    gx-=.39f*gaze;gy+=.72f*gaze-.2f*P(3.56f,3.84f,4.33f);blink+=W(1.39f)+W(4.86f);smile+=.45f*P(5,5.77f,7.78f);
    x-=6*muse-6*nod;y-=12*muse;z-=7*muse+2*P(3.14f,3.9f,4.77f);
    cx+=1.3f*lean+2*nod;cy-=6*lean;cz-=4*lean;px-=.055f*lean;pz-=.013f*lean;hz=-4*lean;hy=5*lean;dip+=.005f*lean;
    asym=4*think;drift=-2*lean;break;}
   default:{
    float grin=H(1.1f,1.82f,5.51f,7.74f),inhale=P(1.28f,1.83f,2.31f),fold=H(1.87f,2.43f,3.61f,4.98f);
    float ha=P(1.92f,2.26f,2.58f)+.78f*P(2.54f,2.81f,3.07f)+.56f*P(3.05f,3.31f,3.66f)+.43f*P(4.23f,4.56f,5.03f);
    float wave=P(2,2.36f,2.63f)+.74f*P(2.58f,2.91f,3.18f)+.51f*P(3.16f,3.4f,3.85f)+.45f*P(4.26f,4.64f,5.2f);
    joy=H(1.69f,2.04f,3.66f,4.15f)+.96f*P(4.23f,4.52f,4.99f);smile+=.8f*grin;a=.27f*fold+.45f*ha+.22f*inhale;gx+=.32f*grin;gy+=.22f*grin;
    x+=-10*inhale+7*fold+6*wave-4*P(4.7f,5.21f,6.63f);y+=16*grin;z+=7*grin+3*fold;
    cx+=-5*inhale+7*fold+4*ha;cy+=8*grin;cz+=3*fold+2*grin;
    px+=.023f*grin;pz-=.032f*fold;dip+=.009f*fold+.009f*wave;hx=4*fold;
    shrug+=4*inhale+6*ha+2*fold;arm=-6*fold-3*wave;fore=-15*fold-6*ha;spread=2*ha;curl=6*fold;break;}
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
 public static void Five(){
  var seq=Shots5();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
 static System.Collections.IEnumerator Shots5(){
  for(int k=0;k<5;k++){
   slip=0;Start();var swing=new SwingDriver(binding,model.motion.swings);
   var dir=Out+"/five/"+"ABCDE"[k];Directory.CreateDirectory(dir);
   for(int i=-36;i<FPS*Seconds;i++){
    Gesture(i/(float)FPS,k);swing.Apply(1f/FPS);
    if(i<0)continue;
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
