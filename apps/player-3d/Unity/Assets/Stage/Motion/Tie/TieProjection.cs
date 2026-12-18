#if STAGE_MOTION_REPLAY
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // Replay-only screen for the reference garment geometry. Never use a sampled mesh or the result to drive motion.
    internal sealed class TieProjection
    {
        readonly SkinnedMeshRenderer garment;
        readonly List<Vector3> points = new List<Vector3>();
        readonly List<int> blade = new List<int>();
        readonly List<int> shirt = new List<int>();

        void Bake(Matrix4x4 frame)
        {
            var mesh = new Mesh();
            try
            {
                garment.BakeMesh(mesh);
                mesh.GetVertices(points);
                var matrix = frame * garment.transform.localToWorldMatrix;
                for (int i = 0; i < points.Count; i++)
                    points[i] = matrix.MultiplyPoint3x4(points[i]);
            }
            finally { Object.Destroy(mesh); }
        }

        internal TieProjection(SkinnedMeshRenderer skin, Dictionary<string, Transform> rig)
        {
            garment = skin;
            Bake(Matrix4x4.identity);
            var tieBones = new HashSet<Transform> {
                rig["TieRoot"], rig["TieChest"], rig["Tie01"], rig["Tie02"], rig["Tie03"], rig["Tie04"]
            };
            var tie = skin.bones.Select(tieBones.Contains).ToArray();
            var weights = skin.sharedMesh.boneWeights.Select(w =>
                (tie[w.boneIndex0] ? w.weight0 : 0) + (tie[w.boneIndex1] ? w.weight1 : 0) +
                (tie[w.boneIndex2] ? w.weight2 : 0) + (tie[w.boneIndex3] ? w.weight3 : 0)).ToArray();
            // The rest-pose seam spans 1.308918..1.309062 m. Include its
            // last four vertices too, as in the 232-point Play Mode screen.
            for (int i = 0; i < points.Count; i++)
                if (weights[i] > .95f && points[i].y < 1.3091f) blade.Add(i);
            var indices = skin.sharedMesh.triangles;
            for (int i = 0; i < indices.Length; i += 3)
            {
                int k = indices[i];
                var p = points[k];
                if (weights[k] < .001f && p.z > .025f && p.y > .935f && p.y < 1.315f && Mathf.Abs(p.x) < .12f)
                    for (int j = 0; j < 3; j++) shirt.Add(indices[i + j]);
            }
            if (blade.Count != 232 || shirt.Count != 1842 * 3)
                throw new System.InvalidOperationException($"Knot geometry: {blade.Count} vertices, {shirt.Count/3} triangles");
        }

        internal string Measure(Vector3 knot, Quaternion inverse)
        {
            Bake(Matrix4x4.Rotate(inverse) * Matrix4x4.Translate(-knot));
            int seen = 0, overlap = 0;
            float min = float.PositiveInfinity;
            foreach (int index in blade)
            {
                var p = points[index];
                float gap = float.PositiveInfinity;
                for (int i = 0; i < shirt.Count; i += 3)
                {
                    var a = points[shirt[i]];
                    var b = points[shirt[i + 1]];
                    var c = points[shirt[i + 2]];
                    if (p.y < a.y && p.y < b.y && p.y < c.y || p.y > a.y && p.y > b.y && p.y > c.y ||
                        p.x < a.x && p.x < b.x && p.x < c.x || p.x > a.x && p.x > b.x && p.x > c.x) continue;
                    var e = b - a;
                    var h = c - a;
                    var d = p - a;
                    float det = e.x * h.y - e.y * h.x;
                    if (Mathf.Abs(det) < 1e-10f) continue;
                    float u = (d.x * h.y - d.y * h.x) / det;
                    float v = (e.x * d.y - e.y * d.x) / det;
                    if (u >= 0 && v >= 0 && u + v <= 1) gap = Mathf.Min(gap, d.z - u * e.z - v * h.z);
                }
                if (!float.IsInfinity(gap)) seen++;
                if (gap < -.0001f) overlap++;
                min = Mathf.Min(min, gap);
            }
            if (seen == 0) throw new System.InvalidOperationException("No projected tie vertices over the shirt");
            return System.FormattableString.Invariant($"{min*1000:F4},{overlap},{seen}");
        }
    }
}
#endif
