// Serialized by Playwright before loading the real renderer, with no preload, network or storage.
export function install(context) {
  const host = context.capabilities.tracking;
  const iso = "2026-01-01T00:00:00Z";
  const operations = [];
  const record = name => { operations.push(name); };
  const ok = status => ({ result: "ok", message: "", status });
  function store(value) {
    const observers = new Set();
    return {
      api: {
        getStatus: async () => value,
        onStatusChanged(fn) {
          observers.add(fn);
          return () => observers.delete(fn);
        }
      },
      set(patch) {
        value = { ...value, ...patch, ...("revision" in value ? { revision: value.revision + 1 } : {}) };
        for (const notify of observers) notify(value);
        return value;
      }
    };
  }
  // Original geometric test avatar. Leave the second registration without an image.
  const thumbnail = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" fill="#a2d9d0"/>
    <path fill="#3a485e" d="M18 48 20 15Q22 12 38 27Q50 24 62 27Q80 12 81 15L83 48C99 99 1 99 18 48"/>
    <path fill="#ffccc4" d="M24 25 33 31 25 37ZM76 25 67 31 75 37Z"/>
    <g fill="#f9edc9"><ellipse cx="35" cy="49" rx="5" ry="7"/><ellipse cx="65" cy="49" rx="5" ry="7"/></g>
    <path d="M47 56h6l-3 3zM50 58q-3 8-8 4m8-4q3 8 8 4M10 55l14 2m-14 7 14-2m66-7-14 2m14 7-14-2"
      stroke="#ffd2c4" stroke-width="2.5" stroke-linecap="round" fill="none"/>
    <path fill="#fce1a9" d="m82 70 3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/>
  </svg>`);
  const list = {
    revision: 1, characters: [{ characterId: "a", name: "アオイ", thumbnail }, { characterId: "b", name: "ヒナ" }],
    models: [
      { characterId: "a", modelId: "a2", kind: "2d", name: "春服" },
      { characterId: "a", modelId: "a3", kind: "3d", name: "夏服" },
      { characterId: "b", modelId: "b2", kind: "2d", name: "冬服" }
    ]
  };
  const chosen = id => ({ selectedModelId: id, displayedModelId: id, savedModelId: id,
    requestedModelId: id, displayedKind: id === "a3" ? "3d" : "2d" });
  const selection = store({ ...chosen(host ? "a3" : "b2"), warningMessage: null,
    supports3d: host, recent: list.models.map(({ name, ...entry }) => entry) });
  const source = { source: "ifacialmocap", transport: "udp" };
  const trackingFrame = { ...source, timestampMs: 1, blendshapes: { trackingStatus: 0.01 },
    head: { rotationEulerDeg: { x: 0, y: 0, z: 0 } } };
  const input = store({ ...source, sourceLabel: "iFacialMocap", transportLabel: "UDP",
    connectionState: "receiving", estimatedFps: 60, diagnostics: { trackingFrame },
    receivePort: 52042, localIpCandidates: [], packetCount: 1, lastPacketAgeMs: 10, lastPacketAtIso: iso });
  const activeProfile = { ...source, profileId: "demo", displayName: "テスト", createdAtIso: iso,
    updatedAtIso: iso, rangeStatus: "calibrated", calibrationSections: [] };
  const calibration = { generation: 1, phase: "ready", valid: true, profileId: "demo", revision: 1,
    tracking: "tracked", canLookForward: true, message: "" };
  const profile = store({ ...source, profileMode: "saved", activeProfileId: "demo", activeProfile,
    profiles: [activeProfile], storage: { state: "loaded", warningMessages: [] },
    temporaryDefaultsActive: false, sessionNeutral: null, calibration: null, threeDCalibration: calibration });
  const output = enabled => ({ enabled, state: enabled ? "running" : "stopped", settingsError: null, error: null });
  const outputs = store({ revision: 1, browser: output(!host), spout2: output(host), senderName: "Test",
    frameError: null, frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 } });
  const channel = store({ available: !host, autoOpen: !host, busy: false, error: null, settingsError: null,
    temporaryPort: false, endpointUrl: null, activeOverlays: [], recentEvents: [], revision: 1, updatedAtIso: iso,
    connection: host ? { kind: "closed" } : { kind: "connected", protocolVersion: 1 } });
  const runtimeExport = store({ status: "empty", loaded: false, statusLabel: "No Runtime Export loaded" });
  const focusStage = async () => { record("focusStage"); return ok({}); };
  window.runtimePlayer = {
    windows: {
      getContext: async () => context, openSettings: async () => record("settings"),
      minimize: async () => record("minimize"), close: async () => record("close")
    },
    characters: {
      read: async () => ({ list, status: await selection.api.getStatus() }),
      onStatusChanged: selection.api.onStatusChanged,
      select: async id => {
        record("select " + id);
        selection.set(chosen(id));
        profile.set({ threeDCalibration: id === "a3" ? calibration : undefined });
        return { result: "loaded" };
      }
    },
    runtimeExport: { ...runtimeExport.api, restoreLastDirectory: async () => {
      record("restore");
      return { result: "not-configured", runtimeExport: await runtimeExport.api.getStatus() };
    } },
    inputPreferences: store({ preferences: { autoReceive: true, motionMirror: true, receivePort: 52042, iphoneHost: "" },
      revision: 1, saveState: "saved" }).api,
    input: { ...input.api,
      connect: async () => { record("connect"); return input.set({ connectionState: "listening", errorMessage: undefined }); },
      disconnect: async () => { record("disconnect"); return input.set({ connectionState: "idle" }); }
    },
    inputProfile: { ...profile.api, lookForward: async request => {
      const status = await profile.api.getStatus();
      if (request?.kind !== (status.threeDCalibration ? "3d" : "2d") ||
          request.profileId !== status.activeProfileId || request.generation !== status.threeDCalibration?.generation)
        throw new Error("Wrong Look Forward target");
      record("lookForward");
      return ok(status);
    } },
    outputs: { ...outputs.api, retry: async kind => {
      record("retry " + kind);
      return outputs.set({ [kind]: output(true) });
    } },
    channel: { ...channel.api,
      openChannel: async () => { record("open"); return ok(channel.set({ connection: { kind: "open" }, error: null })); },
      closeChannel: async () => { record("stop"); return ok(channel.set({ connection: { kind: "closed" } })); }
    },
    stageView: { focusStage }, focusStage
  };
  window.probe = {
    operations,
    fixtures: { store, list, selection, input, profile, runtimeExport, outputs, channel, ok, record, iso, chosen },
    longName() {
      list.characters[host ? 0 : 1].name = "長い名前".repeat(12) + "A".repeat(90);
      selection.set({});
    },
    changeOutputs(mode) {
      const error = mode === "bothFail" ? { ...output(false), state: "error", settingsError: "読込失敗" }
        : { ...output(true), state: "error", error: "出力失敗" };
      outputs.set({ browser: mode === "bothFail" ? error : output(true),
        spout2: mode === "bothRunning" ? output(true) : error });
      if (!host) channel.set({ connection: { kind: "open" }, temporaryPort: true });
    },
    fail() {
      if (host) input.set({ connectionState: "error", errorMessage: "EADDRINUSE" });
      else channel.set({ connection: { kind: "closed" }, error: "開始できませんでした" });
      outputs.set({ [host ? "spout2" : "browser"]: { ...output(true), state: "error", error: "出力失敗" } });
    }
  };
}
