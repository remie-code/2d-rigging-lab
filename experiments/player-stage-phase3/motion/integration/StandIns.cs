using System;
using RiggingLab.Stage3D.Format;

namespace RiggingLab.Stage3D.Input
{
    public readonly struct StageHandFrame { }
}

namespace RiggingLab.Stage3D.Motion
{
    // This CPU fixture only drives face input. Hand tests use Unity's real transform hierarchy.
    internal sealed class HandMotion
    {
        internal HandMotion(StageBindings bindings) { }
        internal void RestoreBase() { }
        internal void Observe(Input.StageHandFrame frame) { }
        internal void Apply(Input.StageHandFrame frame, float dt) { }
    }

    // This fixture exercises the version 1 rig only.
    internal sealed class SwingDriver
    {
        internal SwingDriver(StageBindings bindings, StageSwing[] swings) => throw new NotSupportedException();
        internal void Apply(float dt) => throw new NotSupportedException();
    }

    // Only record ordering and elapsed time. Hair and tie solvers have their own CPU tests.
    internal sealed class HairDriver
    {
        internal double Seconds;
        internal HairDriver(StageBindings bindings, StageHairProfile profile) { }
        internal void Apply(float dt) { Seconds += dt; }
    }

    internal sealed class TieDriver
    {
        internal double Seconds;
        internal TieDriver(StageBindings bindings, StageTieProfile profile) { }
        internal void Apply(float dt) { Seconds += dt; }
    }
}
