using System.Collections.Generic;
#if STAGE_MOTION_REPLAY
using System.Globalization;
#endif
using System.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;
using Vec = System.Numerics.Vector3;
using Rot = System.Numerics.Quaternion;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class HairDriver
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
                           StageHairProfile profile)
            {
                string prefix = kind + id + "_";
                bones = Enumerable.Range(1, count).Select(i => rig[prefix + i]).ToArray();
                rest = bones.Select(b => b.rotation).ToArray();
                var points = bones.Select(b => b.position).Append(rig[prefix + "End"].position).ToArray();
                links = Enumerable.Range(0, count).Select(i => points[i + 1] - points[i]).ToArray();
                Motion = new HairMotion(kind, points.Select(World).ToArray(), profile);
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
#if STAGE_MOTION_REPLAY
        HairMotion fall, left, right;
        int backContacts, frontContacts;
#endif

        internal HairDriver(StageBindings bindings, StageHairProfile profile)
        {
            var rig = bindings.Bones;
            head = rig["Head"];
            chest = rig["Chest"];
            headInverse = Quaternion.Inverse(head.rotation);
            chestInverse = Quaternion.Inverse(chest.rotation);
            void Bind(HairKind kind, string id, int count)
            {
                var strand = new Chain(rig, kind, id, count, profile);
                chains.Add(strand);
#if STAGE_MOTION_REPLAY
                if (kind == HairKind.Fall && id == "2") fall = strand.Motion;
                if (kind == HairKind.Lock && id == "L") left = strand.Motion;
                if (kind == HairKind.Lock && id == "R") right = strand.Motion;
#endif
            }
            for (int i = 0; i < 5; i++) Bind(HairKind.Fall, i.ToString(), 6);
            Bind(HairKind.Lock, "L", 4);
            Bind(HairKind.Lock, "R", 4);
            Bind(HairKind.Flick, "L", 3);
            Bind(HairKind.Flick, "R", 3);
            for (int i = 0; i < 3; i++) Bind(HairKind.Bangs, i.ToString(), 2);
        }

        internal void Apply(float dt)
        {
            // Bound the substeps after a stall, matching the tie's catch-up window.
            dt = System.Math.Min(dt, .25f);
            var skull = Delta(head.rotation * headInverse);
            var torso = Delta(chest.rotation * chestInverse);
            var pivot = World(chest.position);
#if STAGE_MOTION_REPLAY
            backContacts = frontContacts = 0;
#endif
            foreach (var chain in chains)
            {
                chain.Apply(dt, skull, pivot, torso);
#if STAGE_MOTION_REPLAY
                if (chain.Motion.Kind == HairKind.Fall) backContacts += chain.Motion.Contacts;
                else frontContacts += chain.Motion.Contacts;
#endif
            }
        }

#if STAGE_MOTION_REPLAY
        internal string CsvHeader =>
            "hair_fall_x,hair_fall_y,hair_fall_z,hair_lock_l_x,hair_lock_l_y,hair_lock_l_z," +
            "hair_lock_r_x,hair_lock_r_y,hair_lock_r_z,hair_fall_lag_mm,hair_lock_lag_mm," +
            "hair_back_contacts,hair_front_contacts";

        internal string CsvRow => string.Join(",", new[] {
            fall.Tip.X, fall.Tip.Y, fall.Tip.Z, left.Tip.X, left.Tip.Y, left.Tip.Z,
            right.Tip.X, right.Tip.Y, right.Tip.Z, 1000 * fall.Lag,
            1000 * Mathf.Max(left.Lag, right.Lag), backContacts, frontContacts
        }.Select(v => v.ToString("F6", CultureInfo.InvariantCulture)));
#endif
    }
}
