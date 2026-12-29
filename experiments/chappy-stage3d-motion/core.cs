using UnityEngine;
using UnityEditor;
using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Motion;
using Q=UnityEngine.Quaternion;
using V=UnityEngine.Vector3;

public static partial class Act34 {
    const int FPS=30,Seconds=8;
    static GameObject actor;
    static Dictionary<string,Transform> rig;
    static Dictionary<string,Q> rot,local;
    static Dictionary<string,V> pos;
    static SkinnedMeshRenderer portrait;
    static StageModel model;
    static StageBindings binding;
    static Camera cam;
    static void Start(){
        actor=Load();
        rig=actor.GetComponentsInChildren<Transform>().ToDictionary(x=>x.name);
        rot=rig.ToDictionary(x=>x.Key,x=>x.Value.rotation);
        local=rig.ToDictionary(x=>x.Key,x=>x.Value.localRotation);
        pos=rig.ToDictionary(x=>x.Key,x=>x.Value.position);
        model=StageFormat.Parse(File.ReadAllText(Out+"/model.stage3d.json"));
        binding=StageFormat.Bind(model,actor.transform);
        portrait=binding.Renderers["Portrait"];
        var light=new GameObject("Key",typeof(Light)).GetComponent<Light>();
        light.type=LightType.Directional;light.transform.rotation=Q.Euler(30,145,0);
        cam=new GameObject("Review",typeof(Camera)).GetComponent<Camera>();
        cam.clearFlags=CameraClearFlags.SolidColor;cam.enabled=false;cam.allowHDR=false;
        cam.backgroundColor=new Color(.229f,.224f,.271f,1);
        cam.nearClipPlane=.05f; cam.farClipPlane=7;
    }
    static void Shot(string path,float angle,float level,float height,int w,int h){
        var target=new V(0,level,0);
        cam.transform.position=target+Q.Euler(0,angle,0)*V.forward*2.25f;
        cam.transform.LookAt(target);cam.aspect=(float)w/h;
        cam.fieldOfView=2*Mathf.Atan(height/4.5f)*Mathf.Rad2Deg;
        var rt=RenderTexture.GetTemporary(w,h,24,RenderTextureFormat.ARGB32,RenderTextureReadWrite.sRGB,4);
        var prev=RenderTexture.active;
        cam.targetTexture=rt;cam.Render();RenderTexture.active=rt;
        var pic=new Texture2D(w,h,TextureFormat.RGB24,false);
        pic.ReadPixels(new Rect(0,0,w,h),0,0,false);
        File.WriteAllBytes(path,pic.EncodeToJPG(95));
        RenderTexture.active=prev;cam.targetTexture=null;RenderTexture.ReleaseTemporary(rt);
        UnityEngine.Object.DestroyImmediate(pic);
    }
}
