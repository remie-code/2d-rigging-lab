using RiggingLab.Stage3D.Format;
using RiggingLab.Stage3D.Input;
using UnityEngine;

namespace RiggingLab.Stage3D.Motion
{
    public sealed class StageMotion
    {
        readonly Transform root;
        readonly StageBindings bindings;
        readonly StageMotionProfile profile;
        readonly bool trackedStance;
        readonly (Transform bone, Vector3 position, Quaternion rotation)[] rest;
        readonly (SkinnedMeshRenderer skin, int index, float weight)[] shapes;
        readonly HandMotion hands;
        readonly ExpressionDriver expressions;
        bool autonomous;
        BodyDriver body;
        FaceDriver face;
        HairDriver hair;
        TieDriver tie;
        SwingDriver swings;
        long revision;
        bool motionMirror;
        float waited, observationAge;

#if STAGE_MOTION_REPLAY
        internal BodyDriver Body => body;
        internal FaceDriver Face => face;
        internal HairDriver Hair => hair;
        internal TieDriver Tie => tie;
        internal void Reset() => Restore();
#endif

        public StageMotion(Transform root, StageBindings bindings, StageMotionProfile profile,
            bool trackedStance = true)
        {
            this.root = root;
            this.bindings = bindings;
            this.profile = profile;
            // Version 2 swing roles are arbitrary and can share the leg names.
            this.trackedStance = profile.version == 1 && trackedStance;
            hands = new HandMotion(bindings);
            expressions = ExpressionDriver.Create(bindings);
            rest = new (Transform, Vector3, Quaternion)[bindings.Bones.Count];
            int i = 0;
            foreach (var bone in bindings.Bones.Values)
                rest[i++] = (bone, bone.localPosition, bone.localRotation);
            shapes = new (SkinnedMeshRenderer, int, float)[bindings.Shapes.Count];
            i = 0;
            foreach (var shape in bindings.Shapes)
            {
                var skin = bindings.ShapeRenderers[shape.Key];
                shapes[i++] = (skin, shape.Value, skin.GetBlendShapeWeight(shape.Value));
            }
            // Detect invalid rig geometry before the player can announce readiness.
            InitializeDynamics();
        }

        void InitializeDynamics()
        {
            if (profile.version == 2)
            {
                swings = new SwingDriver(bindings, profile.swings);
                return;
            }
            hair = new HairDriver(bindings, profile.hair);
            tie = new TieDriver(bindings, profile.tie);
        }

        void Restore()
        {
            foreach (var joint in rest)
            {
                joint.bone.localPosition = joint.position;
                joint.bone.localRotation = joint.rotation;
            }
            foreach (var shape in shapes)
                shape.skin.SetBlendShapeWeight(shape.index, shape.weight);
            body = null;
            face = null;
            InitializeDynamics();
            waited = observationAge = 0;
        }

        // A child session owns one input source. Changing back requires a fresh session.
        internal void ActivateAutonomous()
        {
            if (autonomous) return;
            hands.RestoreBase();
            Restore();
            autonomous = true;
        }

        // Finish an evaluated autonomous pose without requiring a tracking calibration.
        internal void TickAutonomous(float startled, float wrySmile, float dt)
        {
            if (!autonomous || !(dt > 0) || float.IsInfinity(dt)) return;
            expressions?.Apply(Mathf.Clamp01(startled), Mathf.Clamp01(wrySmile));
            ApplyDynamics(dt);
        }

        public void Tick(StageInputFrame frame, float dt) => Tick(frame, default, dt);

        // May be called for additional ordered observations between two presentation ticks.
        public void ObserveHands(StageHandFrame frame)
        {
            if (!autonomous) hands.Observe(frame);
        }

        public void Tick(StageInputFrame frame, StageHandFrame handFrame, float dt)
        {
            if (autonomous) return;
            hands.RestoreBase();
            hands.Observe(handFrame);
            TickFace(frame, dt);
            if (dt > 0 && !float.IsInfinity(dt)) hands.Apply(handFrame, dt);
        }

        void TickFace(StageInputFrame frame, float dt)
        {
            var sample = frame.Sample;
            if (sample != null)
            {
                var neutral = sample.Calibration;
                if (body != null && (!neutral.Valid || neutral.Revision != revision)) Restore();
                if (!neutral.Valid) return;
                if (body == null)
                {
                    revision = neutral.Revision;
                    motionMirror = sample.MotionMirror;
                    body = new BodyDriver(root, bindings, profile.body, neutral, trackedStance);
                    face = new FaceDriver(root, bindings, profile.face, neutral);
                }
                else if (motionMirror != sample.MotionMirror)
                {
                    // Reorient the filter history once. Keep breathing, speech, eyelids,
                    // tracking loss and world-space hair/tie inertia continuous.
                    motionMirror = sample.MotionMirror;
                    body.ReverseHorizontal();
                    face.ReverseHorizontal();
                }
            }
            if (body == null || !(dt > 0) || float.IsInfinity(dt)) return;

            bool tracking = frame.State == StageInputState.Tracking && sample != null && sample.Tracked;
            bool fresh = tracking && frame.IsNewSample;
            // An interrupted render loop may resume with a fresh sample already in the inbox.
            // Advance the interruption as missing time before restarting the observation filters.
            if (fresh && dt > .1f)
            {
                const float resumeStep = 1 / 60f;
                Advance(null, false, false, dt - resumeStep, observationAge);
                dt = resumeStep;
                waited = observationAge = 0;
            }

            // The first missing tick must include the age of the last fresh observation
            // at consumption. Later ticks already account for that age in the filters.
            // Only a short wait between fresh observations counts towards active response.
            float carry = fresh ? (waited + dt <= FaceResponse.HoldSec ? waited : 0) : observationAge;
            Advance(sample, fresh, tracking, dt, carry);
            observationAge = fresh ? (float)frame.MissingSeconds : 0;
            waited = tracking && !fresh && frame.MissingSeconds <= FaceResponse.HoldSec ? waited + dt : 0;
        }

        void Advance(StageInputSample sample, bool fresh, bool tracking, float dt, float carry)
        {
            body.Apply(sample, fresh, tracking, dt, carry);
            face.Apply(sample, fresh, dt, carry);
            ApplyDynamics(dt);
        }

        // Called after body and face. A recorded performance can drive those
        // joints directly and still use exactly the same secondary motion.
        internal void ApplyDynamics(float dt)
        {
            if (swings != null) swings.Apply(dt);
            else
            {
                hair.Apply(dt);
                tie.Apply(dt);
            }
        }
    }
}
