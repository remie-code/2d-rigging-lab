import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import type { RuntimePlayerInputStatus } from "../../preload/input-bridge-contract";
import type { InputPreferences } from "../../preload/input-preferences-bridge-contract";
import { PlayerButton } from "../control-window-components";

export function TrackingDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="tracking-dialog" aria-label={title} onCancel={close}>
    <header>
      <h2>{title}</h2>
      <PlayerButton variant="ghost" aria-label="閉じる" onClick={close}><X aria-hidden size={20}/></PlayerButton>
    </header>
    {children}
  </dialog>;
}

export function parseEndpoint(port: string, host: string) {
  const iphoneHost = host.trim();
  const receivePort = Number(port);
  if (!/^\d+$/.test(port) || receivePort < 1 || receivePort > 65535) return null;
  if (/\s/.test(iphoneHost) || iphoneHost.length > 255) return null;
  return { receivePort, iphoneHost };
}

export function ConnectionSettings({ input, saved, disabled, apply }: {
  input: RuntimePlayerInputStatus | null | undefined;
  saved: InputPreferences;
  disabled: boolean;
  apply: (patch: Partial<InputPreferences>) => void;
}) {
  const [port, setPort] = useState(String(saved.receivePort));
  const [host, setHost] = useState(saved.iphoneHost);
  const patch = parseEndpoint(port, host);
  const stopped = input?.connectionState === "idle" || input?.connectionState === "error";
  const locked = disabled || !stopped;
  const handshake = input?.diagnostics.handshake;
  return <form onSubmit={event => {
    event.preventDefault();
    if (patch && !locked) apply(patch);
  }}>
    <p className="settings-note">{stopped ? "iPhone の送信先にこの PC の IP アドレスとポートを指定します。" : "ポートと送信要求先は受信を停止すると変更できます。"}</p>
    <label className="settings-row">受信ポート
      <input inputMode="numeric" disabled={locked} value={port} onChange={event => setPort(event.target.value)}/>
    </label>
    <label className="settings-row">iPhone の IP アドレス
      <input placeholder="任意" disabled={locked} value={host} onChange={event => setHost(event.target.value)}/>
    </label>
    {!patch && <p role="alert">ポートは 1〜65535、アドレスは空白を含めず255文字以内で入力してください。</p>}
    <p className="settings-note">iPhone のアドレスを指定すると、受信開始時に送信を要求します。</p>
    {input && <dl>
      <dt>この PC の IP アドレス</dt><dd>{input.localIpCandidates.join("、") || "取得できません"}</dd>
      <dt>UDP 受信ポート</dt><dd>{stopped ? "停止中" : input.receivePort}</dd>
      <dt>送信要求</dt><dd>{{
        "not-attempted": "未送信", pending: "送信中", sent: "送信済み", error: "失敗・送信先を確認してください"
      }[handshake?.result ?? "not-attempted"]}</dd>
      <dt>送信元</dt><dd>{input.remote ? input.remote.address + ":" + input.remote.port : "未受信"}</dd>
      <dt>最終受信</dt><dd>{input.lastPacketAtIso ? new Date(input.lastPacketAtIso).toLocaleString("ja-JP") : "未受信"}</dd>
      <dt>パケット数</dt><dd>{input.packetCount} 件{input.estimatedFps !== undefined && " ・ " + Math.round(input.estimatedFps) + " fps"}</dd>
    </dl>}
    {stopped && <footer><PlayerButton variant="primary" type="submit" disabled={!patch || locked}>適用</PlayerButton></footer>}
  </form>;
}
