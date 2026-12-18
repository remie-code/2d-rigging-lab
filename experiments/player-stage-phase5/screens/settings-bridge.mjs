// This function runs before the product settings bundle. All state dies with this page.
export function setup(context) {
  const host = context.capabilities.tracking;
  const api = window.runtimePlayer;
  const probe = window.probe;
  const { store, list, selection, input, profile, runtimeExport, outputs, channel, ok, record, iso, chosen } = probe.fixtures;
  const loaded = { modelDisplayName: host ? "春服" : "冬服", packageId: host ? "spring" : "winter",
    packageRevision: 2, loadedAtIso: iso };
  const summary = { ...loaded, drawableCount: 42, meshCount: 16, parameterCount: 24, maskCount: 3 };
  const model = runtimeExport.set({ state: "loaded", status: "loaded", loaded: true, loadedAtIso: iso,
    statusLabel: "読み込み済み", summary, warningMessages: [] });
  selection.set(chosen(host ? "a2" : "b2"));
  const person = { profileId: "demo", displayName: "配信用", source: "ifacialmocap", transport: "udp",
    rangeStatus: "calibrated", createdAtIso: iso, updatedAtIso: iso,
    calibrationSections: ["head-rotation", "eyes-mouth", "head-position-left-right", "head-position-near-far"]
      .map((key, i) => ({ key, label: ["顔の向き", "目と口", "頭の位置（左右）", "頭の位置（前後）"][i],
        status: i === 3 ? "missing" : "ready" })) };
  profile.set({ activeProfile: person, profiles: [person], threeDCalibration: undefined });
  input.set({ localIpCandidates: ["192.0.2.4"], remote: { address: "192.0.2.5", port: 52042 } });
  api.input.getDiagnostics = async () => (await input.api.getStatus()).diagnostics;
  api.input.onDiagnosticsChanged = receive => input.api.onStatusChanged(value => receive(value.diagnostics));
  api.input.copyDiagnostics = async () => { record("copy input"); return api.input.getDiagnostics(); };
  api.runtimeExport.openDirectory = async () => { record("open directory"); return { result: "canceled" }; };
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => {
    if (!text) throw new Error("Empty clipboard");
    record("clipboard");
  } } });

  const changes = store({});
  Object.assign(api.characters, {
    onListChanged: changes.api.onStatusChanged,
    edit: async request => {
      const { action, name, characterId, modelId, expectedRevision } = request;
      const id = characterId || modelId || "test";
      record(action);
      if (action !== "addCharacter" && expectedRevision !== list.revision)
        return { result: "error", message: "一覧が変更されました" };
      if (action === "addCharacter") list.characters.push({ characterId: id, name });
      else if (action === "renameCharacter") list.characters.find(x => x.characterId === id).name = name;
      else if (action === "renameModel") list.models.find(x => x.modelId === id).name = name;
      else if (action === "removeCharacter" && id === "test") list.characters = list.characters.filter(x => x.characterId !== id);
      else if (action === "clearThumbnail") delete list.characters.find(x => x.characterId === id).thumbnail;
      else return { result: "canceled" };
      list.revision++;
      changes.set({});
      return { result: "saved", id };
    },
    register: async request => { record("register " + request.kind); return { result: "canceled" }; },
    retry: async () => { record("selection retry"); return selection.set({ errorMessage: null }); }
  });
  const groups = [["color", "配色", "singleSelect", ["白", "青"]], ["accessory", "小物", "multiToggle", ["リボン"]]]
    .map(([variantGroupId, displayName, mode, options]) => ({ variantGroupId, displayName, mode,
      variants: options.map((name, i) => ({ variantId: name, displayName: name, active: name === "白" })) }));
  const variants = store({ groups, generation: 7, state: "ready", controlsEnabled: true, statusLabel: "準備完了" });
  const changeVariant = async ({ variantGroupId, variantId, active, generation }) => {
    if (generation !== 7) throw new Error("Wrong variant generation");
    const next = structuredClone((await variants.api.getStatus()).groups);
    const group = next.find(g => g.variantGroupId === variantGroupId);
    record(group.mode);
    for (const item of group.variants) {
      if (group.mode === "singleSelect") item.active = item.variantId === variantId;
      else if (item.variantId === variantId) item.active = active ?? !item.active;
    }
    return ok(variants.set({ groups: next }));
  };
  api.variants = { ...variants.api, selectSingle: changeVariant, toggleMulti: changeVariant,
    resetToDefault: async ({ generation }) => {
      if (generation !== 7) throw new Error("Wrong reset generation");
      record("reset variants");
      return ok(variants.set({ groups }));
    } };

  const preferences = store({ preferences: { autoReceive: true, motionMirror: true, receivePort: 52042, iphoneHost: "" },
    revision: 1, saveState: "saved" });
  api.inputPreferences = { ...preferences.api, update: async patch => {
    record("preferences " + Object.keys(patch).join(","));
    const failed = probe.failSave;
    probe.failSave = false;
    return preferences.set({ preferences: { ...(await preferences.api.getStatus()).preferences, ...patch },
      saveState: failed ? "save-error" : "saved", errorMessage: failed ? "保存に失敗しました" : undefined });
  }, retrySave: async () => { record("retry preferences"); return preferences.set({ saveState: "saved", errorMessage: undefined }); },
  reload: async () => { record("reload preferences"); return preferences.set({ saveState: "saved", errorMessage: undefined }); } };
  Object.assign(api.inputProfile, {
    useTemporaryDefaults: async () => { record("temporary"); return ok(profile.set({
      activeProfile: null, activeProfileId: null, temporaryDefaultsActive: true, profileMode: "temporary-defaults" })); },
    setActiveProfile: async ({ profileId }) => {
      if (profileId !== person.profileId) throw new Error("Wrong profile");
      record("profile");
      return ok(profile.set({ activeProfile: person, activeProfileId: profileId, temporaryDefaultsActive: false, profileMode: "saved" }));
    },
    startCalibration: async request => {
      record("calibrate " + (request.section ?? request.mode));
      const prompt = { key: "look-forward", label: "正面", status: "waiting", sampleCount: 0,
        requiredSampleCount: 1, message: "正面を向いてください" };
      const prompts = [prompt, { ...prompt, key: "face-left", label: "左" }];
      return ok(profile.set({ calibration: { ...request, sessionId: "demo", startedAtIso: iso, displayName: "配信用",
        targetProfileId: request.mode === "full" ? undefined : "demo",
        currentPromptIndex: 0, currentPrompt: prompt, prompts, completedPromptCount: 0,
        totalPromptCount: prompts.length, canFinish: false } }));
    },
    advanceCalibrationPrompt: async () => {
      record("next");
      const { calibration } = await profile.api.getStatus();
      return ok(profile.set({ calibration: { ...calibration, currentPromptIndex: 1, currentPrompt: calibration.prompts[1] } }));
    },
    recordCalibrationSample: async () => {
      record("sample");
      const { calibration } = await profile.api.getStatus();
      const prompt = { ...calibration.currentPrompt, status: "ok", sampleCount: 1, message: "記録しました" };
      const count = calibration.currentPromptIndex + 1;
      return ok(profile.set({ calibration: { ...calibration, currentPrompt: prompt,
        prompts: calibration.prompts.map((item, i) => i === calibration.currentPromptIndex ? prompt : item),
        completedPromptCount: count, canFinish: count === calibration.totalPromptCount } }));
    },
    finishCalibration: async () => { record("finish"); return ok(profile.set({ calibration: null })); },
    cancelCalibration: async () => { record("cancel"); return ok(profile.set({ calibration: null })); }
  });
  const stage = store({
    stageWindow: { windowState: "created", bounds: { x: 10, y: 20, width: 540, height: 960 } },
    stageView: { renderStatus: { status: "ready", statusLabel: "表示中", message: "", details: [], tone: "success", updatedAtIso: iso },
      transform: { pan: { x: 3, y: 4 }, zoomScale: 1.2, coordinateSpace: "stage-frame-center-v2" } },
    stageMotion: { settings: { enabled: true, horizontal: { strengthPx: 80, limitPx: 120, invert: false },
      scale: { strength: 0.06, limit: 0.1, invert: false }, deadZone: 0.03, reaction: 8 } },
    persistence: { status: "saved", statusLabel: "保存済み", storageLabel: "", updatedAtIso: iso, warningMessages: [] },
    capture: { arrangeModeEnabled: false, clickThroughEnabled: false, alwaysOnTopEnabled: false, windowTitle: "Stage",
      background: "transparent", stageUi: "hidden" }
  });
  const changeStage = key => async value => {
    record(key);
    const { capture, stageView } = await stage.api.getStatus();
    if (key === "centerModel" || key === "resetView") return ok(stage.set({ stageView: { ...stageView,
      transform: { ...stageView.transform, pan: { x: 0, y: 0 }, zoomScale: key === "resetView" ? 1 : stageView.transform.zoomScale } } }));
    const next = { ...capture, [key]: value };
    if (key === "arrangeModeEnabled" && value) next.clickThroughEnabled = false;
    if (key === "clickThroughEnabled" && value) next.arrangeModeEnabled = false;
    next.stageUi = next.arrangeModeEnabled ? "arrange-overlay-visible" : "hidden";
    return ok(stage.set(key === "copyWindowTitle" ? {} : { capture: next }));
  };
  Object.assign(api.stageView, {
    getState: stage.api.getStatus, onStateChanged: stage.api.onStatusChanged,
    retryWindowSave: async () => {
      record("retry window");
      return stage.set({ persistence: { ...(await stage.api.getStatus()).persistence, status: "saved" } });
    },
    getStatus: async () => (await stage.api.getStatus()).stageView.renderStatus,
    getRenderMetrics: async () => null, onRenderMetricsChanged: () => () => {},
    resetView: changeStage("resetView"), centerModel: changeStage("centerModel"),
    setArrangeMode: changeStage("arrangeModeEnabled"), setClickThrough: changeStage("clickThroughEnabled"),
    setAlwaysOnTop: changeStage("alwaysOnTopEnabled"), copyWindowTitle: changeStage("copyWindowTitle"),
    updateStageMotionSettings: async patch => {
      record("stage motion " + JSON.stringify(patch));
      const { stageMotion: { settings } } = await stage.api.getStatus();
      return ok(stage.set({ stageMotion: { settings: { ...settings, ...patch,
        horizontal: { ...settings.horizontal, ...patch.horizontal }, scale: { ...settings.scale, ...patch.scale } } } }));
    }
  });
  api.stagePngCapture = {
    capturePng: async () => { record("PNG"); return { result: "ok", message: "撮影しました", fileName: "Stage.png" }; },
    openFolder: async () => { record("folder"); return { result: "ok", message: "保存先を開きました" }; }
  };
  const running = enabled => ({ enabled, state: enabled ? "running" : "stopped", error: null, settingsError: null });
  outputs.set({ browser: running(true), spout2: running(true), senderName: "Stage" });
  Object.assign(api.outputs, {
    setEnabled: async (kind, enabled) => { record(kind + " " + enabled); return outputs.set({ [kind]: running(enabled) }); },
    setFrame: async frame => { record("frame"); return outputs.set({ frame }); },
    retryFrame: async () => { record("retry frame"); return outputs.set({ frameError: null }); }
  });
  api.browserSource = store({ state: "running", statusLabel: "配信中", browserSourceUrl: "https://fixture.invalid/source",
    stageDisplayState: { frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 } },
    port: 49170, connectedClientCount: 1, runtimeExport: model, requestDiagnostics: {}, latestRendererDiagnostics: null,
    latestFrame: null, lastClientConnectedAtIso: iso, updatedAtIso: iso }).api;
  if (!host) channel.set({ endpointUrl: "ws://fixture.invalid/channel" });
  api.channel.setAutoOpen = async autoOpen => { record("auto " + autoOpen); return ok(channel.set({ autoOpen })); };

  const saved = { kind: "saved", label: "保存済み", warningMessages: [] };
  const ready = { status: "ready", statusLabel: "準備完了", runtimeExport: loaded, profileStatus: saved, updatedAtIso: iso };
  const tuning = (target, name, modify) => async (...args) => {
    const expected = args.pop();
    if (["packageId", "packageRevision", "loadedAtIso"].some(key => expected?.[key] !== loaded[key]))
      throw new Error("Missing or stale model identity for " + name);
    const status = structuredClone(await target.api.getStatus());
    modify?.(status, ...args);
    record(name);
    status.profileStatus = saved;
    return ok(target.set(status));
  };
  const slots = [["head-horizontal", "head", "顔の左右"], ["eye-blink-left", "eyes", "左目の開閉"],
    ["mouth-open", "mouth", "口の開閉"], ["body-z", "body", "体の傾き"]].map(([slotId, group, label]) => ({
    slotId, group, label, target: { parameterId: slotId, displayName: label, projectPresetAlias: slotId, min: -1, max: 1, default: 0 },
    enabled: true, invert: false, strength: 1, smoothing: 0.25, bodyRotationStrength: 1, bodyPositionStrength: 1,
    bodyRotationInvert: false, bodyPositionInvert: false, status: "mapped", warningMessages: [] }));
  const mapping = store({ ...ready, slots, mappedSlotCount: slots.length, enabledSlotCount: slots.length,
    missingSlotCount: 0, vowelLipsyncSupported: true, vowelLipsyncEnabled: true });
  api.modelMapping = { ...mapping.api,
    updateSlot: tuning(mapping, "slot", (s, p) => Object.assign(s.slots.find(x => x.slotId === p.slotId),
      p.reset ? slots.find(x => x.slotId === p.slotId) : p)),
    resetToAutoMap: tuning(mapping, "reset mapping", s => { s.slots = slots; }),
    setVowelLipsyncEnabled: tuning(mapping, "vowels", (s, p) => { s.vowelLipsyncEnabled = p.enabled; }),
    retryProfileSave: tuning(mapping, "retry mapping") };
  const defaults = { enabled: true, outputScale: 1, lengthScale: 1, limit: 0.85, damping: 8, gravityScale: 1 };
  const hair = { groupId: "hair", displayName: "前髪", effectiveValues: defaults, exportedValues: defaults,
    inputSummary: [{ parameterId: "head", kind: "angle", displayName: "顔の向き" }],
    outputSummary: [{ parameterId: "hair", kind: "angle", displayName: "前髪" }],
    override: null, hasOverride: false, warningMessages: [] };
  const dynamics = store({ ...ready, groups: [hair], dynamicsGroupCount: 1, overriddenGroupCount: 0,
    dynamicsSignatureHash: "demo", tuningRevision: 1, effectiveProfile: null });
  api.dynamicsTuning = { ...dynamics.api,
    updateGroup: tuning(dynamics, "physics", (s, p) => {
      if (p.groupId !== hair.groupId) throw new Error("Wrong group");
      s.groups[0].effectiveValues = { ...s.groups[0].effectiveValues, ...p };
      s.groups[0].hasOverride = true;
    }),
    resetGroup: tuning(dynamics, "reset physics", s => { s.groups = [hair]; }),
    retryProfileSave: tuning(dynamics, "retry physics") };
  const sections = Object.entries({ blink: ["frequency", "calmness", "crispness", "quirk"],
    gaze: ["cameraFocus", "restlessness", "dwell"], head: ["sway", "follow"],
    posture: ["drift", "restlessness"], speech: ["articulation"], stagePresence: ["strength"] })
    .map(([section, keys]) => ({ section, hasOverride: false, stagePresenceEnabled: true,
      tones: Object.fromEntries(keys.map(key => [key, 0.5])) }));
  const physiology = store({ ...ready, available: !host, sections });
  api.physiology = { ...physiology.api, updateTone: tuning(physiology, "tone", (s, p) => {
    const part = s.sections.find(x => x.section === p.section);
    part.tones[p.field] = p.tone;
    part.hasOverride = true;
  }), setStagePresenceEnabled: tuning(physiology, "presence", (s, p) => {
    s.sections.find(x => x.section === "stagePresence").stagePresenceEnabled = p.enabled;
  }), resetSection: tuning(physiology, "reset section", (s, p) => {
    s.sections = s.sections.map(x => x.section === p.section ? sections.find(y => y.section === p.section) : x);
  }), retryProfileSave: tuning(physiology, "retry physiology") };
  Object.assign(probe.fixtures, { preferences, dynamics, mapping, physiology, variants, stage, changes });
}
