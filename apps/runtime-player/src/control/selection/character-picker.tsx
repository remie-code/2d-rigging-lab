import { useRef, useState, type KeyboardEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronDown, RefreshCw, UserRound, X } from "lucide-react";
import { PlayerButton } from "../control-window-components";
import type { PlayerSurfaceProps } from "../player-ui";
import { characterDisplay } from "./character-display";
import "./character-picker.css";

type Display = ReturnType<typeof characterDisplay>;

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
  const current = items.findIndex(item => item === event.target);
  if (current < 0) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
    (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}

export function Avatar({ person }: { person: Display["person"] }) {
  const [broken, setBroken] = useState("");
  const image = person?.thumbnail;
  return <span className="character-avatar" aria-hidden="true">
    {image && image !== broken ? <img src={image} alt="" onError={() => setBroken(image)} /> :
      person ? Array.from(person.name.trim())[0] : <UserRound size={32} />}
  </span>;
}

export function CharacterIdentity({ selection, capabilities }: PlayerSurfaceProps) {
  const view = characterDisplay(selection, capabilities.tracking);
  return <div className="character-identity">
    <Avatar person={view.person} />
    <strong title={view.name}>{view.name}</strong>
    {view.kind && <span>{view.kind.toUpperCase()}</span>}
  </div>;
}

export function CharacterPicker({ selection, capabilities, notify }: PlayerSurfaceProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const view = characterDisplay(selection, capabilities.tracking);
  const { busy, name, problem, kind, person, model } = view;
  const settings = () => void window.runtimePlayer.windows.openSettings().catch(() => notify("設定を開けませんでした。", "error"));
  const hint = busy ? "読み込み中…" : problem || (view.empty ? "設定でモデルを追加" : "");
  return <div className="character-picker">
    <Avatar person={person} />
    <div className="character-current">
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger ref={trigger} className="character-trigger" aria-disabled={!!busy}
          onClick={event => { if (busy) event.preventDefault(); }}
          title={[name, model?.label].filter(Boolean).join(" / ")} aria-label={name + "、人物と姿を選択"}>
          <strong>{name}</strong><ChevronDown size={22} aria-hidden="true" />
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="character-shade" />
          <Dialog.Content className="character-options" aria-describedby={undefined}>
            <div className="character-options-heading">
              <Dialog.Title>人物と姿を選択</Dialog.Title>
              <Dialog.Close aria-label="閉じる"><X size={20} /></Dialog.Close>
            </div>
            <div className="character-option-list" onKeyDown={moveFocus}>
              {view.details && <p role="status">{view.details}</p>}
              {view.people.map(p => <section key={p.characterId}>
                <h3><Avatar person={p} />{p.label}</h3>
                {!p.outfits.length && <p>表示できる姿がありません</p>}
                {p.outfits.map(m => <button key={m.modelId} type="button" disabled={!!busy}
                  aria-label={p.label + "、" + (m.kind ?? "2d").toUpperCase() + "、" + m.label}
                  aria-pressed={model?.modelId === m.modelId} onClick={() => {
                    setOpen(false);
                    void selection?.select(m.modelId);
                  }}>
                  <span>{(m.kind ?? "2d").toUpperCase()}</span>{m.label}
                  {model?.modelId === m.modelId && <Check size={18} aria-hidden="true" />}
                </button>)}
              </section>)}
              {!view.people.length && <p>{selection?.list ? "キャラクターが未登録です。" : "一覧を取得できません。"}</p>}
            </div>
            <PlayerButton onClick={() => { setOpen(false); settings(); }}>キャラクター設定を開く</PlayerButton>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {hint && <div className="character-hint" role="status">
        {busy ? hint : problem ? <button type="button" onClick={() => {
          trigger.current?.focus();
          void view.retry?.();
        }} title={view.details}
          aria-label={view.missing ? view.details + "一覧を更新" : problem + "。再試行"}>
          <RefreshCw size={15} aria-hidden="true"/><span>{problem}・{view.missing ? "一覧更新" : "再試行"}</span>
        </button> : <button type="button" onClick={settings}>{hint}</button>}
      </div>}
    </div>
    {view.supports3d ? <div className="character-types" role="group" aria-label="姿の種類">
      {(["2d", "3d"] as const).map(type => {
        const target = view.target(type);
        const unavailable = !!busy || !target || type === kind;
        return <button key={type} type="button" aria-disabled={unavailable}
          aria-pressed={type === kind} title={busy ? "読み込み中" : type === kind ? "表示中" :
            !target ? "この種類の姿がありません" : type.toUpperCase() + "に切り替える"}
          onClick={() => { if (!unavailable && target) void selection?.select(target); }}>{type.toUpperCase()}</button>;
      })}
    </div> : <span className="character-fixed-type">2D</span>}
  </div>;
}
