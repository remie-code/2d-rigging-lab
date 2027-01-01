using UnityEditor;
using UnityEngine;
using System.IO;
using static UnityEngine.Mathf;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;
public static partial class Act34 {
 static void ReadPose(float t,int variant){
  float[] v=new float[34];
  float P(float a,float b,float c)=>Pulse(t,a,b,c);
  float H(float a,float b,float c,float d)=>Hold(t,a,b,c,d);
  float W(float a)=>P(a-.092f,a,a+.153f);
  // The same lines advance at the same moments for each reader.
  float row1=H(.22f,.39f,2.54f,2.75f),row2=H(2.54f,2.75f,4.18f,4.38f);
  float bottom=H(4.18f,4.38f,7.08f,7.36f),turnPage=H(7.13f,7.48f,11.12f,11.33f);
  float back=H(11.12f,11.33f,13.61f,13.84f),hold=H(13.61f,13.84f,17.18f,17.44f);
  float next=H(17.18f,17.44f,21.07f,21.27f),read=H(21.07f,21.27f,26,28);
  float gx=-.29f*row1+.15f*P(.39f,1.04f,2.56f)+.33f*row2-.18f*bottom+.12f*P(4.5f,5.75f,6.81f)
   -.32f*turnPage+.26f*H(8.41f,8.66f,10.04f,10.37f)+.24f*back-.18f*hold+.14f*P(14.51f,15.23f,16.84f)
   -.25f*next+.31f*H(18.85f,19.07f,20.77f,21.09f)+.14f*read-.18f*S(t,22.38f,22.61f);
  float gy=.09f*row1+.06f*row2-.12f*bottom+.19f*turnPage+.03f*back-.09f*hold+.17f*next-.09f*read;
  v[3]=gx;v[4]=gy;v[5]=W(2.61f)+W(7.21f)+W(11.23f)+W(15.92f)+W(17.29f)+W(21.14f);
  float a=H(.4f,1.38f,2.68f,3.94f),b=H(2.72f,3.87f,5.15f,7.84f),c=H(3.32f,5.42f,6.95f,8.48f);
  float d=H(7.39f,8.92f,10.83f,12.33f),e=H(11.32f,12.62f,13.78f,15.45f),f=H(13.91f,15.53f,17.26f,18.59f);
  float g=H(17.49f,18.62f,19.24f,21.47f),j=S(t,21.31f,23.27f);
  v[0]=1.8f*a+4*c-1.1f*d+1.7f*e+3*f-1.5f*g+2.4f*j;
  v[1]=-3*a+3*b-3.7f*d+3.1f*e-1.4f*f-2.1f*g+2*j;
  v[2]=2.9f*a-.8f*b-1.6f*d+1.2f*e+1.8f*f-.8f*j;
  v[7]=-.044f*H(2,5,16.9f,19.1f)+.055f*P(18,20,23);
  float breath=Sin(1.47f*t+.36f*Sin(.88f*t))-Sin(PI*.5f*t);
  v[0]+=.4f*breath;v[8]=.42f*breath+1.65f*c;v[17]=.45f*breath;
  if(variant>0){
   float creep=H(1.1f,4.87f,6.77f,9.66f),rest=H(7.68f,10.52f,16.54f,19.97f),settle=S(t,17.99f,21.14f);
   float letgo=P(6.85f,8.36f,10.92f),lower=P(16.94f,18.58f,20.59f);
   v[0]+=-1.8f*creep-1.3f*rest+1.5f*letgo+1.1f*lower;
   v[1]+=-3.2f*rest+2*settle;v[2]+=-4.2f*rest+2.2f*settle;
   v[8]+=5*creep+1.2f*rest+2.8f*settle;v[9]=-1.5f*a+2.3f*b-4*rest+2*settle;
   v[10]=1.6f*creep-3.1f*rest+1.3f*settle;v[11]=.009f*creep-.034f*rest+.012f*settle;
   v[12]=-.019f*creep-.009f*rest-.012f*settle;v[13]=.004f*creep+.003f*rest+.002f*settle;
   v[14]=2*creep+1*settle;v[15]=1-2*rest;v[16]=-2.7f*rest+1.3f*settle;
   v[17]+=1.1f*creep-2.5f*letgo-1.8f*lower;v[18]=2.8f*rest-1.7f*settle;
   v[19]=-2*creep+1.7f*letgo-2*lower;v[20]=-4*creep-1.7f*rest-3.4f*lower;v[22]=-1.46f*rest;
  }
  if(variant>=2){
   float m=H(8.25f,9.84f,16.51f,18.12f);
   v[24]=m;v[25]=H(8.42f,9.92f,16.54f,18.2f);v[26]=P(8.22f,8.84f,9.85f)+P(16.57f,17.26f,18.13f);
   v[1]-=7*m;v[2]-=1.7f*m;v[3]+=.26f*m;v[4]+=.22f*m;
   v[9]-=2*m;v[11]-=.014f*m;v[18]+=1.2f*m;
  }
  if(variant==3){
   float peer=H(1.55f,3.67f,4.94f,7.09f),tilt=H(4.19f,5.57f,6.47f,8.91f);
   float up=H(17.56f,18.73f,19.42f,21.66f),closer=S(t,20.56f,22.94f);
   v[0]+=4*peer-5*tilt-5*up+3*closer;v[1]+=7*peer-6*tilt+7*up;
   v[2]+=-6*peer+11*tilt+7*up-6*closer;v[8]+=7*peer-4*up+6*closer;
   v[9]+=5*peer-5*tilt+5*up;v[10]+=-3*peer+5*tilt+3*up-3*closer;
   v[11]+=.025f*peer-.012f*tilt+.023f*up-.024f*closer;v[12]-=.028f*peer+.02f*closer;
   v[13]+=.008f*peer+.006f*closer;v[14]+=4*peer+3*closer;
   v[17]+=2*peer+4*P(17.44f,18.43f,19.95f);v[18]-=3*tilt;v[20]-=8*peer+6*up;
  }
  LibraryPose(t,v);
 }
 static System.Collections.IEnumerator ReadShots(){
  for(int k=0;k<4;k++){
   string root=Out+"/neutral/"+("ABCD"[k])+"/";Directory.CreateDirectory(root);
   Start();slip=0;var swing=new SwingDriver(binding,model.motion.swings);
   cam.backgroundColor=new Color(.906f,.898f,.922f,1);
   for(int i=-35;i<720;i++){
    ReadPose(i/30f,k);swing.Apply(1f/30);
    if(i<0)continue;
    if(i%4==0)yield return null;
    string stem=root+i.ToString("D3");
    Photo(stem+"p.jpg",0,1.323f,.914f,832,880);
    Photo(stem+"q.jpg",47,1.22f,1.25f,664,880);
   }
   FlushLib(0);File.WriteAllText(root+"done",slip.ToString());
  }
 }
 public static void NeutralRead(){
  var seq=ReadShots();
  void Next(){try{if(seq.MoveNext())return;EditorApplication.update-=Next;EditorApplication.Exit(0);}catch(System.Exception e){Debug.LogException(e);EditorApplication.Exit(1);}}
  EditorApplication.update+=Next;
 }
}
