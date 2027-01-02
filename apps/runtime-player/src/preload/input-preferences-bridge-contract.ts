export type InputPreferences = {
  readonly autoReceive: boolean;
  readonly motionMirror: boolean;
  readonly trackedStance: boolean;
  readonly receivePort: number;
  readonly iphoneHost: string;
};

export type InputPreferencesStatus = {
  readonly preferences: InputPreferences;
  readonly revision: number;
  readonly saveState: "saved" | "saving" | "save-error" | "read-error";
  readonly errorMessage?: string;
};

export type InputPreferencesApi = {
  readonly getStatus: () => Promise<InputPreferencesStatus>;
  readonly update: (patch: Partial<InputPreferences>) => Promise<InputPreferencesStatus>;
  readonly retrySave: () => Promise<InputPreferencesStatus>;
  readonly reload: () => Promise<InputPreferencesStatus>;
  readonly onStatusChanged: (callback: (status: InputPreferencesStatus) => void) => () => void;
};
