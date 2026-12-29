using UnityEditor;
using UnityEngine;
using System.IO;
using System.Linq;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static float S(float t,float a,float b){var u=Clamp01((t-a)/(b-a));return u*u*(3-2*u);}
 static float Pulse(float t,float a,float b,float c)=>S(t,a,b)-S(t,b,c);
 static float Hold(float t,float a,float b,float c,float d)=>S(t,a,b)-S(t,c,d);
 static void Bone(string name,Q delta){rig[name].rotation=delta*rot[name];}
 static float slip;
 static void Plant(string side,float twist){
  string a="UpperLeg"+side,b="LowerLeg"+side,c="Foot"+side;
  V thigh=pos[b]-pos[a],shin=pos[c]-pos[b],line=pos[c]-rig[a].position;
  float d=line.magnitude,L=(d*d+thigh.sqrMagnitude-shin.sqrMagnitude)/(2*d);
  V bend=V.ProjectOnPlane(thigh,thigh+shin).normalized;
  if(bend.z<.1f)bend=V.forward;
  bend=Q.Euler(0,twist,0)*bend;
  V k=L*line.normalized+V.ProjectOnPlane(bend,line).normalized*Sqrt(Max(0,thigh.sqrMagnitude-L*L));
  Bone(a,Q.FromToRotation(thigh,k)); Bone(b,Q.FromToRotation(shin,line-k)); Bone(c,Q.identity);
  slip=Max(slip,V.Distance(rig[c].position,pos[c]));
 }
 static void Pose(float t,bool linked){
  float b=linked?1:0,breath=Sin(1.61f*t-.9f),baseLean=3.4f+.42f*breath;
  float eye=Hold(t,1.54f,1.68f,5.26f,5.43f), head=Hold(t,1.62f,2.38f,5.4f,6.33f);
  float follow=Hold(t,1.78f,2.75f,5.63f,6.84f),settle=Hold(t,2.32f,3.46f,5.25f,6.08f);
  float flick=Pulse(t,1.60f,1.99f,2.37f),ret=Pulse(t,5.4f,5.89f,6.45f);
  float tilt=Hold(t,2.12f,3.09f,4.54f,5.63f);
  float yaw=-6+44*head+2.5f*Pulse(t,2.03f,2.37f,2.95f)-2*ret+.52f*Sin(t*1.99f);
  float pitch=6.7f-8.9f*head+2.7f*flick+3*ret+.49f*breath+2.7f*Pulse(t,3.92f,4.21f,4.63f);
  float roll=-2.4f+3*head+5.7f*tilt-.6f*breath;
  float blink=Max(Pulse(t,1.61f,1.70f,1.85f),Max(Pulse(t,4.07f,4.16f,4.31f),Pulse(t,5.37f,5.47f,5.6f)));
  float gx=-.14f+.39f*eye+.56f*(eye-head)+.13f*Pulse(t,.23f,.78f,1.24f);
  float gy=-.31f+.39f*eye-.12f*Pulse(t,3.27f,3.48f,3.81f);
  void Shape(string name,float val){portrait.SetBlendShapeWeight(binding.Shapes[name],100*Clamp01(val));}
  Shape("GazeLeft",-gx*(1-blink));Shape("GazeRight",gx*(1-blink));Shape("GazeUp",gy*(1-blink));Shape("GazeDown",-gy*(1-blink));Shape("Blink",blink);Shape("MouthSmile",.08f+.28f*Hold(t,2.26f,3.11f,4.96f,6.32f));
  float transfer=b*Hold(t,1.92f,3.07f,5.83f,7.34f),hips=b*Hold(t,1.99f,2.9f,5.78f,7.02f);
  float pivot=b*(20*follow-2.1f*settle),inertia=b*(Pulse(t,1.8f,2.22f,2.72f)-.83f*Pulse(t,5.6f,6.16f,6.85f));
  float shift=-.009f+.002f*Sin(1.66f*t)+.046f*transfer-.006f*b*flick;
  float dip=.0045f+.0026f*transfer+.0055f*Abs(inertia);
  rig["Hips"].position=pos["Hips"]+new V(shift,-dip,-.005f+.003f*transfer);
  Bone("Hips",Q.Euler(0,-.8f+6.3f*hips,1.85f*transfer));
  Bone("Spine",Q.Euler(baseLean*.4f-1.55f*b*follow,-1.9f+pivot*.56f,-.58f-1.3f*transfer));
  var thorax=Q.Euler(baseLean+b*(-4.3f*follow+2.55f*settle),-3.2f+pivot,-1.22f+b*(-2.95f*follow+2.3f*settle)+.29f*breath);
  Bone("Chest",thorax);
  var h=Q.Euler(pitch,yaw,roll);
  Bone("Neck",Q.Slerp(thorax,h,.43f));Bone("Head",h);
  foreach(int sign in new[]{-1,1}){
   string side=sign==1?".R":".L";
   Plant(side,hips*(sign>0?6:3));
   float lift=.27f*breath+b*(sign>0?-.96f:1.55f)*follow+1.4f*inertia;
   Bone("Shoulder"+side,thorax*Q.Euler(0,2.5f*b*follow,sign*lift));
   float lag=b*(Hold(t,1.95f,2.94f,5.75f,7.05f)-follow);
   float drift=sign*(6*inertia+15*lag-1.5f*b*follow);
   Bone("UpperArm"+side,Q.Euler(sign*1.8f*b*follow+drift*.72f+.35f*breath,-3+pivot*.86f,sign*(-5.3f+.4f*breath)+1.25f*inertia));
   Bone("LowerArm"+side,Q.Euler(-1+sign*1.8f*b*follow+drift-4-2.8f*b*settle,-3+pivot*.79f,sign*(-8.1f+.8f*b*follow)+2.15f*inertia));
   Bone("Hand"+side,Q.Euler(-1+drift*1.35f-5-2.5f*b*settle,-3+pivot*.79f,sign*(-12f+1.1f*b*settle)+3*inertia));
   int index=0;
   foreach(string digit in new[]{"Index","Middle","Ring","Little"}){
    float curl=(5+index*2.1f+.9f*breath+b*(sign>0?2:-1)*settle+1.7f*inertia);
    for(int joint=1;joint<=3;joint++){
     string n=digit+joint+side;
     var delta=rig[n].parent.rotation*Q.Inverse(rot[rig[n].parent.name]);
     Bone(n,delta*Q.Euler(0,0,-sign*curl*(joint==3?.55f:1)));
    }
    index++;
   }
  }
 }
 public static void Film(){
  var seq=Frames();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
 static System.Collections.IEnumerator Frames(){
  for(int k=0;k<2;k++){
   Start();var swing=new SwingDriver(binding,model.motion.swings);
   var dir=Out+"/final/"+"AB"[k];Directory.CreateDirectory(dir);
   for(int i=-36;i<FPS*Seconds;i++){
    Pose(i/(float)FPS,k==1);swing.Apply(1f/FPS);
    if(i<0)continue;
    yield return null;
    string stem=dir+"/"+i.ToString("D3");
    Shot(stem+"p.jpg",0,1.312f,.91f,720,864);
    Shot(stem+"f.jpg",0,.846f,1.83f,576,1008);
    Shot(stem+"s.jpg",65,1.19f,1.21f,720,864);
   }
   Debug.Log("ACT34 "+k+" slip mm "+slip*1000);
  }
 }
}
