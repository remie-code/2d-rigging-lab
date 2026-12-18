import type { ButtonHTMLAttributes, ReactNode } from "react";
import { AlertTriangle, Check, RefreshCw } from "lucide-react";
import { notificationText } from "./player-ui";

export function SettingsPage({ title, actions, tabs, children, footer, className = "" }: {
  title: string;
  actions?: ReactNode;
  tabs?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return <div className={`settings-page ${className}`}>
    <header>
      <h1>{title}</h1>
      {actions && <div className="settings-actions">{actions}</div>}
    </header>
    {tabs}
    <div className="settings-scroll" role="region" aria-label={title} tabIndex={0}>{children}</div>
    {footer && <footer>{footer}</footer>}
  </div>;
}

export function SaveStatus({ state, message, onRetry }: {
  state: "saved" | "saving" | "save-error" | "read-error" | "apply-error" | "dirty";
  message?: string;
  onRetry?: () => void;
}) {
  const label = {
    saved: "保存済み", saving: "保存中…", "save-error": "未保存", "read-error": "読込失敗",
    "apply-error": "未反映", dirty: "未適用"
  }[state];
  const failed = state.endsWith("-error");
  return <div className="settings-save" data-state={state} role={failed ? "alert" : "status"}>
    {state === "saved" && <Check size={18} aria-hidden="true"/>}
    {failed && <AlertTriangle size={18} aria-hidden="true"/>}
    <span>{label}{message && `　${notificationText(message)}`}</span>
    {failed && onRetry && <PlayerButton onClick={onRetry}><RefreshCw size={16} aria-hidden="true"/>再試行</PlayerButton>}
  </div>;
}

export function PlayerSwitch({ label, checked, onChange, disabled }: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return <button type="button" className="player-switch" role="switch" aria-label={label}
    aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} />;
}

export function PlayerButton({
  variant = "secondary", className = "", type = "button", ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" }) {
  return <button type={type} className={`player-button player-button-${variant} ${className}`} {...props} />;
}

export function PlayerStatus({ tone = "neutral", children }: {
  tone?: "neutral" | "success" | "warning" | "error";
  children: ReactNode;
}) {
  return <span className={`player-status player-status-${tone}`}>{children}</span>;
}
