import { assertControlSender, sendControlEvent } from "../../window-management/control-ipc";
import { ipcMain } from "electron";

import { inputProfileBridgeChannels } from "../../../preload/input-profile-bridge-channels";
import type {
  RuntimePlayerInputProfileActionResult,
  RuntimePlayerInputProfileMode,
  RuntimePlayerInputProfileStatus,
  RuntimePlayerInputProfileStorageState,
  RuntimePlayerInputProfileSummary,
  RuntimePlayerThreeDCalibrationStatus
} from "../../../preload/input-profile-bridge-contract";
import { createInputProfileCalibrationSectionStatuses } from "./input-profiles/input-profile-calibration-sections";
import {
  createInputProfileCalibrationSessionStart,
  findInputProfileById
} from "./input-profiles/input-profile-calibration-start";
import { createTemporaryDefaultInputProfile } from "./input-profiles/input-profile-defaults";
import { createInputProfileId } from "./input-profiles/input-profile-id";
import type { InputProfile } from "./input-profiles/input-profile-document";
import { InputProfileCalibrationSession } from "./input-profiles/input-profile-calibration-session";
import {
  InputProfileStore,
  type InputProfileStoreSnapshot
} from "./input-profiles/input-profile-store";
import {
  readFinishCalibrationRequest,
  readSetActiveProfileRequest,
  readStartCalibrationRequest
} from "./input-profile-bridge-request-validation";
import type { RuntimePlayerInputSessionState } from "./input-session-state";
import type { LookForwardResult } from "./three-d/three-d-tracking";
import type { RuntimePlayerWindowSet } from "../../window-management/runtime-player-windows";

export type RegisterInputProfileBridgeHandlersInput = {
  readonly windows: RuntimePlayerWindowSet;
  readonly inputState: RuntimePlayerInputSessionState;
  readonly store?: InputProfileStore;
  readonly userDataPath?: string;
  readonly nowMs?: () => number;
  readonly onProfileChanged?: (status: RuntimePlayerInputProfileStatus) => void | Promise<void>;
  readonly onLookForward?: () => Promise<LookForwardResult> | null;
  readonly getThreeDCalibration?: () => RuntimePlayerThreeDCalibrationStatus | undefined;
  readonly getBinding?: () => number;
};

export type RuntimePlayerInputProfileBridgeHandlersRegistration = {
  readonly store: InputProfileStore;
  readonly getStatus: () => Promise<RuntimePlayerInputProfileStatus>;
  readonly publishStatus: () => void;
  readonly flushPendingSave: () => Promise<void>;
  readonly getActiveInputProfile: () => Promise<InputProfile | null>;
};

