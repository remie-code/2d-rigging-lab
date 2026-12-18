import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, FolderOpen, X } from "lucide-react";
import type { RuntimeExportStatus } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerVariantControllerApi, RuntimePlayerVariantControllerStatus, RuntimePlayerVariantControlGroup,
  RuntimePlayerVariantControlOption } from "../../preload/runtime-variant-bridge-contract";
import { PlayerButton } from "../control-window-components";
import { notificationText, type PlayerSurfaceProps } from "../player-ui";

type Variants = RuntimePlayerVariantControllerStatus;

export function variantAction(api: RuntimePlayerVariantControllerApi, generation: number, group?: RuntimePlayerVariantControlGroup,
  option?: RuntimePlayerVariantControlOption) {
  if (!group || !option) return api.resetToDefault({ generation });
  const request = { generation, variantGroupId: group.variantGroupId, variantId: option.variantId };
  return group.mode === "singleSelect" ? api.selectSingle(request) :
    api.toggleMulti({ ...request, active: !option.active });
}

export function VariantControls({ status, disabled, change }: {
  status: Variants; disabled: boolean;
  change(group?: RuntimePlayerVariantControlGroup, option?: RuntimePlayerVariantControlOption): void;
}) {
  const guidance = {
    "no-model": "2Dモデルを開くと差分を操作できます。",
    "no-variants": "このモデルに差分はありません。",
    "legacy-export": "旧形式のため切り替えられません。モデルを再度書き出してください。",
    ready: "差分の変更は今回の表示にのみ反映されます。"
  }[status.state];
  const unavailable = disabled || status.generation === undefined || status.state !== "ready" || !status.controlsEnabled;
  return <>
    <h3>モデル内差分</h3><p className="settings-note">{guidance}</p>
    {status.groups.map(group => <fieldset key={group.variantGroupId} disabled={unavailable}>
      <legend>{group.displayName}（{group.mode === "singleSelect" ? "単一選択" : "複数選択"}）</legend>
      {group.variants.map(option => <PlayerButton key={option.variantId} aria-pressed={option.active}
        onClick={() => change(group, option)}>{option.active && <Check size={18}/>}{option.displayName}</PlayerButton>)}
    </fieldset>)}
    <PlayerButton disabled={unavailable} onClick={() => change()}>モデルの既定値に戻す</PlayerButton>
  </>;
}

export function ExportDetails({ status }: { status: RuntimeExportStatus }) {
  if (status.status === "empty") return <p>2Dモデルは未読込です。</p>;
  return <div className="roster-export">
    {status.status === "loaded" && <>
      <strong>{status.summary.modelDisplayName}</strong>
      <p>描画要素 {status.summary.drawableCount}　メッシュ {status.summary.meshCount}</p>
    </>}
    <p>フォルダー　{status.directoryPath}</p>
    {status.status === "loading" && <p role="status">読み込み中…</p>}
    {status.status === "error" && <div role="alert">
      <p>{status.error.code}　{notificationText(status.error.message)}</p>
      {status.error.artifactPath && <p>{status.error.artifactPath}</p>}
      {status.error.details.map((text, i) => <p key={i}>{notificationText(text)}</p>)}
    </div>}
  </div>;
}

// Each stream owns its own read error. Notifications supersede a late initial read.
export function followStatus<T>(api: {
  getStatus(): Promise<T>; onStatusChanged(fn: (status: T) => void): () => void
}, update: (value: T | null) => void) {
  let current = true;
  let received = false;
  const off = api.onStatusChanged(value => {
    if (!current) return;
    received = true;
    update(value);
  });
  void api.getStatus().then(value => {
    if (current && !received) update(value);
  }, () => {
    if (current && !received) update(null);
  });
  return () => { current = false; off(); };
}

function ModelInformation({ selection }: PlayerSurfaceProps) {
  const [model, setModel] = useState<RuntimeExportStatus | null>();
  const [variants, setVariants] = useState<Variants | null>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const offModel = followStatus(window.runtimePlayer.runtimeExport, setModel);
    const offVariants = followStatus(window.runtimePlayer.variants, value => {
      generation.current++;
      setPending(false);
      setError("");
      setVariants(value);
    });
    return () => { generation.current++; offModel(); offVariants(); };
  }, [version]);

  const busy = !!(pending || !selection || selection.pending || selection.status.loading || model?.status !== "loaded");
  async function change(group?: RuntimePlayerVariantControlGroup, option?: RuntimePlayerVariantControlOption) {
    if (busy || variants?.generation === undefined) return;
    const command = ++generation.current;
    setPending(true);
    try {
      const result = await variantAction(window.runtimePlayer.variants, variants.generation, group, option);
      if (generation.current !== command) return;
      setError(result.result === "error" ? result.message : "");
      setVariants(result.status);
    } catch {
      if (generation.current === command) setError("差分を変更できませんでした。");
    } finally {
      if (generation.current === command) setPending(false);
    }
  }
  return <>
    <Dialog.Title>モデル情報・差分</Dialog.Title>
    {selection?.status.errorMessage && <p role="alert">{notificationText(selection.status.errorMessage)}</p>}
    {(model === null || variants === null || error) && <div role="alert">
      {model === null && <p>モデル情報を読み込めませんでした。</p>}
      {variants === null && <p>差分を読み込めませんでした。</p>}
      {error && <p>{error}</p>}
      <PlayerButton onClick={() => {
        setModel(undefined); setVariants(undefined); setError(""); setVersion(n => n + 1);
      }}>再取得</PlayerButton>
    </div>}
    {selection?.status.displayedKind === "3d" ? <p>3Dモデルを表示中です。モデル内差分は2Dで利用できます。</p> : <>
      {model ? <ExportDetails status={model}/> : model === undefined && <p>モデル情報を確認中…</p>}
      {model?.status === "error" && selection && <PlayerButton disabled={selection.pending || selection.status.loading}
        onClick={() => void selection.retry()}>復元を再試行</PlayerButton>}
      {variants === undefined && <p>差分を確認中…</p>}
      {variants && <VariantControls status={variants} disabled={busy} change={change}/>}
    </>}
  </>;
}

export function ModelActions(props: PlayerSurfaceProps) {
  const { selection, notify } = props;
  const [opening, setOpening] = useState(false);
  async function open() {
    setOpening(true);
    try {
      const result = await window.runtimePlayer.runtimeExport.openDirectory();
      if (result.result === "error") notify("2Dモデルを開けません。モデル情報を確認してください。", "error");
      if (result.result !== "canceled") await selection?.refresh();
    } catch {
      notify("2Dモデルを開けませんでした。再試行してください。", "error");
    } finally {
      setOpening(false);
    }
  }
  return <>
    <PlayerButton variant="ghost" disabled={opening || !selection || selection.pending || selection.status.loading}
      onClick={open}><FolderOpen size={18}/>2Dを開く</PlayerButton>
    <Dialog.Root>
      <Dialog.Trigger asChild><button type="button" className="player-button player-button-ghost">モデル情報・差分</button></Dialog.Trigger>
      <Dialog.Portal><Dialog.Overlay className="character-shade"/>
        <Dialog.Content className="roster-dialog" aria-describedby={undefined}>
          <Dialog.Close className="roster-close" aria-label="閉じる"><X size={20}/></Dialog.Close>
          <ModelInformation {...props}/>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
