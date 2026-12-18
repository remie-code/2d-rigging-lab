using System.Linq;
using UnityEngine;
using Vec = System.Numerics.Vector3;
using Rot = System.Numerics.Quaternion;

public sealed class TieDriver
{
    readonly Transform chest;
    readonly Transform[] bones;
    readonly Quaternion[] rest;
    readonly Quaternion chestInverse;
    readonly TieMotion motion;
    readonly TieProjection projection;
    readonly Vector3 end;

    static Vec Read(Vector3 p) => new Vec(p.x, p.y, p.z);
    static Vector3 Write(Vec p) => new Vector3(p.X, p.Y, p.Z);

    public TieDriver(Transform root)
    {
        var rig = root.GetComponentsInChildren<Transform>().ToDictionary(t => t.name);
        chest = rig["Chest"];
        chestInverse = Quaternion.Inverse(chest.rotation);
        bones = new[] { rig["Tie01"], rig["Tie02"], rig["Tie03"], rig["Tie04"] };
        rest = bones.Select(t => t.rotation).ToArray();
        // Same virtual endpoint used to measure the v31 knot-review blade.
        end = bones[3].InverseTransformVector(new Vector3(0, -.066f, .004f));
        var links = new Vec[4];
        for (int i = 0; i < 3; i++) links[i] = Read(bones[i + 1].position - bones[i].position);
        links[3] = Read(bones[3].TransformVector(end));
        motion = new TieMotion(Read(bones[0].position), Read(rig["TieChest"].position), links);
        projection = new TieProjection(root.GetComponentsInChildren<SkinnedMeshRenderer>()
            .Single(s => s.name == "R30_Garment"));
    }

    Quaternion Frame => chest.rotation * chestInverse;

    public void Apply(float dt)
    {
        var frame = Frame;
        motion.Step(dt, Read(bones[0].position), new Rot(frame.x, frame.y, frame.z, frame.w));
        for (int i = 0; i < 4; i++)
        {
            // The rig's local +Y follows the blade. Retain chest twist.
            var bind = frame * rest[i];
            bones[i].rotation = Quaternion.FromToRotation(bind * Vector3.up, Write(motion.Direction[i])) * bind;
        }
    }

    public string CsvHeader => "tie_tip_x_mm,tie_tip_y_mm,tie_tip_z_mm,tie_world_z_mm," +
        "tie_upper_z_mm,tie_chest_gap_mm,tie_mid_gap_mm,tie_speed_mm_s";

    public string CsvRow
    {
        get
        {
            var knot = bones[0].position;
            var offset = (bones[3].TransformPoint(end) - knot) * 1000;
            var tip = Quaternion.Inverse(Frame) * offset;
            float top = (bones[1].position.z - knot.z) * 1000;
            return System.FormattableString.Invariant(
                $"{tip.x:F4},{tip.y:F4},{tip.z:F4},{offset.z:F4},{top:F4},{motion.Gap[0]*1000:F4},{motion.Gap[1]*1000:F4},{motion.Speed*1000:F4}");
        }
    }

    public string ProjectionHeader => "tie_mesh_gap_mm,tie_mesh_overlap,tie_mesh_seen";
    public string ProjectionRow => projection.Measure(bones[0].position, Quaternion.Inverse(Frame));
}
