using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
public static partial class Act34 {
 static System.Collections.IEnumerator GazeShots(){
  string dir=Out+"/gaze/";
  Start();
  cam.backgroundColor=new Color(.906f,.898f,.922f,1);
  foreach(int j in new[]{-1,0,1}){
   var v=new float[34];v[3]=.1f+j;v[1]=6;StillPose(0,v);
   Photo(dir+"cal"+j+".jpg",0,1.43f,.54f,540,540);
  }
  while(!File.Exists(dir+"ready"))yield return null;
  for(int k=0;k<3;k++){
   string root=dir+k+"/";
   var rows=System.Array.ConvertAll(File.ReadAllLines(root+"data.txt"),l=>System.Array.ConvertAll(l.Split(' '),x=>float.Parse(x,System.Globalization.CultureInfo.InvariantCulture)));
   if(k>0)Start();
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
    var turn=Quaternion.Euler(row[2],row[3],0);
    var dest=turn*head.rotation;
    neck.rotation=Quaternion.Slerp(Quaternion.identity,turn,.42f)*neck.rotation;head.rotation=dest;
    float op=100-portrait.GetBlendShapeWeight(binding.Shapes["Blink"]);
    void Eye(string n,float x)=>portrait.SetBlendShapeWeight(binding.Shapes[n],Clamp01(x)*op);
    Eye("GazeLeft",-row[0]);Eye("GazeRight",row[0]);Eye("GazeUp",row[1]);Eye("GazeDown",-row[1]);
    swing.Apply(1f/30);
    if(i<0)continue;
    yield return null;
    Photo(root+i.ToString("D3")+".jpg",k==0?-29:0,1.402f,.664f,656,800);
   }
   FlushLib(0);File.WriteAllText(root+"finished","ok");
  }
 }
 public static void GazeFilm(){
  var seq=GazeShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
