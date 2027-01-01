using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
public static partial class Act34 {
 static System.Collections.IEnumerator LevelShots(){
  string dir=Out+"/gaze/";
  for(int n=0;n<9;n++){
   int k=(n/3+1)%3, mode=n%3;
   string root=dir+"levels/"+k+"BCD"[mode]+"/";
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
    var turn=Quaternion.Euler(row[2]-(mode==0?2f:5f),row[3],0);
    var dest=turn*head.rotation;
    neck.rotation=Quaternion.Slerp(Quaternion.identity,turn,.42f)*neck.rotation;head.rotation=dest;
    float op=100-portrait.GetBlendShapeWeight(binding.Shapes["Blink"]);
    void Eye(string n,float x)=>portrait.SetBlendShapeWeight(binding.Shapes[n],Clamp01(x)*op);
    Eye("GazeLeft",-row[0]);Eye("GazeRight",row[0]);float gazeY=row[1]+(mode==2?.24f:.14f);Eye("GazeUp",gazeY);Eye("GazeDown",-gazeY);
    swing.Apply(1f/30);
    if(i<0)continue;
    yield return null;
    Photo(root+i.ToString("D3")+".jpg",k==0?-29:0,1.402f,.664f,656,800);
   }
   FlushLib(0);File.WriteAllText(root+"done","ok");
  }
 }
 public static void LevelFilm(){
  var seq=LevelShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
