import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { CharacterApi, CharacterEdit, ModelKind } from "../../preload/character-bridge-contract";
import type { PlayerSurfaceProps } from "../player-ui";
import { PlayerButton } from "../control-window-components";
import type { characterDisplay } from "./character-display";

type Person = ReturnType<typeof characterDisplay>["people"][number];
export type EditTarget = {
  mode: "menu" | "add" | "register" | "rename";
  revision: number;
  person?: Person;
  model?: Person["outfits"][number];
};

type Mode = EditTarget["mode"] | "remove" | "image" | "clear" | "relocate";

export function targetMissing(target: EditTarget, selection: PlayerSurfaceProps["selection"]) {
  const list = selection?.list;
  return !!(target.person && list && (!list.characters.some(c => c.characterId === target.person!.characterId) ||
    (target.model && !list.models.some(m => m.modelId === target.model!.modelId))));
}

export async function registerOutfit(api: CharacterApi, person: Person, name: string, kind: ModelKind) {
  const result = await api.register({ characterId: person.characterId, modelName: name.trim(), kind });
  if (result.result !== "registered") return result;
  const existing = result.existingName ?? person.outfits.find(m => m.modelId === result.modelId)?.label;
  return existing ? {
    result: "error" as const, reload: true,
    message: "「" + existing + "」として登録済みです。モデルの「その他の操作」から名前を変更できます。"
  } : result;
}

export function characterChange(target: EditTarget, mode: Exclude<Mode, "menu" | "register">,
  name: string, displayed?: string | null): CharacterEdit {
  if (mode === "add") return { action: "addCharacter", name: name.trim() };
  const { person, model, revision: expectedRevision } = target;
  if (!person) throw new Error("Missing character.");
  const { characterId } = person;
  if (mode === "rename") return model ?
    { action: "renameModel", modelId: model.modelId, expectedRevision, name: name.trim() } :
    { action: "renameCharacter", characterId, expectedRevision, name: name.trim() };
  if (mode === "relocate" && model) return { action: "relocate", modelId: model.modelId, expectedRevision };
  if (mode === "image" || mode === "clear") {
    return { action: mode === "image" ? "chooseThumbnail" : "clearThumbnail", characterId, expectedRevision };
  }
  if (mode !== "remove") throw new Error("Invalid operation.");
  const stop = displayed && (model ? displayed === model.modelId : person.outfits.some(m => m.modelId === displayed))
    ? { stopModelId: displayed } : {};
  return model ? { action: "removeModel", modelId: model.modelId, expectedRevision, ...stop } :
    { action: "removeCharacter", characterId, expectedRevision, ...stop };
}

