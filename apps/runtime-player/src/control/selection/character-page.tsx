import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronDown, Ellipsis, Pencil, Plus, RefreshCw, X } from "lucide-react";
import { PlayerButton, SettingsPage } from "../control-window-components";
import type { PlayerSurfaceProps } from "../player-ui";
import { Avatar } from "./character-picker";
import { characterDisplay } from "./character-display";
import { CharacterEditor, type EditTarget } from "./character-editor";
import { ModelActions } from "./model-actions";
import "./character-page.css";

export function CharacterPage(props: PlayerSurfaceProps) {
  const { selection, capabilities } = props;
  const view = characterDisplay(selection, capabilities.tracking, true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [target, setTarget] = useState<EditTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const origin = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target && view.problem) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [view.problem, view.details, target]);
  const busy = !!view.busy || saving;
  const edit = (trigger: HTMLButtonElement, data: Omit<EditTarget, "revision">) => {
    origin.current = trigger;
    setTarget({ ...data, revision: selection?.list?.revision ?? 0 });
  };
  const actions = <PlayerButton variant="primary" disabled={!selection?.list || busy}
    onClick={e => edit(e.currentTarget, { mode: "add" })}><Plus size={19}/>キャラクターを追加</PlayerButton>;
  const footer = <>
    <ModelActions {...props}/>
    <PlayerButton variant="ghost" disabled={saving || !selection} onClick={() => void selection?.refresh()}>
      <RefreshCw size={18} />一覧を更新
    </PlayerButton>
  </>;
  return <SettingsPage title="キャラクター" actions={actions} footer={footer} className="character-page">
    <div className="character-roster" ref={list} tabIndex={-1}>
      {!selection ? <p role="status">読み込み中…</p> : view.problem ?
        <div ref={feedback} className="roster-feedback" role="alert"><span>{view.problem}　{view.details}</span>
          <PlayerButton disabled={busy} onClick={view.retry}>{view.missing ? "一覧を更新" : "再試行"}</PlayerButton>
        </div> : selection.pending || selection.status.loading ? <p role="status">モデルを読み込み中…</p> : null}
      {selection?.list && !view.people.length && <p>「キャラクターを追加」で人物を登録してください。</p>}
      {view.people.map(person => {
        const id = person.characterId;
        const open = expanded[id] ?? id === view.person?.characterId;
        return <section className="roster-person" key={id}>
          <div className="roster-heading">
            <button type="button" aria-expanded={open} onClick={() => setExpanded({ ...expanded, [id]: !open })}>
              <ChevronDown size={22} aria-hidden="true"/><Avatar person={person}/>
              <strong title={person.label}>{person.label}</strong>
              {!open && [...new Set(person.outfits.map(m => m.kind ?? "2d"))].map(kind =>
                <small key={kind}>{kind.toUpperCase()}</small>)}
            </button>
            <PlayerButton variant="ghost" aria-label={person.label + "の名前を変更"} disabled={busy}
              onClick={e => edit(e.currentTarget, { mode: "rename", person })}><Pencil size={19}/></PlayerButton>
            <PlayerButton variant="ghost" aria-label={person.label + "のその他の操作"} disabled={busy}
              onClick={e => edit(e.currentTarget, { mode: "menu", person })}><Ellipsis size={22}/></PlayerButton>
          </div>
          {open && <div className="roster-outfits">
            {person.outfits.map(model => {
              const active = model.modelId === view.model?.modelId;
              const unavailable = model.kind === "3d" && !view.supports3d;
              return <div className="roster-outfit" key={model.modelId}>
                <small>{(model.kind ?? "2d").toUpperCase()}</small>
                <span title={model.label}>{model.label}</span>
                {active ? <span className="roster-active"><Check size={20}/>使用中</span> :
                  unavailable ? <span className="settings-note">このステージでは再生できません</span> :
                  <PlayerButton disabled={busy} aria-label={model.label + "に切り替える"}
                    onClick={() => void selection?.select(model.modelId)}>切り替える</PlayerButton>}
                <PlayerButton variant="ghost" aria-label={model.label + "のその他の操作"} disabled={busy}
                  onClick={e => edit(e.currentTarget, { mode: "menu", person, model })}><Ellipsis size={22}/></PlayerButton>
              </div>;
            })}
            <PlayerButton variant="ghost" className="roster-add" disabled={busy}
              onClick={e => edit(e.currentTarget, { mode: "register", person })}><Plus size={19}/>モデルを追加</PlayerButton>
          </div>}
        </section>;
      })}
    </div>
    <Dialog.Root open={!!target} onOpenChange={open => { if (!open && !saving) setTarget(null); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="character-shade"/>
        <Dialog.Content className="roster-dialog" aria-describedby={undefined}
          onCloseAutoFocus={event => {
            event.preventDefault();
            (origin.current?.isConnected && !origin.current.disabled ? origin.current : list.current)?.focus();
          }}>
          <Dialog.Close disabled={saving} className="roster-close" aria-label="閉じる"><X size={20}/></Dialog.Close>
          {target && <CharacterEditor {...props} target={target} saving={saving} setSaving={setSaving}
            close={expand => {
              if (expand) setExpanded(current => ({ ...current, [expand]: true }));
              setTarget(null);
            }}/>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </SettingsPage>;
}
