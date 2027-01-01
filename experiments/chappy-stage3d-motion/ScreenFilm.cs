using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
public static partial class Act34 {
 static System.Collections.IEnumerator ScreenShots(){
  string dir=Out+"/gaze/";
  for(int n=0;n<2;n++){
   int k=1,mode=1;
   string root=dir+"levels/cinema/"+n+"/";
   Directory.CreateDirectory(root);
   var rows=System.Array.ConvertAll(File.ReadAllLines(dir+k+"/data.txt"),l=>System.Array.ConvertAll(l.Split(' '),x=>float.Parse(x,System.Globalization.CultureInfo.InvariantCulture)));
   Start();
   cam.backgroundColor=new Color(.906f,.898f,.922f,1);
   var swing=new SwingDriver(binding,model.motion.swings);
   for(int i=-30;i<rows.Length;i++){
    float t=i/30f;
    var row=rows[Max(0,i)];
    Watch(t,1);
    float lean=S(t,1.83f,4.61f),ease=S(t,17.81f,20.89f);
    float lift=S(t,1.53f,4.29f),settle=S(t,4.35f,6.18f),release=S(t,17.9f,21.18f);
    float pitch=n==1? -3.11f*lean+1.2f*ease-4.9f*lift+1.32f*settle+1.25f*release:0;
    var head=rig["Head"];var neck=rig["Neck"];
    var turn=Quaternion.Euler(row[2]-5f+pitch,row[3],0);
    var dest=turn*head.rotation;
    neck.rotation=Quaternion.Slerp(Quaternion.identity,turn,n==1?.55f:.42f)*neck.rotation;head.rotation=dest;
    float op=100-portrait.GetBlendShapeWeight(binding.Shapes["Blink"]);
    void Eye(string n,float x)=>portrait.SetBlendShapeWeight(binding.Shapes[n],Clamp01(x)*op);
    Eye("GazeLeft",-row[0]);Eye("GazeRight",row[0]);float gazeY=row[1]+.14f+(n==1?.07f*lift-.02f*release:0);Eye("GazeUp",gazeY);Eye("GazeDown",-gazeY);
    swing.Apply(1f/30);
    if(i<0)continue;
    yield return null;
    if(n==1)Photo(root+i.ToString("D3")+".jpg",0,1.402f,.664f,656,800);
    Photo(root+i.ToString("D3")+"s.jpg",74,1.31f,.92f,800,800);
   }
   FlushLib(0);File.WriteAllText(root+"done","ok");
  }
 }
 public static void ScreenFilm(){
  var seq=ScreenShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