export function CharacterEditor({ target, selection, capabilities, saving, setSaving, close, notify }:
  PlayerSurfaceProps & { target: EditTarget; saving: boolean; setSaving(value: boolean): void; close(expand?: string): void }) {
  const { person, model } = target;
  const [mode, setMode] = useState<Mode>(target.mode);
  const [name, setName] = useState(mode === "register" ? "" : (model ?? person)?.name ?? "");
  const [kind, setKind] = useState<ModelKind>("2d");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(false);
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { input.current?.focus(); }, [mode]);

  const displayed = selection?.status.displayedModelId;
  const supports3d = selection?.status.supports3d ?? capabilities.tracking;
  const stopsDisplay = displayed && (model ? model.modelId === displayed : person?.outfits.some(m => m.modelId === displayed));
  const changed = mode === "remove" && confirmedId !== (stopsDisplay ? displayed : null);
  const busy = saving || !!selection?.pending || !!selection?.status.loading;
  const missing = targetMissing(target, selection);
  const needsName = mode === "add" || mode === "register" || mode === "rename";
  const label = {
    add: "キャラクターを追加", register: "モデルを追加", rename: "名前を変更", menu: model ? "モデルの操作" : "キャラクターの操作",
    remove: "登録を解除", image: "画像を設定", clear: "画像を解除", relocate: "参照先を変更"
  }[mode];
  const choose = mode === "register" ? kind : mode === "relocate" ? model?.kind : undefined;
  const submit = mode === "remove" && stopsDisplay ? "表示を終了して登録解除" :
    mode === "register" ? "選択して登録" : mode === "image" ? "画像を選択" : label;
  async function save() {
    if (busy || !selection?.list || mode === "menu" || changed || reload || missing || (needsName && !name.trim())) return;
    setError("");
    setSaving(true);
    try {
      const api = window.runtimePlayer.characters;
      const result = mode === "register"
        ? await registerOutfit(api, person!, name, kind)
        : await api.edit!(characterChange(target, mode, name, confirmedId));
      if (!alive.current || result.result === "canceled") return;
      if (result.result === "error") {
        setReload(!!result.reload);
        setError(result.message);
        // The other Stage's file watcher can lag behind the failed registration.
        if (mode === "register") await selection.refresh();
        return;
      }
      await selection.refresh();
      if (!alive.current) return;
      notify(mode === "remove" ? "登録を解除しました。" : "登録内容を保存しました。", "success");
      close(mode === "add" && result.result === "saved" ? result.id : person?.characterId);
    } catch {
      if (alive.current) setError("保存できませんでした。一覧を確認して再試行してください。");
    } finally {
      if (alive.current) setSaving(false);
    }
  }
  return <>
    <Dialog.Title>{label}</Dialog.Title>
    {person && <p className="roster-caption">{person.label}{model && " / " + model.label}</p>}
    {mode === "menu" ? <div className="roster-menu">
      {model && (model.kind !== "3d" || supports3d) && model.modelId === displayed &&
        <PlayerButton disabled={busy} onClick={() => { close(); void selection?.select(model.modelId); }}>再読み込み</PlayerButton>}
      <PlayerButton onClick={() => setMode("rename")}>名前を変更</PlayerButton>
      {model ? <PlayerButton onClick={() => setMode("relocate")}>参照先を変更</PlayerButton> : <>
        <PlayerButton onClick={() => setMode("image")}>画像を設定</PlayerButton>
        {person?.thumbnail && <PlayerButton onClick={() => setMode("clear")}>画像を解除</PlayerButton>}
      </>}
      <PlayerButton className="roster-danger" onClick={() => {
        setConfirmedId(stopsDisplay ? displayed : null);
        setMode("remove");
      }}>登録を解除</PlayerButton>
    </div> : <form onSubmit={event => { event.preventDefault(); void save(); }}>
      {mode === "register" && <fieldset disabled={saving}>
        <legend>モデルの種類</legend>
        {(["2d", "3d"] as const).map(type => <label key={type}>
          <input type="radio" name="kind" checked={kind === type} onChange={() => setKind(type)}/>{type.toUpperCase()}
        </label>)}
      </fieldset>}
      {needsName && <label>{model || mode === "register" ? "モデル名" : "キャラクター名"}
        <input ref={input} type="text" value={name} disabled={saving} onChange={e => setName(e.target.value)} required/>
      </label>}
      {choose && <p>{choose === "3d" ? "書き出した model.stage3d.json を選んでください。" : "2Dモデルの書き出しフォルダーを選んでください。"}
        {choose === "3d" && !supports3d && "このステージでは登録のみ可能です。"}</p>}
      {mode === "image" && <p>画像またはステージで保存したPNGを選んでください（32 MiB以内）。</p>}
      {mode === "clear" && <p>登録画像を解除して頭文字の表示に戻します。</p>}
      {mode === "relocate" && <p>同じモデルの移転先を指定します。別のモデルは「モデルを追加」から登録してください。</p>}
      {mode === "remove" && <p>{model ? "この姿" : "この人物とすべての姿"}を共有一覧から解除します。モデルのファイルは残ります。
        {stopsDisplay && "現在のステージの表示を終了します。"}ほかのステージで使用中の姿は解除できません。</p>}
      {changed && <p role="alert">表示中の姿が変わりました。閉じて選び直してください。</p>}
      {missing ? <p role="alert">登録が解除されました。一覧を更新してください。</p> : error && <p role="alert">{error}</p>}
      <div className="roster-actions">
        <PlayerButton disabled={saving} onClick={() => close()}>キャンセル</PlayerButton>
        {reload || missing || !selection?.list ? <PlayerButton disabled={saving} variant="primary" onClick={() => {
          void selection?.refresh();
          close(person?.characterId);
        }}>閉じて一覧を更新</PlayerButton> :
        <PlayerButton variant="primary" type="submit" disabled={busy || changed || (needsName && !name.trim())}>
          {saving ? "処理中…" : error ? "再試行" : submit}
        </PlayerButton>}
      </div>
    </form>}
  </>;
}