export function registerInputProfileBridgeHandlers(
  input: RegisterInputProfileBridgeHandlersInput
): RuntimePlayerInputProfileBridgeHandlersRegistration {
  const store = input.store ?? new InputProfileStore(
    input.userDataPath === undefined ? {} : { userDataPath: input.userDataPath }
  );
  const nowMs = input.nowMs ?? Date.now;
  let temporaryDefaultsActive = false;
  let calibrationSession: InputProfileCalibrationSession | null = null;

  let publication = 0;
  let selection = 0;
  let calibrationRequest = 0;
  let selectionWrite = Promise.resolve();
  let selecting: number | undefined;

  function current(snapshot: InputProfileStoreSnapshot): RuntimePlayerInputProfileStatus {
    const threeDCalibration = input.getThreeDCalibration?.();
    const status = createInputProfileStatus({
      snapshot: store.getCachedSnapshot() ?? snapshot,
      inputState: input.inputState,
      temporaryDefaultsActive,
      calibrationSession,
      nowMs
    });
    return threeDCalibration ? { ...status, threeDCalibration } : status;
  }

  async function getStatus() {
    return current(await store.getSnapshot());
  }

  function publishStatus() {
    const id = ++publication;
    const send = (snapshot: InputProfileStoreSnapshot) => {
      if (id !== publication) return;
      sendControlEvent(input.windows.controlWindow, inputProfileBridgeChannels.statusChanged, current(snapshot));
    };
    const snapshot = store.getCachedSnapshot();
    if (snapshot) send(snapshot);
    else void store.getSnapshot().then(send);
  }

  function actionContext() {
    const binding = input.getBinding?.();
    const selected = selection;
    return () => binding !== input.getBinding?.() || selected !== selection;
  }

  function obsoleteCalibration(request: unknown) {
    if (input.getThreeDCalibration?.() || selecting === selection) return true;
    if (request !== undefined && (!request || typeof request !== "object" ||
      ("sessionId" in request && request.sessionId !== calibrationSession?.getSnapshot().sessionId))) return true;
    const target = calibrationSession?.getTargetProfileId();
    const snapshot = store.getCachedSnapshot();
    return target !== undefined && (temporaryDefaultsActive || !snapshot || findActiveProfile(snapshot)?.profileId !== target);
  }

  async function supersededResult(): Promise<RuntimePlayerInputProfileActionResult> {
    return {
      result: "unavailable",
      message: "The input profile or calibration changed.",
      superseded: true,
      status: await getStatus()
    };
  }

  async function publishActionResult(
    result: RuntimePlayerInputProfileActionResult["result"],
    message: string,
    superseded = actionContext()
  ): Promise<RuntimePlayerInputProfileActionResult> {
    const status = await getStatus();
    if (superseded()) return supersededResult();
    const before = publication;
    const refresh = input.onProfileChanged?.(status);
    if (publication === before) publishStatus();
    await refresh;
    const latest = await getStatus();
    return { result, message, status: latest, ...(superseded() ? { superseded: true } : {}) };
  }

  // Both writes select a saved profile. Reserve a generation before any async
  // lookup and let temporary defaults or a new session take effect immediately.
  async function writeSelection(
    write: (isCurrent: () => boolean) => Promise<unknown>,
    message: string,
    session?: InputProfileCalibrationSession
  ): Promise<RuntimePlayerInputProfileActionResult> {
    const token = ++selection;
    if (!session) selecting = token;
    const selectionChanged = actionContext();
    const request = calibrationRequest;
    const superseded = () => selectionChanged() || (session !== undefined && request !== calibrationRequest);
    const isCurrent = () => !superseded() && (!session || calibrationSession === session);
    const operation = selectionWrite.then(async () => {
      if (isCurrent()) await write(isCurrent);
    });
    selectionWrite = operation.catch(() => {});
    try {
      await operation;
    } catch (error) {
      if (!isCurrent()) return supersededResult();
      return publishActionResult("unavailable", toErrorMessage(error), superseded);
    } finally {
      if (selecting === token) selecting = undefined;
    }
    if (!isCurrent()) return supersededResult();
    temporaryDefaultsActive = false;
    // Once a saved profile is selected, a former partial session must never
    // update and reselect its old target.
    calibrationSession = null;
    return publishActionResult("ok", message, superseded);
  }

  ipcMain.handle(inputProfileBridgeChannels.getStatus, async event => {
    assertControlSender(event, input.windows.controlWindow, "both");
    if (store.needsRecovery()) {
      const restored = await store.retryRead();
      if (restored && !temporaryDefaultsActive) {
        selection++;
        calibrationSession = null;
        await input.onProfileChanged?.(current(restored));
        publishStatus();
      }
    }
    return getStatus();
  });
  ipcMain.handle(
    inputProfileBridgeChannels.setActiveProfile,
    async (event, request: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      const command = readSetActiveProfileRequest(request);
      return writeSelection(
        isCurrent => store.setActiveProfileId(command.profileId, isCurrent),
        "Input profile selected."
      );
    }
  );
  ipcMain.handle(inputProfileBridgeChannels.useTemporaryDefaults, async (event) => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    selection++;
    temporaryDefaultsActive = true;
    calibrationSession = null;

    return publishActionResult(
      "ok",
      "Temporary defaults are active for this session."
    );
  });
  ipcMain.handle(inputProfileBridgeChannels.lookForward, async (event, request: unknown) => {
    assertControlSender(event, input.windows.controlWindow, "both");
    const superseded = actionContext();
    if (request !== undefined) {
      // Compare with the live binding immediately before capture, including
      // after the first asynchronous profile read. Never redirect a stale click.
      const snapshot = store.getCachedSnapshot() ?? await store.getSnapshot();
      assertControlSender(event, input.windows.controlWindow, "both");
      const status = current(snapshot);
      const three = status.threeDCalibration;
      if (superseded() || !request || typeof request !== "object" || !("kind" in request) ||
          !("profileId" in request) || (three
            ? request.kind !== "3d" || request.profileId !== three.profileId ||
              !("generation" in request) || request.generation !== three.generation
            : request.kind !== "2d" || request.profileId !== (status.activeProfileId ?? null))) {
        return supersededResult();
      }
    }
    const capture = input.onLookForward?.();
    if (capture) {
      const result = await capture;
      // 3D progress and completion publish through their own transition callbacks.
      // Never run the 2D profile change hook for a delayed capture result.
      const status = await getStatus();
      return { ...result, status, ...(superseded() ? { superseded: true } : {}) };
    }
    const result = input.inputState.captureLookForward(nowMs());

    if (result.result === "unavailable") {
      return publishActionResult("unavailable", result.message);
    }

    return publishActionResult(
      "ok",
      "Look Forward captured for this session."
    );
  });
  ipcMain.handle(
    inputProfileBridgeChannels.startCalibration,
    async (event, request: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      const command = readStartCalibrationRequest(request);
      if (input.getThreeDCalibration?.() || selecting === selection) return supersededResult();
      const generation = calibrationRequest;
      const changed = actionContext();
      const status = await getStatus();
      assertControlSender(event, input.windows.controlWindow, "settings");
      if (changed() || generation !== calibrationRequest || status.threeDCalibration || (request && typeof request === "object" &&
          "profileId" in request && request.profileId !== (status.activeProfileId ?? null))) return supersededResult();
      const started = ++calibrationRequest;
      const superseded = () => started !== calibrationRequest || changed();
      const startedAtMs = nowMs();
      const startResult = await createInputProfileCalibrationSessionStart({
        command,
        store,
        temporaryDefaultsActive,
        startedAtMs
      });

      if (superseded()) return supersededResult();
      if (startResult.result === "unavailable") {
        return publishActionResult("unavailable", startResult.message, superseded);
      }

      calibrationSession = startResult.session;

      return publishActionResult("ok", startResult.message, superseded);
    }
  );
  ipcMain.handle(inputProfileBridgeChannels.cancelCalibration, async (event, request: unknown) => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    if (obsoleteCalibration(request)) return supersededResult();
    calibrationRequest++;
    calibrationSession = null;

    return publishActionResult("ok", "Input calibration canceled.");
  });
  ipcMain.handle(
    inputProfileBridgeChannels.recordCalibrationSample,
    async (event, request: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      if (obsoleteCalibration(request)) return supersededResult();
      if (calibrationSession === null) {
        return publishActionResult(
          "unavailable",
          "No calibration session is active."
        );
      }

      const frame = input.inputState.getCalibrationFrame(nowMs());
      const result = calibrationSession.recordSample(frame);

      return publishActionResult(
        frame === null ? "unavailable" : result.snapshot.currentPrompt?.rejection ? "validation-error" : "ok",
        result.message
      );
    }
  );
  ipcMain.handle(
    inputProfileBridgeChannels.advanceCalibrationPrompt,
    async (event, request: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      if (obsoleteCalibration(request)) return supersededResult();
      if (calibrationSession === null) {
        return publishActionResult(
          "unavailable",
          "No calibration session is active."
        );
      }

      const result = calibrationSession.advancePrompt();

      return publishActionResult(
        result.advanced ? "ok" : "unavailable",
        result.message
      );
    }
  );
  ipcMain.handle(
    inputProfileBridgeChannels.finishCalibration,
    async (event, request: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      if (obsoleteCalibration(request)) return supersededResult();
      if (calibrationSession === null) {
        return publishActionResult(
          "unavailable",
          "No calibration session is active."
        );
      }

      const command = readFinishCalibrationRequest(request);
      const session = calibrationSession;
      const createdAtMs = nowMs();
      const createdAtIso = new Date(createdAtMs).toISOString();
      const targetProfileId = session.getTargetProfileId();
      const save = async (isCurrent: () => boolean) => {
        let profile: InputProfile;
        if (targetProfileId === undefined) {
          profile = session.createProfile({
            profileId: createInputProfileId({
              displayName: command.displayName,
              nowMs: createdAtMs
            }),
            displayName: command.displayName,
            createdAtIso
          });
        } else {
          const baseProfile = await findInputProfileById(store, targetProfileId);
          if (!isCurrent()) return;
          if (baseProfile === null) {
            throw new Error(`Input profile ${targetProfileId} was not found.`);
          }

          profile = session.createUpdatedProfile({
            profile: baseProfile,
            updatedAtIso: createdAtIso
          });
        }
        await store.saveProfile(profile, isCurrent);
      };
      return writeSelection(
        save,
        targetProfileId === undefined
          ? "Input profile saved."
          : "Input profile calibration updated.",
        session
      );
    }
  );

  return {
    store,
    getStatus,
    publishStatus,
    flushPendingSave: () => selectionWrite,
    getActiveInputProfile: () =>
      getActiveInputProfile({
        store,
        temporaryDefaultsActive,
        nowMs
      })
  };
}

