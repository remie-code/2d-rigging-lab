using UnityEditor;
using UnityEngine;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 class Carry {
  static string[] trunk={"Hips","Spine","Chest","Neck","Head","Shoulder.L","Shoulder.R","UpperArm.L","LowerArm.L","Hand.L"};
  static string[] right={"UpperArm.R","LowerArm.R","Hand.R"};
  static string[] gaze={"GazeLeft","GazeRight","GazeUp","GazeDown"};
  Dictionary<string,Q> offsets=new Dictionary<string,Q>();
  Dictionary<string,float> eyes=new Dictionary<string,float>();
  V shift,wrist,pole; Q grip;
  public float miss;
  public Carry(){
   var head=rig["Head"];var palm=rig["Hand.R"];
   wrist=head.InverseTransformPoint(palm.position);grip=Q.Inverse(head.rotation)*palm.rotation;
   pole=rig["LowerArm.R"].position-rig["UpperArm.R"].position;
   shift=rig["Hips"].position;
   foreach(string n in trunk)offsets[n]=rig[n].rotation;
   foreach(string n in gaze)eyes[n]=portrait.GetBlendShapeWeight(binding.Shapes[n]);
   LaughBreath(1.1f);
   shift-=rig["Hips"].position;
   foreach(string n in trunk)offsets[n]*=Q.Inverse(rig[n].rotation);
  }
  public void Step(float u){
   float weight=1-.32f*S(u,.55f,3.7f)-.68f*S(u,5.6f,10.8f);
   float release=S(u,.97f,2.57f),detach=S(u,.84f,1.34f);
   // Sample the hand lowering arc from the authored D. Carry finger curls locally.
   Gesture(5.34f+Clamp01((u-.97f)/1.60f)*1.43f,3);
   var arm=right.Select(n=>rig[n].rotation).ToArray();
   var fingers=rig.Keys.Where(n=>n.EndsWith(".R")&&(n.StartsWith("Index")||n.StartsWith("Middle")||n.StartsWith("Ring")||n.StartsWith("Little"))).ToDictionary(n=>n,n=>rig[n].localRotation);
   LaughBreath(1.1f+u);
   var dst=trunk.Concat(right).ToDictionary(n=>n,n=>rig[n].rotation);
   rig["Hips"].position+=shift*weight;
   foreach(string n in trunk){
    float amount=n=="Hips"?weight:n=="Spine"?.7f*weight+.3f*(1-S(u,.55f,3.8f)):
      n=="Head"?1-S(u,.08f,1.33f):n=="Neck"?1-S(u,.19f,1.92f):
      n=="Shoulder.R"?1-S(u,.86f,2.63f):1-S(u,.43f,3.37f);
    rig[n].rotation=Q.Slerp(Q.identity,offsets[n],amount)*dst[n];
   }
   Plant(".R",-1+6*weight);Plant(".L",-1+6*weight);
   foreach(string n in gaze){int id=binding.Shapes[n];portrait.SetBlendShapeWeight(id,Lerp(eyes[n],portrait.GetBlendShapeWeight(id),S(u,0,.52f)));}
   var h=rig["Head"];var goal=h.TransformPoint(wrist);
   var upper=rig[right[0]];var lower=rig[right[1]];var hand=rig[right[2]];
   var line=goal-upper.position;
   var ab=pos[right[1]]-pos[right[0]];var bc=pos[right[2]]-pos[right[1]];
   float d=line.magnitude,L=(d*d+ab.sqrMagnitude-bc.sqrMagnitude)/(2*d);
   V elbow=line.normalized*L+V.ProjectOnPlane(pole,line).normalized*Sqrt(Max(0,ab.sqrMagnitude-L*L));
   Q Aim(Q q,V bone,V v)=>Q.FromToRotation(q*Q.Inverse(rot[bone==ab?right[0]:right[1]])*bone,v)*q;
   var held=new[]{Aim(arm[0],ab,elbow),Aim(arm[1],bc,line-elbow),h.rotation*grip};
   for(int i=0;i<3;i++){
    var drop=Q.Slerp(arm[i],dst[right[i]],S(u,1.72f,2.68f));
    rig[right[i]].rotation=Q.Slerp(held[i],drop,detach);
   }
   foreach(var f in fingers)rig[f.Key].localRotation=Q.Slerp(f.Value,rig[f.Key].localRotation,release);
   if(detach==0)miss=Max(miss,V.Distance(hand.position,goal));
  }
 }
 public static void Bridge(){
  var seq=BridgeFrames();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
 static System.Collections.IEnumerator BridgeFrames(){
  Start();slip=0;var swing=new SwingDriver(binding,model.motion.swings);
  string dir=Out+"/bridge/C";Directory.CreateDirectory(dir);Carry live=null;
  for(int i=-36;i<480;i++){
   float t=i/30f;
   if(i<=108)Gesture(t,3);
   if(i==108)live=new Carry();
   if(i>=108)live.Step((i-108)/30f);
   swing.Apply(1f/30);
   if(i<108)continue;
   yield return null;
   string stem=dir+"/"+i.ToString("D3");
   Shot(stem+"p.jpg",0,1.301f,.96f,720,864);
   Shot(stem+"f.jpg",0,.846f,1.87f,576,1008);
   Shot(stem+"s.jpg",65,1.19f,1.28f,720,864);
  }
  Debug.Log("ACT34 feet mm "+slip*1000+" wrist mm "+live.miss*1000);
 }
}
