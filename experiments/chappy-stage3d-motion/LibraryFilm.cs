using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static void LibraryPose(float t,float[] v){
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.09f,a,a+.145f);
  float r=Sin(PI*.5f*t),b=.45f*r,px=-.009f+.002f*r,pz=-.005f,dip=.005f;
  float hy=-1,hz=0,hx=0,cx=3+b,cy=-3,cz=-1+.3f*r;
  float x=5+b,y=-6+.5f*r,z=-2-b,gx=-.1f,gy=-.23f,blink=0,joy=0,smile=.08f,a=0,o=0;
  float shrug=.3f*r,asym=0,arm=0,fore=0,spread=0,drift=0,curl=0,think=0,hand=0,reach=0;


  x+=v[0];
  y+=v[1];
  z+=v[2];
  gx+=v[3];
  gy+=v[4];
  blink+=v[5];
  joy+=v[6];
  smile+=v[7];
  cx+=v[8];
  cy+=v[9];
  cz+=v[10];
  px+=v[11];
  pz+=v[12];
  dip+=v[13];
  hx+=v[14];
  hy+=v[15];
  hz+=v[16];
  shrug+=v[17];
  asym+=v[18];
  arm+=v[19];
  fore+=v[20];
  spread+=v[21];
  drift+=v[22];
  curl+=v[23];
  think+=v[24];
  hand+=v[25];
  reach+=v[26];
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


 static System.Collections.Generic.Queue<System.Threading.Tasks.Task> saving=new System.Collections.Generic.Queue<System.Threading.Tasks.Task>();
 static void FlushLib(int n){while(saving.Count>n)saving.Dequeue().GetAwaiter().GetResult();}
 static void Photo(string path,float angle,float level,float height,int w,int h){
  var target=new V(0,level,0);
  cam.transform.position=target+Q.Euler(0,angle,0)*V.forward*2.25f;
  cam.transform.LookAt(target);cam.aspect=(float)w/h;
  cam.fieldOfView=2*Atan(height/4.5f)*Rad2Deg;
  var rt=RenderTexture.GetTemporary(w,h,24,RenderTextureFormat.ARGB32,RenderTextureReadWrite.sRGB,4);
  var prev=RenderTexture.active;cam.targetTexture=rt;cam.Render();RenderTexture.active=rt;
  var pic=new Texture2D(w,h,TextureFormat.RGB24,false);
  pic.ReadPixels(new Rect(0,0,w,h),0,0,false);
  var bytes=pic.GetRawTextureData();var format=pic.graphicsFormat;
  RenderTexture.active=prev;cam.targetTexture=null;RenderTexture.ReleaseTemporary(rt);
  UnityEngine.Object.DestroyImmediate(pic);
  FlushLib(16);
  saving.Enqueue(System.Threading.Tasks.Task.Run(()=>File.WriteAllBytes(path,ImageConversion.EncodeArrayToJPG(bytes,format,(uint)w,(uint)h,0,95))));
 }
 static System.Collections.IEnumerator LibraryShots(){
  string dir=Out+"/suite/";
  foreach(string id in File.ReadAllLines(dir+"queue.txt")){
   string root=dir+id+"/";if(File.Exists(root+"done"))continue;
   int waits=0;
   while(!File.Exists(root+"ready")){if(++waits>6000)throw new System.Exception("score missing "+id);System.Threading.Thread.Sleep(100);yield return null;}
   var frames=File.ReadAllLines(root+"score.txt");
   Start();slip=0;var swing=new SwingDriver(binding,model.motion.swings);
   cam.backgroundColor=new Color(.906f,.898f,.922f,1);
   for(int i=-40;i<frames.Length;i++){
    var row=System.Array.ConvertAll(frames[Max(0,i)].Split(' '),x=>float.Parse(x,System.Globalization.CultureInfo.InvariantCulture));
    LibraryPose(i/40f,row);
    float open=(1-Clamp01(row[5]))*(1-Clamp01(row[6]));
    portrait.SetBlendShapeWeight(binding.Shapes["WrySmile"],100*row[27]*open);
    portrait.SetBlendShapeWeight(binding.Shapes["Startled"],100*row[28]*open);
    float sum=0;
    for(int j=0;j<5;j++){
     sum+=row[29+j];
     foreach(string key in new[]{"Ink","Mouth"}){
      string n=key+"_"+"AIUEO"[j];
      binding.Renderers[key=="Ink"?"Ink":"Portrait"].SetBlendShapeWeight(binding.Shapes[n],100*row[29+j]);
     }
    }
    portrait.SetBlendShapeWeight(binding.Shapes["MouthFlat"],100*(1-Clamp01(sum))*row[28]*(1-Clamp01(.08f+row[7])));
    swing.Apply(.025f);
    if(i<0)continue;
    yield return null;
    string stem=root+i.ToString("D3");
    Photo(stem+"p.jpg",0,1.323f,.914f,832,880);
    Photo(stem+"q.jpg",43,1.28f,1.04f,832,880);
    Photo(stem+"s.jpg",90,1.25f,1.1f,832,880);
    Photo(stem+"f.jpg",0,.846f,1.87f,576,1008);
   }
   FlushLib(0);File.WriteAllText(root+"done",slip.ToString());Debug.Log("TAKE "+id+" feet mm "+slip*1000);
  }
 }
 public static void LibraryFilm(){
  var seq=LibraryShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
