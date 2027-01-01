using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
public static partial class Act34 {
 static System.Collections.IEnumerator AudienceShots(){
  string dir=Out+"/gaze/";
  for(int n=0;n<4;n++){
   int k=n<2?0:2,mode=1;
   bool movie=n%2==1;
   string root=dir+"levels/cinema/others/"+n+"/";
   Directory.CreateDirectory(root);
   var rows=System.Array.ConvertAll(File.ReadAllLines(dir+k+"/data.txt"),l=>System.Array.ConvertAll(l.Split(' '),x=>float.Parse(x,System.Globalization.CultureInfo.InvariantCulture)));
   Start();
   cam.backgroundColor=new Color(.906f,.898f,.922f,1);
   var swing=new SwingDriver(binding,model.motion.swings);
   var held=new Act(t=>Watch(t,k==0?2:k==1?1:0),4.5f,1,2,90,1,k==0);
   Link contact=null;
   for(int i=-30;i<rows.Length;i++){
    float t=i/30f;
    var row=rows[Max(0,i)];
    if(i<=135||k!=0)Watch(t,k==0?2:k==1?1:0);
    if(i==135&&k==0)contact=new Link(held,held);
    if(i>=135&&k==0)contact.Tick(t-4.5f);
    var head=rig["Head"];var neck=rig["Neck"];
    var palm=rig["Hand.R"];
    var localWrist=head.InverseTransformPoint(palm.position);
    var grip=Quaternion.Inverse(head.rotation)*palm.rotation;
    float rest=S(t,1.65f,4.44f),shift=S(t,17.89f,20.86f);
    float lift=k==0? 2.5f+1.75f*S(t,1.32f,3.75f)-2.9f*rest+.55f*S(t,5,6.6f)
                     : 2.4f+1.9f*S(t,1.03f,3.95f)-1.1f*shift+.8f*Pulse(t,7.2f,8.65f,11.45f);
    var turn=Quaternion.Euler(row[2]-5-(movie?lift:0),row[3],0);
    var dest=turn*head.rotation;
    neck.rotation=Quaternion.Slerp(Quaternion.identity,turn,movie?.55f:.42f)*neck.rotation;head.rotation=dest;
    if(movie&&k==0&&t>3.1f){
     var a=rig["UpperArm.R"];var b=rig["LowerArm.R"];
     float w=S(t,3.1f,4.12f);
     var target=Vector3.Lerp(palm.position,head.TransformPoint(localWrist)+head.forward*.002f,w);
     var rotation=Quaternion.Slerp(palm.rotation,head.rotation*grip,w);
     var line=target-a.position;var upper=b.position-a.position;var lower=palm.position-b.position;
     float d=line.magnitude,along=(d*d+upper.sqrMagnitude-lower.sqrMagnitude)/(2*d);
     var elbow=line.normalized*along+Vector3.ProjectOnPlane(upper,line).normalized*Sqrt(Max(0,upper.sqrMagnitude-along*along));
     a.rotation=Quaternion.FromToRotation(upper,elbow)*a.rotation;
     b.rotation=Quaternion.FromToRotation(palm.position-b.position,target-b.position)*b.rotation;
     palm.rotation=rotation;
    }
    float op=100-portrait.GetBlendShapeWeight(binding.Shapes["Blink"]);
    void Eye(string n,float x)=>portrait.SetBlendShapeWeight(binding.Shapes[n],Clamp01(x)*op);
    Eye("GazeLeft",-row[0]);Eye("GazeRight",row[0]);float gazeY=row[1]+.14f+(movie?(k==0?.05f:.065f):0);Eye("GazeUp",gazeY);Eye("GazeDown",-gazeY);
    swing.Apply(1f/30);
    if(i<0)continue;
    yield return null;
    if(movie)Photo(root+i.ToString("D3")+".jpg",k==0?-29:0,1.402f,.664f,656,800);
    Photo(root+i.ToString("D3")+"s.jpg",k==0?45:74,1.31f,.92f,800,800);
   }
   FlushLib(0);File.WriteAllText(root+"done","ok");
  }
 }
 public static void AudienceFilm(){
  var seq=AudienceShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
