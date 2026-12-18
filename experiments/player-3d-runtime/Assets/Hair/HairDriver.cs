using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using UnityEngine;
using Vec = System.Numerics.Vector3;
using Rot = System.Numerics.Quaternion;

public sealed class HairDriver
{
    static Vec World(Vector3 v) => new Vec(v.x, v.y, v.z);
    static Rot Delta(Quaternion q) => new Rot(q.x, q.y, q.z, q.w);
    static Vector3 Unity(Vec v) => new Vector3(v.X, v.Y, v.Z);

    sealed class Chain
    {
        readonly Transform[] bones;
        readonly Quaternion[] rest;
        readonly Vector3[] links;
        internal readonly HairMotion Motion;

        internal Chain(Dictionary<string, Transform> rig, HairKind kind, string id, int count,
                       bool original, bool pendulum)
        {
            string prefix = kind + id + "_";
            bones = Enumerable.Range(1, count).Select(i => rig[prefix + i]).ToArray();
            rest = bones.Select(b => b.rotation).ToArray();
            var points = bones.Select(b => b.position).Append(rig[prefix + "End"].position).ToArray();
            links = Enumerable.Range(0, count).Select(i => points[i + 1] - points[i]).ToArray();
            Motion = new HairMotion(kind, points.Select(World).ToArray(), original, pendulum);
        }

        internal void Apply(float dt, Rot head, Vec chest, Rot torso)
        {
            Motion.Step(dt, World(bones[0].position), head, chest, torso);
            for (int i = 0; i < bones.Length; i++)
            {
                var f = Motion.Frames[i];
                var frame = new Quaternion(f.X, f.Y, f.Z, f.W);
                var direction = Unity(Motion.Points[i + 1] - Motion.Points[i]);
                var bend = Quaternion.FromToRotation(frame * links[i], direction);
                bones[i].rotation = bend * frame * rest[i];
            }
        }
    }

    readonly Transform head, chest;
    readonly Quaternion headInverse, chestInverse;
    readonly List<Chain> chains = new List<Chain>();
    readonly HairMotion fall, left, right;
    int backContacts, frontContacts;

    public HairDriver(Transform root) : this(root, original: false) { }

    public HairDriver(Transform root, bool original) : this(root, original, pendulum: false) { }

    public HairDriver(Transform root, bool original, bool pendulum)
    {
        var rig = root.GetComponentsInChildren<Transform>().ToDictionary(b => b.name);
        head = rig["Head"];
        chest = rig["Chest"];
        headInverse = Quaternion.Inverse(head.rotation);
        chestInverse = Quaternion.Inverse(chest.rotation);
        HairMotion Bind(HairKind kind, string id, int count)
        {
            var strand = new Chain(rig, kind, id, count, original, pendulum);
            chains.Add(strand);
            return strand.Motion;
        }
        for (int i = 0; i < 5; i++)
        {
            var strand = Bind(HairKind.Fall, i.ToString(), 6);
            if (i == 2) fall = strand;
        }
        left = Bind(HairKind.Lock, "L", 4);
        right = Bind(HairKind.Lock, "R", 4);
        Bind(HairKind.Flick, "L", 3);
        Bind(HairKind.Flick, "R", 3);
        for (int i = 0; i < 3; i++) Bind(HairKind.Bangs, i.ToString(), 2);
    }

    public void Apply(float dt)
    {
        var skull = Delta(head.rotation * headInverse);
        var torso = Delta(chest.rotation * chestInverse);
        var pivot = World(chest.position);
        backContacts = frontContacts = 0;
        foreach (var chain in chains)
        {
            chain.Apply(dt, skull, pivot, torso);
            if (chain.Motion.Kind == HairKind.Fall) backContacts += chain.Motion.Contacts;
            else frontContacts += chain.Motion.Contacts;
        }
    }

    public string CsvHeader =>
        "hair_fall_x,hair_fall_y,hair_fall_z,hair_lock_l_x,hair_lock_l_y,hair_lock_l_z," +
        "hair_lock_r_x,hair_lock_r_y,hair_lock_r_z,hair_fall_lag_mm,hair_lock_lag_mm," +
        "hair_back_contacts,hair_front_contacts";

    public string CsvRow => string.Join(",", new[] {
        fall.Tip.X, fall.Tip.Y, fall.Tip.Z, left.Tip.X, left.Tip.Y, left.Tip.Z,
        right.Tip.X, right.Tip.Y, right.Tip.Z, 1000 * fall.Lag,
        1000 * Mathf.Max(left.Lag, right.Lag), backContacts, frontContacts
    }.Select(v => v.ToString("F6", CultureInfo.InvariantCulture)));
}
