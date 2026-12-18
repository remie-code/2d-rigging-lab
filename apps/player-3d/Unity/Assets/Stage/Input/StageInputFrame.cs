using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using UnityEngine;

namespace RiggingLab.Stage3D.Input
{
    public enum StageInputState { Waiting, Tracking, Untracked, Stale, Disconnected }

    public readonly struct StageInputFrame
    {
        public StageInputState State { get; }
        public bool IsNewSample { get; }
        // Includes age at send and time waiting for the next sample, even while Tracking.
        public double MissingSeconds { get; }
        public StageInputSample Sample { get; }
        // Child monotonic clock, distinct from Sample.ObservedMs on the parent.
        public double ReceivedMs { get; }

        public StageInputFrame(StageInputState state, bool isNewSample, double missingSeconds, StageInputSample sample)
            : this(state, isNewSample, missingSeconds, sample, 0) { }

        internal StageInputFrame(StageInputState state, bool isNewSample, double missingSeconds,
            StageInputSample sample, double receivedMs)
        {
            State = state;
            IsNewSample = isNewSample;
            MissingSeconds = missingSeconds;
            Sample = sample;
            ReceivedMs = receivedMs;
        }
    }

    public sealed class StageInputSample
    {
        public long SampleSeq { get; }
        public double ObservedMs { get; }
        public bool Tracked { get; }
        public bool MotionMirror { get; }
        public Vector3 HeadDeg { get; }
        public Vector3 PositionM { get; }
        public Vector3 LeftEyeDeg { get; }
        public Vector3 RightEyeDeg { get; }
        public IReadOnlyDictionary<string, float> Weights { get; }
        public StageInputCalibration Calibration { get; }

        public StageInputSample(long sampleSeq, double observedMs, bool tracked, Vector3 headDeg,
            Vector3 positionM, Vector3 leftEyeDeg, Vector3 rightEyeDeg, IReadOnlyDictionary<string, float> weights,
            StageInputCalibration calibration, bool motionMirror = false)
        {
            SampleSeq = sampleSeq;
            ObservedMs = observedMs;
            Tracked = tracked;
            MotionMirror = motionMirror;
            HeadDeg = headDeg;
            PositionM = positionM;
            LeftEyeDeg = leftEyeDeg;
            RightEyeDeg = rightEyeDeg;
            var snapshot = new Dictionary<string, float>(weights.Count, StringComparer.Ordinal);
            foreach (var pair in weights) snapshot.Add(pair.Key, pair.Value);
            Weights = new ReadOnlyDictionary<string, float>(snapshot);
            Calibration = calibration;
        }
    }

    public sealed class StageInputCalibration
    {
        public long Revision { get; }
        public bool Valid { get; }
        public Vector3 HeadDeg { get; }
        public Vector3 PositionM { get; }
        public Vector3 LeftEyeDeg { get; }
        public Vector3 RightEyeDeg { get; }

        public StageInputCalibration(long revision, bool valid, Vector3 headDeg, Vector3 positionM,
            Vector3 leftEyeDeg, Vector3 rightEyeDeg)
        {
            Revision = revision;
            Valid = valid;
            HeadDeg = headDeg;
            PositionM = positionM;
            LeftEyeDeg = leftEyeDeg;
            RightEyeDeg = rightEyeDeg;
        }
    }
}
