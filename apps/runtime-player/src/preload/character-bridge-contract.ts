export type CharacterSelectionStatus = {
  readonly selectedModelId: string | null;
  readonly warningMessage: string | null;
};

export type CharacterList = {
  readonly characters: readonly {
    readonly characterId: string;
    readonly name: string;
  }[];
  readonly models: readonly {
    readonly characterId: string;
    readonly modelId: string;
    readonly name: string;
  }[];
};

export type RegisterCharacterRequest = {
  readonly modelName: string;
} & (
  | { readonly characterId: string }
  | { readonly characterName: string }
);

type Failure = { readonly result: "error"; readonly message: string };

export type CharacterApi = {
  readonly read: () => Promise<{
    readonly list: CharacterList | null;
    readonly status: CharacterSelectionStatus;
  }>;
  readonly register: (request: RegisterCharacterRequest) => Promise<
    | { readonly result: "registered"; readonly modelId: string }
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
