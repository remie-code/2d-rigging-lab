// Tests~ is excluded from Unity imports. Only the members used in StageFormat.Bind are modeled.
using System;
using System.Collections.Generic;
using System.Linq;

namespace UnityEngine
{
    public abstract class Object
    {
        public string name;
        public static implicit operator bool(Object obj) => obj != null;
    }

    public class Component : Object { }
    public sealed class GameObject : Object { public bool activeSelf = true; }
    public sealed class Animator : Component
    {
        public bool enabled;
        public Object runtimeAnimatorController;
    }

    public struct Vector2
    {
        public float x, y;
        public Vector2(float x, float y) { this.x = x; this.y = y; }
    }

    public struct Vector3
    {
        public float x, y, z;
        public Vector3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; }
        public float sqrMagnitude => x * x + y * y + z * z;
        public static Vector3 operator -(Vector3 a, Vector3 b) =>
            new Vector3 { x = a.x - b.x, y = a.y - b.y, z = a.z - b.z };
    }

    public struct Quaternion
    {
        public float x, y, z, w;
        public Quaternion(float x, float y, float z, float w) { this.x = x; this.y = y; this.z = z; this.w = w; }
    }

    public sealed class Transform : Component
    {
        readonly List<Transform> children = new List<Transform>();
        public GameObject gameObject = new GameObject();
        public Transform parent;
        public Vector3 position;
        public Vector3 lossyScale = new Vector3 { x = 1, y = 1, z = 1 };
        public Quaternion rotation = new Quaternion { w = 1 };
        public int childCount => children.Count;
        public Transform GetChild(int i) => children[i];
        public SkinnedMeshRenderer[] skins = Array.Empty<SkinnedMeshRenderer>();
        public Component[] extra = Array.Empty<Component>();
        public T[] GetComponents<T>() => skins.Cast<T>().ToArray();
        public T[] GetComponentsInChildren<T>(bool includeInactive) =>
            new Component[] { this }.Concat(skins).Concat(extra)
                .Concat(children.SelectMany(c => c.GetComponentsInChildren<Component>(includeInactive))).Cast<T>().ToArray();
        public bool IsChildOf(Transform root) => this == root || (parent && parent.IsChildOf(root));

        public Transform Add(string segment)
        {
            var child = new Transform { name = segment, parent = this, position = new Vector3 { y = position.y + 1 } };
            children.Add(child);
            return child;
        }

        public Transform EnsurePath(string path)
        {
            Transform node = this;
            foreach (string segment in path.Split('/'))
                node = node.children.SingleOrDefault(c => c.name == segment) ?? node.Add(segment);
            return node;
        }
    }

    public sealed class SkinnedMeshRenderer : Component
    {
        public Transform transform, rootBone;
        public Transform[] bones;
        public bool enabled = true, updateWhenOffscreen = true;
        public Mesh sharedMesh;
        public Material[] sharedMaterials = { new Material() };
    }

    public sealed class Shader : Object { public bool isSupported = true; }
    public sealed class Material : Object
    {
        public Shader shader = new Shader();
        public Object mainTexture = new Texture();
    }

    public sealed class Texture : Object { }

    public sealed class Mesh : Object
    {
        public int vertexCount = 3, subMeshCount = 1, bindposeCount;
        public string[] names;
        public int GetBlendShapeIndex(string name) => Array.IndexOf(names, name);
        public string GetBlendShapeName(int index) => names[index];
    }
}
