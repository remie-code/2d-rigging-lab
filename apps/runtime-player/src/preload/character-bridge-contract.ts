export type ModelKind = "2d" | "3d";

export const profileSaveDeclined = "表示中のモデルの設定を保存できません。保存先を確認して再試行してください。";
export const autonomousThreeDUnsupported = "3Dプレイヤーが自律入力に対応していません。対応版に更新して再試行してください。";

export type CharacterSelectionStatus = {
  readonly recent?: readonly { characterId: string; kind: ModelKind; modelId: string }[];
  readonly selectedModelId: string | null;
  readonly warningMessage: string | null;
  readonly requestedModelId?: string | null;
  readonly displayedModelId?: string | null;
  readonly displayedKind?: ModelKind | null;
  readonly savedModelId?: string | null;
  readonly errorMessage?: string | null;
  readonly inputWarning?: string | null;
  readonly supports3d?: boolean;
  readonly loading?: boolean;
  readonly previewVisible?: boolean;
};

export type CharacterList = {
  readonly revision?: number;
  readonly characters: readonly {
    readonly characterId: string;
    readonly name: string;
    readonly thumbnail?: string;
  }[];
  readonly models: readonly {
    readonly characterId: string;
    readonly modelId: string;
    readonly name: string;
    readonly kind?: ModelKind;
  }[];
};

export type RegisterCharacterRequest = {
  readonly modelName: string;
  readonly kind?: ModelKind;
} & (
  | { readonly characterId: string }
  | { readonly characterName: string }
);

type Failure = { readonly result: "error"; readonly message: string; readonly reload?: boolean };

export type CharacterEdit =
  | { action: "addCharacter"; name: string }
  | ({ expectedRevision: number } & (
    | { action: "renameCharacter"; characterId: string; name: string }
    | { action: "chooseThumbnail" | "clearThumbnail"; characterId: string }
    | { action: "renameModel"; modelId: string; name: string }
    | { action: "relocate"; modelId: string }
    | { action: "removeCharacter"; characterId: string; stopModelId?: string }
    | { action: "removeModel"; modelId: string; stopModelId?: string }
  ));

export type CharacterEditResult = { result: "saved"; id: string } | { result: "canceled" } | Failure;

export type CharacterApi = {
  readonly edit?: (request: CharacterEdit) => Promise<CharacterEditResult>;
  readonly onListChanged?: (callback: () => void) => () => void;
  readonly read: () => Promise<{
    readonly list: CharacterList | null;
    readonly status: CharacterSelectionStatus;
  }>;
  readonly register: (request: RegisterCharacterRequest) => Promise<
    | { readonly result: "registered"; readonly modelId: string; readonly existingName?: string }
    | { readonly result: "canceled" }
    | Failure
  >;
  readonly select: (modelId: string) => Promise<
    | { readonly result: "loaded" | "superseded" }
    | Failure
  >;
  readonly retry: () => Promise<CharacterSelectionStatus>;
  readonly onStatusChanged: (callback: (status: CharacterSelectionStatus) => void) => () => void;
};
