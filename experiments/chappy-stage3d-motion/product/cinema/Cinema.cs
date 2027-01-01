using System;
using System.IO;
using UnityEngine;
using static UnityEngine.Mathf;
using Q = UnityEngine.Quaternion;
using V = UnityEngine.Vector3;

// Offline extension of Stay, ScreenFilm and AudienceFilm. The reactive part of
// gaze/run.py (the terms driven by eyes and head) belongs to the live player.
public static partial class Act34
{
    static void CinemaPosture(float t, int shot)
    {
        float pitch;
        if (shot == 1)
        {
            float lean = S(t, 1.83f, 4.61f), ease = S(t, 17.81f, 20.89f);
            float lift = S(t, 1.53f, 4.29f), settle = S(t, 4.35f, 6.18f), release = S(t, 17.9f, 21.18f);
            pitch = -3.11f * lean + 1.2f * ease - 4.9f * lift + 1.32f * settle + 1.25f * release;
        }
        else if (shot == 0)
            pitch = -(2.5f + 1.75f * S(t, 1.32f, 3.75f) - 2.9f * S(t, 1.65f, 4.44f) + .55f * S(t, 5, 6.6f));
        else
            pitch = -(2.4f + 1.9f * S(t, 1.03f, 3.95f) - 1.1f * S(t, 17.89f, 20.86f)
                + .8f * Pulse(t, 7.2f, 8.65f, 11.45f));

        var head = rig["Head"];
        var neck = rig["Neck"];
        var palm = rig["Hand.R"];
        var localWrist = head.InverseTransformPoint(palm.position);
        var grip = Q.Inverse(head.rotation) * palm.rotation;
        var turn = Q.Euler(pitch - 5, shot == 0 ? 0 : shot == 1 ? 10 : 9, 0);
        var dest = turn * head.rotation;
        neck.rotation = Q.Slerp(Q.identity, turn, .55f) * neck.rotation;
        head.rotation = dest;

        // Preserve AudienceFilm's approach before the shared runtime constraint
        // takes over. Do not record the per-game screen coordinates in the arm.
        if (shot != 0 || t <= 3.1f) return;
        var a = rig["UpperArm.R"];
        var b = rig["LowerArm.R"];
        float w = S(t, 3.1f, 4.12f);
        var target = V.Lerp(palm.position, head.TransformPoint(localWrist) + head.forward * .002f, w);
        var rotation = Q.Slerp(palm.rotation, head.rotation * grip, w);
        var line = target - a.position;
        var upper = b.position - a.position;
        var lower = palm.position - b.position;
        float d = line.magnitude, along = (d * d + upper.sqrMagnitude - lower.sqrMagnitude) / (2 * d);
        var elbow = line.normalized * along + V.ProjectOnPlane(upper, line).normalized
            * Sqrt(Max(0, upper.sqrMagnitude - along * along));
        a.rotation = Q.FromToRotation(upper, elbow) * a.rotation;
        b.rotation = Q.FromToRotation(palm.position - b.position, target - b.position) * b.rotation;
        palm.rotation = rotation;
    }

    public static void AuthorCinema()
    {
        Start();
        if (actor.transform.rotation != Q.identity || binding.Fingers.Count != 30)
            throw new InvalidDataException("Expected 35-lite with W1 finger bindings");
        for (int shot = 0; shot < 3; shot++)
        {
            int mode = 2 - shot;
            var held = new Act(t => Watch(t, mode), 4.5f, 1, 2, 90, 1, shot == 0);
            Link contact = null;
            void PoseFrame(float t)
            {
                if (shot != 0 || t <= 4.5f) Watch(t, mode);
                if (shot == 0 && t == 4.5f) contact = new Link(held, held);
                if (shot == 0 && t >= 4.5f) contact.Tick(t - 4.5f);
                CinemaPosture(t, shot);
            }
            SampleAct(shot, new Act(PoseFrame, 0, 1, 2, 0, 1), 750, 30);
        }
        Debug.Log("W4 sampled three cinema postures");
    }
}