async function getActiveInputProfile(input: {
  readonly store: InputProfileStore;
  readonly temporaryDefaultsActive: boolean;
  readonly nowMs: () => number;
}): Promise<InputProfile | null> {
  const snapshot = await input.store.getSnapshot();

  if (input.temporaryDefaultsActive || snapshot.state === "read-failed") {
    return createTemporaryDefaultInputProfile(
      new Date(input.nowMs()).toISOString()
    );
  }

  return findActiveProfile(snapshot);
}

function createInputProfileStatus(input: {
  readonly snapshot: InputProfileStoreSnapshot;
  readonly inputState: RuntimePlayerInputSessionState;
  readonly temporaryDefaultsActive: boolean;
  readonly calibrationSession: InputProfileCalibrationSession | null;
  readonly nowMs: () => number;
}): RuntimePlayerInputProfileStatus {
  const snapshot = input.snapshot;
  const readFailed = snapshot.state === "read-failed";
  const temporaryDefaultsActive =
    input.temporaryDefaultsActive || readFailed;
  const temporaryProfile = createTemporaryDefaultInputProfile(
    new Date(input.nowMs()).toISOString()
  );
  const savedActiveProfile = findActiveProfile(snapshot);
  const activeProfile = temporaryDefaultsActive
    ? temporaryProfile
    : savedActiveProfile;
  const profileMode = getProfileMode({
    snapshot,
    temporaryDefaultsActive,
    activeProfile
  });

  return {
    source: "ifacialmocap",
    transport: "udp",
    profileMode,
    ...(activeProfile === null
      ? {}
      : { activeProfileId: activeProfile.profileId }),
    activeProfile: activeProfile === null
      ? null
      : summarizeInputProfile(activeProfile, temporaryDefaultsActive),
    profiles: snapshot.document.profiles.map((profile) =>
      summarizeInputProfile(profile, false)
    ),
    storage: {
      state: toProfileStorageState(snapshot.state),
      warningMessages: snapshot.warningMessages
    },
    temporaryDefaultsActive,
    sessionNeutral: input.inputState.getSessionNeutral(),
    calibration: input.calibrationSession?.getSnapshot() ?? null
  };
}

