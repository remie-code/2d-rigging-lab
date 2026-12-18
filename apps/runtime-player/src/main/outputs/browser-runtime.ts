import type { StageFrame } from "../../shared/stage-frame";
import type { StageOutputSink } from "../stage/stage-output";
import type { ConnectOutput } from "./output-endpoint";

// The HTTP/WS endpoint lives for the entire ON interval. Only its subscription
// to the 2D stage changes when a model is exchanged.
export function createBrowserRuntime(connect: ConnectOutput, enabled: boolean) {
  let visible = enabled;
  let target: StageOutputSink | undefined;
  let unsubscribe: (() => void) | undefined;
  let generation = 0;

  function detach() {
    generation++;
    const previous = unsubscribe;
    unsubscribe = undefined;
    previous?.();
  }

  function subscribe(sink: StageOutputSink) {
    const id = generation;
    const show = visible;
    let previousFrame: StageFrame | undefined;
    if (!show) sink.clearRuntimeExport();
    if (id !== generation) return;

    // connect replays the current frame and view before the model and live
    // values. Never retain a model here to replay across a hidden interval.
    const release = connect({
      publishRuntimeExportLoaded(...args) {
        if (id === generation && show) sink.publishRuntimeExportLoaded(...args);
      },
      clearRuntimeExport(...args) {
        if (id === generation && show) sink.clearRuntimeExport(...args);
      },
      publishActiveVariantSelection(selection) {
        if (id === generation && show) sink.publishActiveVariantSelection(selection);
      },
      publishDynamicsTuningProfile(profile) {
        if (id === generation && show) sink.publishDynamicsTuningProfile(profile);
      },
      publishLiveParameterFrame(frame) {
        if (id === generation && show) sink.publishLiveParameterFrame(frame);
      },
      clearLatestFrame() {
        if (id === generation && show) sink.clearLatestFrame();
      },
      publishStageDisplayState(state, options) {
        if (id !== generation) return;
        if (show) {
          sink.publishStageDisplayState(state, options);
          return;
        }
        const { frame } = state;
        if (previousFrame?.logicalWidth === frame.logicalWidth &&
            previousFrame.pixelWidth === frame.pixelWidth &&
            previousFrame.pixelHeight === frame.pixelHeight) return;
        previousFrame = frame;
        sink.publishStageDisplayState({
          frame, stageWindow: { bounds: null }, stageView: { transform: null }
        }, { notify: "immediate" });
      }
    });
    // A delivery error or a stop during replay can already have invalidated us.
    if (id === generation) unsubscribe = release;
    else release();
  }

  return {
    connect(sink: StageOutputSink) {
      if (target) throw new Error("Browser Source is already connected");
      target = sink;
      try {
        subscribe(sink);
      } catch (error) {
        target = undefined;
        detach();
        throw error;
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        target = undefined;
        detach();
      };
    },
    setVisible(next: boolean) {
      if (visible === next) return;
      visible = next;
      detach();
      if (target) subscribe(target);
    }
  };
}
