using System.Collections.Generic;
using UnityEngine;

namespace RiggingLab.Stage3D.Format
{
    public static class StageFormat
    {
        public static IEnumerable<string> FingerRoles
        {
            get
            {
                foreach (string side in new[] { ".L", ".R" })
                foreach (string digit in new[] { "Thumb", "Index", "Middle", "Ring", "Little" })
                for (int i = 1; i <= 3; ++i) yield return digit + i + side;
            }
        }
    }
    public sealed class StageCalibrationBindings
    {
        public StageCalibration Calibration = new StageCalibration();
        public readonly Dictionary<string, Transform> Legs = new Dictionary<string, Transform>();
        public bool HasPlantedFeet => Legs.Count == 4;
        public bool HasChinRight => Calibration.contacts.chinRight != null;
    }
    public sealed class StageCalibration
    {
        public float heightM;
        public StageRestRotation[] rest;
        public StageContacts contacts = new StageContacts();
    }
    public sealed class StageRestRotation { public string role; public float[] rotation; }
    public sealed class StageContacts { public StageChinContact chinRight; }
    public sealed class StageChinContact { public float[] headPointM, handPointM, wristRotation, elbowDirection; }
}
