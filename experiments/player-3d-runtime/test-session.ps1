# Exercise recorded timing and calibration without a player, network, or settings file.
$ErrorActionPreference = 'Stop'
$managed = 'C:/Program Files/Unity/Hub/Editor/2022.3.22f1/Editor/Data/Managed/UnityEngine'
$references = 'Core', 'JSONSerialize' | ForEach-Object {
    Join-Path $managed "UnityEngine.$($_)Module.dll"
}
$sources = foreach ($file in 'MotionSample.cs', 'RuntimeSession.cs') {
    'namespace SessionTest { ' + (Get-Content -Encoding UTF8 -Raw "$PSScriptRoot/Assets/$file") + [Environment]::NewLine + '}'
}
$test = @'
namespace SessionTest
{
    using System;
    using System.IO;
    using UnityEngine;

    public static class Checks
    {
        public static void Run(string directory)
        {
            var replay = new RecordedInput(directory);
            foreach (int hz in new[] { 24, 60, 120 })
            {
                int count = 0, clips = 0, tracked = 0;
                float prior = 0;
                void Reset(MotionSample neutral)
                {
                    if (neutral != replay.Neutral) throw new Exception("Wrong reference");
                    clips++;
                    prior = 0;
                }
                void Apply(MotionSample s, float dt)
                {
                    if (s.segment != clips || dt <= 0 || s.time - prior != dt)
                        throw new Exception("Wrong clip order or step");
                    count++;
                    if (s.tracked) tracked++;
                    prior = s.time;
                }
                replay.Restart(0);
                for (int i = 0; i <= 95 * hz; i++) replay.Advance((double)i / hz, Reset, Apply);
                if (count != 5699 || tracked != 5022 || clips != 7 || replay.Segment != 1)
                    throw new Exception($"Replay totals {count}, {tracked}, {clips}");
            }

            var settings = new LiveSettings();
            if (!settings.live || settings.calibrated || settings.sending ||
                settings.Neutral(replay.Neutral) != replay.Neutral) throw new Exception("Initial state");
            settings.sending = true;
            var average = new FrontCalibration();
            for (int i = 0; i <= 48; i++)
            {
                var frame = new MotionSample {
                    time = i / 60f, tracked = true, head = new Vector3(0, i % 2 == 0 ? 179 : -179, 0),
                    position = new Vector3(.05f, -.06f, -.75f)
                };
                if (average.Add(frame, settings) != (i == 48)) throw new Exception("Calibration duration");
            }
            if (!settings.sending || !settings.calibrated || Math.Abs(settings.head.y - 180) > .03f ||
                Math.Abs(settings.position.z + .75f) > .0001f) throw new Exception("Calibration mean");
            foreach (var bad in new[] { new MotionSample(), new MotionSample { tracked = true, head = new Vector3(20,0,0) },
                       new MotionSample { tracked = true, position = new Vector3(.05f,0,0) } })
            {
                var retry = new FrontCalibration();
                retry.Add(new MotionSample { tracked = true }, settings);
                try { retry.Add(bad, settings); throw new Exception("Unstable calibration accepted"); }
                catch (InvalidDataException) { }
                if (!settings.calibrated || settings.head.y < 179.9f) throw new Exception("Reference overwritten");
            }
        }
    }
}
'@
Add-Type -Path $references
Add-Type -TypeDefinition (($sources -join [Environment]::NewLine) + $test) -ReferencedAssemblies ($references + 'netstandard.dll' + 'System.Collections.dll')
[SessionTest.Checks]::Run("$PSScriptRoot/local/live-input")
'PASS 5699 samples (5022 tracked) at 24/60/120 Hz, loop, default state, calibration wrap, rejection and retention'
