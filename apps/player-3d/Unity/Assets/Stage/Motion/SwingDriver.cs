using RiggingLab.Stage3D.Format;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    // One short, independently weighted lock or ornament per pivot.
    // Integrate a tip offset in world space, always relative to the authored
    // pose of its parent, never to the previous frame's deformed joint.
    internal sealed class SwingDriver
    {
        sealed class Pivot
        {
            readonly StageSwing settings;
            readonly Transform bone;
            readonly Quaternion neutral;
            readonly Vector3 axis;
            readonly float omega, radius;
            Vector3 previous, offset, velocity;

            internal Pivot(Transform bone, StageSwing settings)
            {
                this.bone = bone;
                this.settings = settings;
                neutral = bone.localRotation;
                axis = Quaternion.Inverse(bone.rotation) * (settings.upward ? Vector3.up : Vector3.down);
                omega = 2 * Mathf.PI * settings.frequencyHz;
                radius = settings.lengthM * Mathf.Sin(settings.limitDeg * Mathf.Deg2Rad);
                previous = bone.position + bone.rotation * axis * settings.lengthM;
            }

            internal void Step(float dt)
            {
                var rotation = bone.parent.rotation * neutral;
                var direction = rotation * axis;
                var target = bone.position + direction * settings.lengthM;
                var travel = target - previous;
                previous = target;
                if (dt > .2f || travel.sqrMagnitude > .25f)
                {
                    // A teleport or suspended player has no usable impulse.
                    offset = velocity = Vector3.zero;
                }
                else
                {
                    int count = Mathf.Max(1, Mathf.CeilToInt(dt * 180));
                    float h = dt / count;
                    var gravity = Vector3.ProjectOnPlane(Vector3.down, direction)
                        * (settings.gravity * settings.lengthM);
                    var lag = Vector3.ProjectOnPlane(travel, direction) * (settings.inertia / count);
                    velocity = Vector3.ProjectOnPlane(velocity, direction);
                    offset = Vector3.ProjectOnPlane(offset, direction);
                    for (int j = 0; j < count; j++)
                    {
                        offset -= lag;
                        velocity += ((gravity - offset) * (omega * omega)
                            - velocity * (2 * settings.damping * omega)) * h;
                        offset += velocity * h;
                        if (offset.sqrMagnitude <= radius * radius) continue;
                        var normal = offset.normalized;
                        offset = normal * radius;
                        velocity -= normal * Mathf.Max(0, Vector3.Dot(normal, velocity));
                    }
                }
                float length = settings.lengthM;
                var tip = direction * Mathf.Sqrt(Mathf.Max(0, length * length - offset.sqrMagnitude)) + offset;
                bone.rotation = Quaternion.FromToRotation(direction, tip) * rotation;
            }
        }

        readonly Pivot[] pivots;
        internal SwingDriver(StageBindings bindings, StageSwing[] settings)
        {
            pivots = new Pivot[settings.Length];
            for (int i = 0; i < settings.Length; i++)
                pivots[i] = new Pivot(bindings.Bones[settings[i].role], settings[i]);
        }

        internal void Apply(float dt)
        {
            if (!(dt > 0)) return;
            foreach (var pivot in pivots) pivot.Step(dt);
        }
    }
}
