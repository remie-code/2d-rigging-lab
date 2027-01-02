using System.Linq;
using RiggingLab.Stage3D.Format;
using UnityEngine;
using Vec = System.Numerics.Vector3;
using Rot = System.Numerics.Quaternion;

namespace RiggingLab.Stage3D.Motion
{
    internal sealed class TieDriver
    {
        readonly Transform chest;
        readonly Transform[] bones;
        readonly Quaternion[] rest;
        readonly Quaternion chestInverse;
        readonly TieMotion motion;
        readonly Vector3 axis;
#if STAGE_MOTION_REPLAY
        readonly TieProjection projection;
        readonly Vector3 end;
#endif

        static Vec Read(Vector3 p) => new Vec(p.x, p.y, p.z);
        static Vector3 Write(Vec p) => new Vector3(p.X, p.Y, p.Z);

        static Vector3 Vector(float[] xyz) => new Vector3(xyz[0], xyz[1], xyz[2]);

        internal TieDriver(StageBindings bindings, StageTieProfile profile)
        {
            var rig = bindings.Bones;
            chest = rig["Chest"];
            chestInverse = Quaternion.Inverse(chest.rotation);
            bones = new[] { rig["Tie01"], rig["Tie02"], rig["Tie03"], rig["Tie04"] };
            rest = bones.Select(t => t.rotation).ToArray();
            axis = Vector(profile.localAxis);
            var endpoint = bones[3].InverseTransformVector(Vector(profile.endOffsetM));
            var links = new Vec[4];
            for (int i = 0; i < 3; i++) links[i] = Read(bones[i + 1].position - bones[i].position);
            links[3] = Read(bones[3].TransformVector(endpoint));
            motion = new TieMotion(Read(bones[0].position), Read(rig["TieChest"].position), links, profile);
#if STAGE_MOTION_REPLAY
            end = endpoint;
            // The mesh comparison is specific to the reference garment used by the pendulum replay.
            var args = System.Environment.GetCommandLineArgs();
            if (System.Array.IndexOf(args, "-stageBindingProbe") < 0 && System.Array.IndexOf(args, "-stageStanceProbe") < 0)
                projection = new TieProjection(bindings.Renderers["Garment"], rig);
#endif
        }

        Quaternion Frame => chest.rotation * chestInverse;

        internal void Apply(float dt)
        {
            var frame = Frame;
            motion.Step(dt, Read(bones[0].position), new Rot(frame.x, frame.y, frame.z, frame.w));
            for (int i = 0; i < 4; i++)
            {
                // Align the authored blade axis while retaining chest twist.
                var bind = frame * rest[i];
                bones[i].rotation = Quaternion.FromToRotation(bind * axis, Write(motion.Direction[i])) * bind;
            }
        }

#if STAGE_MOTION_REPLAY
        internal string CsvHeader => "tie_tip_x_mm,tie_tip_y_mm,tie_tip_z_mm,tie_world_z_mm," +
            "tie_upper_z_mm,tie_chest_gap_mm,tie_mid_gap_mm,tie_speed_mm_s";

        internal string CsvRow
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

        internal string ProjectionHeader => "tie_mesh_gap_mm,tie_mesh_overlap,tie_mesh_seen";
        internal string ProjectionRow => projection.Measure(bones[0].position, Quaternion.Inverse(Frame));
#endif
    }
}