function getProfileMode(input: {
  readonly snapshot: InputProfileStoreSnapshot;
  readonly temporaryDefaultsActive: boolean;
  readonly activeProfile: InputProfile | null;
}): RuntimePlayerInputProfileMode {
  if (input.snapshot.state === "read-failed") {
    return "load-warning";
  }

  if (input.temporaryDefaultsActive) {
    return "temporary-defaults";
  }

  return input.activeProfile === null ? "missing" : "saved";
}

function findActiveProfile(
  snapshot: InputProfileStoreSnapshot
): InputProfile | null {
  const activeProfileId = snapshot.document.activeProfileId;

  if (activeProfileId !== undefined) {
    const activeProfile = snapshot.document.profiles.find(
      (profile) => profile.profileId === activeProfileId
    );

    if (activeProfile !== undefined) {
      return activeProfile;
    }
  }

  return snapshot.document.profiles[0] ?? null;
}

function summarizeInputProfile(
  profile: InputProfile,
  temporary: boolean
): RuntimePlayerInputProfileSummary {
  return {
    profileId: profile.profileId,
    displayName: profile.displayName,
    source: profile.source,
    transport: profile.transport,
    createdAtIso: profile.createdAtIso,
    updatedAtIso: profile.updatedAtIso,
    rangeStatus: temporary ? "default" : "calibrated",
    calibrationSections: createInputProfileCalibrationSectionStatuses(
      profile.calibration
    )
  };
}

function toProfileStorageState(
  state: InputProfileStoreSnapshot["state"]
): RuntimePlayerInputProfileStorageState {
  return state;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
