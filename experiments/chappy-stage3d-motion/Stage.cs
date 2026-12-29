using UnityEngine;
using UnityEditor;
using System.Linq;
using System.IO;
public static partial class Act34 {
    const string Folder="Assets/Chappy/";
    static string Out=>Path.GetFullPath(Path.Combine(Application.dataPath,"../.."));
    static GameObject Load(){
        UnityEditor.SceneManagement.EditorSceneManager.NewScene(UnityEditor.SceneManagement.NewSceneSetup.EmptyScene,UnityEditor.SceneManagement.NewSceneMode.Single);
        var g=(GameObject)PrefabUtility.InstantiatePrefab(AssetDatabase.LoadAssetAtPath<GameObject>(Folder+"Chappy32.prefab"));

        return g;
    }
    public static void Inspect(){
        var g=Load();
        File.WriteAllLines(Out+"/rig.txt",g.GetComponentsInChildren<Transform>().Select(t=>t.name+" "+t.position.ToString("F4")+" "+t.rotation.ToString("F2")));
        Debug.Log("ACT34 "+g.name);EditorApplication.Exit(0);
    }
}
