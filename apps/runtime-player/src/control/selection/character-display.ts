import { autonomousThreeDUnsupported, profileSaveDeclined, type CharacterList, type ModelKind } from "../../preload/character-bridge-contract";
import type { CharacterSelection } from "./use-character-selection";

function labels<T extends { name: string }>(items: readonly T[]) {
  const counts = new Map<string, number>();
  const index = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  return items.map(item => {
    const order = (index.get(item.name) ?? 0) + 1;
    index.set(item.name, order);
    return { ...item, label: counts.get(item.name) === 1 ? item.name : item.name + " (" + order + ")" };
  });
}

export function characterDisplay(selection: CharacterSelection | null, tracking: boolean, management = false) {
  const status = selection?.status;
  const list = selection?.list;
  // Older Stage snapshots omitted this capability and only supported tracking.
  const supports3d = status?.supports3d ?? tracking;
  const byOwner = new Map<string, CharacterList["models"][number][]>();
  for (const m of list?.models ?? []) {
    if (!management && m.kind === "3d" && !supports3d) continue;
    const group = byOwner.get(m.characterId) ?? [];
    group.push(m);
    byOwner.set(m.characterId, group);
  }
  const people = labels(list?.characters ?? []).map(person => ({
    ...person, outfits: labels(byOwner.get(person.characterId) ?? [])
  }));
  const id = status?.displayedModelId;
  const person = people.find(p => p.outfits.some(m => m.modelId === id));
  const model = person?.outfits.find(m => m.modelId === id);
  const kind = !supports3d && status?.displayedKind === "3d" ? undefined : status?.displayedKind ?? model?.kind;
  const unregistered = !id && kind === "2d";
  const empty = !people.some(p => p.outfits.length);
  const name = person?.label ?? (!selection ? "確認中" : unregistered ? "未登録の姿" :
    !list || id ? "人物を確認" : empty ? "未登録" : "人物を選択");
  const busy = !selection || selection.pending || status?.loading;
  const target = (type: ModelKind) => {
    const options = person?.outfits.filter(m => (m.kind ?? "2d") === type) ?? [];
    const recent = status?.recent?.find(r => r.characterId === person?.characterId && r.kind === type);
    return (options.find(m => m.modelId === recent?.modelId) ?? options[0])?.modelId;
  };
  const warning = status?.warningMessage;
  const mismatch = status?.requestedModelId && status.requestedModelId !== id;
  const missing = selection?.removedSelection || (list && mismatch && status.requestedModelId &&
    !list.models.some(m => m.modelId === status.requestedModelId));
  const readFailure = warning && /could not (?:read|import)|移行|読み込/i.test(warning);
  const issue = !selection ? null : !list || (id && !model) ?
    ["一覧の取得失敗", "共有名簿を確認できません。一覧を更新してください。"] :
    missing ? ["登録解除済み", "登録が解除されました。別の姿を選んでください。"] :
    selection.retryFailed ? ["再試行失敗", "ステージと通信できません。もう一度お試しください。"] :
    status?.errorMessage === profileSaveDeclined ? ["設定が未保存", profileSaveDeclined] :
    status?.errorMessage === autonomousThreeDUnsupported ? ["3Dの更新が必要", autonomousThreeDUnsupported] :
    readFailure ? ["復元失敗", "以前のモデルまたはステージ設定を読み込めません。保存先と参照先を確認してください。"] :
    status?.errorMessage || selection.failedSelection || mismatch ?
      ["切替が未反映", "選択した姿を表示できません。登録内容と参照先を確認してください。"] :
    unregistered ? ["登録失敗", "姿は表示中ですが、共有名簿への登録に失敗しました。"] :
    warning || (id && status?.savedModelId !== undefined && id !== status.savedModelId) ?
      ["設定が未保存", "姿または構図を保存できません。保存先を確認してください。"] : null;
  const problem = busy ? "" : issue?.[0] ?? "";
  const retry = !list || (id && !model) || missing ? selection?.refresh :
    selection?.failedSelection ? () => selection.select(selection.failedSelection!) : selection?.retry;
  const describe = (id?: string | null) => {
    const owner = people.find(p => p.outfits.some(m => m.modelId === id));
    const outfit = owner?.outfits.find(m => m.modelId === id);
    return owner && outfit ? owner.label + " / " + outfit.label : id ? "登録なし" : "なし";
  };
  const details = !issue || busy ? "" : issue[1] + (list ? " 要求 " +
    describe(selection?.failedSelection || status?.requestedModelId) + "　表示 " +
    (unregistered ? "未登録の姿" : describe(id)) + "　保存 " + describe(status?.savedModelId) : "");
  return { people, person, model, kind, supports3d, empty, name, busy, problem, target, retry, missing, details };
}
