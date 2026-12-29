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

 // Each profile knows only its own cue, response speed, stance and hand use.
 sealed class Act {
  public readonly System.Action<float> pose;
  public readonly float start,tempo,stance,hold,drop;
  public readonly bool atChin;
  public Act(System.Action<float> p,float cue,float pace,float baseTime,float keep,float free,bool chin=false){
   pose=p;start=cue;tempo=pace;stance=baseTime;hold=keep;drop=free;atChin=chin;
  }
  public void Sample(float t){
   foreach(var n in new[]{"EyeSmile","Mouth_A","Mouth_O","Ink_A","Ink_O"})
    binding.Renderers[n.StartsWith("Ink")?"Ink":"Portrait"].SetBlendShapeWeight(binding.Shapes[n],0);
   pose(t);
  }
 }
 static Act Tilt=new Act(t=>Gesture(t,0),1.06f,1,3,2,1.4f);
 static Act Lean=new Act(t=>Gesture(t,1),1,1,2,1,1.2f);
 static Act Think=new Act(t=>Gesture(t,3),1.02f,1.18f,2.4f,.1f,1.1f,true);
 static Act Startle=new Act(t=>Gesture(t,2),1.47f,.24f,.66f,.03f,.61f);
 static Act Amused=new Act(LaughBreath,1.1f,1.22f,6.75f,.89f,1.56f);
 static Act Partner=new Act(t=>Pose(t,true),1.54f,.87f,2.2f,3.41f,1.37f);
 sealed class Link {
  static string[] chain={"Hips","Spine","Chest","Neck","Head","Shoulder.L","Shoulder.R","UpperArm.L","LowerArm.L","Hand.L","UpperArm.R","LowerArm.R","Hand.R"};
  static string[] expressions={"GazeLeft","GazeRight","GazeUp","GazeDown","MouthSmile","Mouth_A","Mouth_O","Ink_A","Ink_O","EyeSmile","Blink"};
  static SkinnedMeshRenderer Renderer(string n)=>n.StartsWith("Ink")?binding.Renderers["Ink"]:portrait;
  Dictionary<string,Q> origin,entry,digits;
  Dictionary<string,float> expr;
  V delta,handle,bend,contact;Q grip;
  bool attached;
  Act next;
  Q[] released;
  public float miss;
  public Link(Act active,Act incoming){
   next=incoming;attached=active.atChin;
   var head=rig["Head"];var hand=rig["Hand.R"];
   contact=hand.InverseTransformPoint(rig["Index3.R"].position);handle=head.InverseTransformPoint(hand.position);grip=Q.Inverse(head.rotation)*hand.rotation;
   bend=rig["LowerArm.R"].position-rig["UpperArm.R"].position;
   origin=chain.ToDictionary(n=>n,n=>rig[n].rotation);
   digits=rig.Keys.Where(n=>n.StartsWith("Index")||n.StartsWith("Middle")||n.StartsWith("Ring")||n.StartsWith("Little")).ToDictionary(n=>n,n=>rig[n].localRotation);
   expr=expressions.ToDictionary(n=>n,n=>Renderer(n).GetBlendShapeWeight(binding.Shapes[n]));
   delta=rig["Hips"].position;
   next.Sample(next.start);
   delta-=rig["Hips"].position;
   entry=chain.ToDictionary(n=>n,n=>rig[n].rotation);
  }
  public void Tick(float u){
   next.Sample(next.start+u);
   float phase=u/next.tempo,open=(u-next.hold)/next.drop;
   float baseKeep=1-.48f*S(u,0,next.stance*.42f)-.52f*S(u,next.stance*.42f,next.stance);
   float trunk=1-S(phase,.04f,1.64f),neck=1-S(phase,.03f,1.2f),face=1-S(phase,0,.94f);
   float fade=S(phase,0,.42f);
   foreach(var n in expressions){var r=Renderer(n);int i=binding.Shapes[n];r.SetBlendShapeWeight(i,Lerp(expr[n],r.GetBlendShapeWeight(i),fade));}
   var target=chain.ToDictionary(n=>n,n=>rig[n].rotation);
   rig["Hips"].position+=delta*baseKeep;
   foreach(var n in chain){
    float keep=n=="Hips"?baseKeep:n=="Spine"?.57f*baseKeep+.43f*trunk:n=="Head"?face:n=="Neck"?neck:trunk;
    if(attached&&n=="Shoulder.R")keep=1-S(open,0,1);
    if(attached&&(n=="UpperArm.R"||n=="LowerArm.R"||n=="Hand.R"))continue;
    rig[n].rotation=Q.Slerp(Q.identity,origin[n]*Q.Inverse(entry[n]),keep)*target[n];
   }
   float twist=DeltaAngle(0,(rig["Hips"].rotation*Q.Inverse(rot["Hips"])).eulerAngles.y);
   Plant(".L",twist);Plant(".R",twist);
   if(attached)Arm(open,target);
   foreach(var kv in digits){
    var j=rig[kv.Key];j.localRotation=Q.Slerp(kv.Value,j.localRotation,attached&&kv.Key.EndsWith(".R")?S(open,.07f,.91f):S(phase,0,.65f));
   }
  }
  void Arm(float f,Dictionary<string,Q> dest){
   const string A="UpperArm.R",B="LowerArm.R",C="Hand.R";
   var a=rig[A];var b=rig[B];var c=rig[C];var h=rig["Head"];
   float reach=S(Q.Angle(origin["Head"],h.rotation),16,50)*(1-S(f,0,.85f));
   rig["Shoulder.R"].rotation=Q.Euler(0,33*reach,7*reach)*rig["Shoulder.R"].rotation;
   if(f<=0||released==null){
    Q fingerTurn=Q.Euler(-24*reach,0,0)*Q.Slerp(origin[C],h.rotation*grip,1-.32f*reach);
    V tipLocal=contact;
    V goal=h.TransformPoint(handle)+(h.rotation*grip)*tipLocal-fingerTurn*tipLocal,line=goal-a.position,ab=pos[B]-pos[A],bc=pos[C]-pos[B];
    float len=line.magnitude,k=(len*len+ab.sqrMagnitude-bc.sqrMagnitude)/(2*len);
    Q pivot=Q.Slerp(Q.identity,rig["Chest"].rotation*Q.Inverse(origin["Chest"]),.7f);
    V dir=V.ProjectOnPlane(pivot*bend,line).normalized;
    float swivel=S(Q.Angle(origin["Head"],h.rotation),14,50);
    V guide=V.ProjectOnPlane(V.down+new V(-.35f,0,1.1f),line).normalized;
    V elbow=k*line.normalized+V.Slerp(dir,guide,swivel).normalized*Sqrt(Max(0,ab.sqrMagnitude-k*k));
    Q Aim(string n,V rest,V v){var refQ=pivot*origin[n];return Q.FromToRotation(refQ*Q.Inverse(rot[n])*rest,v)*refQ;}
    a.rotation=Aim(A,ab,elbow);b.rotation=Aim(B,bc,line-elbow);c.rotation=fingerTurn;
    released=new[]{a.rotation,b.localRotation,c.localRotation};
    miss=Max(miss,V.Distance(c.position,goal));
    return;
   }
   // Unfold the elbow in local space to avoid taking the short way through the torso.
   a.rotation=Q.Slerp(released[0],dest[A],S(f,.06f,.94f));
   b.localRotation=Q.Slerp(released[1],Q.Inverse(dest[A])*dest[B],S(f,0,1));
   c.localRotation=Q.Slerp(released[2],Q.Inverse(dest[B])*dest[C],S(f,.09f,1));
  }
 }
 public static void Links(){
  var seq=LinkFrames();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
 static System.Collections.IEnumerator LinkFrames(){
  var from=new[]{Think,Think,Think,Lean,Tilt,Partner};
  var to=new[]{Amused,Startle,Partner,Startle,Amused,Think};
  for(int j=0;j<7;j++){
   Start();slip=0;var swing=new SwingDriver(binding,model.motion.swings);
   string dir=Out+"/links/"+(j+1);Directory.CreateDirectory(dir);Link live=null;Carry special=null;
   var expression=ExpressionDriver.Create(binding);
   if(expression==null)throw new System.Exception("missing face shapes");
   for(int i=-36;i<360;i++){
    if(j==6){
     if(i<=108)Gesture(i/30f,3);
     if(i==108)special=new Carry();
     if(i>=108)special.Step((i-108)/30f);
    }else{
    if(i<=108)from[j].Sample(i/30f);
    if(i==108)live=new Link(from[j],to[j]);
    if(i>=108)live.Tick((i-108)/30f);
    if(to[j]==Startle){
      if(i==108)expression.Response.Set(1,0,.19f);
      if(i==128)expression.Response.Set(.64f,0,.44f);
      if(i==149)expression.Response.Set(0,0,.64f);
    }
    }
    expression.Apply(1f/30);
    if(i==122||i==143)Debug.Log("FACE "+j+" "+i+" "+portrait.GetBlendShapeWeight(binding.Shapes["Startled"])+" "+portrait.GetBlendShapeWeight(binding.Shapes["MouthFlat"]));
    swing.Apply(1f/30);
    if(i<0)continue;
    yield return null;
    string stem=dir+"/"+i.ToString("D3");
    Shot(stem+"p.jpg",0,1.301f,.96f,720,864);
    Shot(stem+"f.jpg",0,.846f,1.87f,576,1008);
    Shot(stem+"s.jpg",65,1.19f,1.28f,720,864);
   }
   Debug.Log("LINK "+j+" feet mm "+slip*1000+" grip mm "+(live==null?special.miss:live.miss)*1000);
  }
 }
}
