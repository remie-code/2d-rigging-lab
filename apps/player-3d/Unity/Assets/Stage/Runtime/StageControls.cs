#if STAGE_HOST
using System.IO;
using Newtonsoft.Json.Linq;
using RiggingLab.Stage3D.Contract;

namespace RiggingLab.Stage3D.Runtime
{
    // Frame/view values are already JSON type checked by the transport.
    static class StageControls
    {
        public static StageFrame Frame(JToken token)
        {
            if ((int)token["logicalHeight"] != 1920) throw new InvalidDataException("Invalid logical height");
            return new StageFrame((int)token["logicalWidth"], (int)token["pixelWidth"], (int)token["pixelHeight"]);
        }

        public static StageView View(JToken token)
        {
            if ((string)token["coordinateSpace"] != StageView.Space) throw new InvalidDataException("Invalid coordinate space");
            return new StageView((float)token["zoomScale"], (float)token["pan"]["x"], (float)token["pan"]["y"]);
        }

        public static JObject Edit(StageView view, long revision) => new JObject {
            ["type"] = "viewChanged", ["baseRevision"] = revision,
            ["view"] = new JObject {
                ["coordinateSpace"] = StageView.Space, ["zoomScale"] = view.zoomScale,
                ["pan"] = new JObject { ["x"] = view.pan.x, ["y"] = view.pan.y }
            }
        };

        public static JObject Reply(string type, long seq) => new JObject { ["type"] = type, ["replyTo"] = seq };

        public static JObject Error(string code, long replyTo)
        {
            // Only the fixed error code crosses IPC. Details stay in the local player log.
            var error = new JObject { ["type"] = "error", ["code"] = code, ["message"] = code };
            if (replyTo > 0) error["replyTo"] = replyTo;
            return error;
        }
    }
}
#endif
