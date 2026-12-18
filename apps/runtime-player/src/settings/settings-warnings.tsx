import { AlertTriangle } from "lucide-react";
import { PlayerButton } from "../control/control-window-components";
import { notificationText, type PlayerSurfaceProps, type SettingsPageId } from "../control/player-ui";
import { characterDisplay } from "../control/selection/character-display";

export function SettingsInputWarning({ selection }: Pick<PlayerSurfaceProps, "selection">) {
  if (!selection?.status.inputWarning) return null;
  return <p role="status" className="settings-warning">
    <AlertTriangle size={18} aria-hidden="true"/>
    3Dの入力が遅れています。復帰しない場合は、このモデルを選び直してください。
  </p>;
}

export function SettingsWarnings({ selection, capabilities, page, openPage }: PlayerSurfaceProps & { page: SettingsPageId }) {
  if (!selection) return null;
  const { warningMessage, errorMessage, inputWarning } = selection.status;
  const failedSwitch = errorMessage || selection.failedSelection;
  const showSelection = page !== "characters" && (warningMessage || failedSwitch);
  if (!showSelection && !inputWarning) return null;
  const view = characterDisplay(selection, capabilities.tracking, true);
  const requested = selection.failedSelection || selection.status.requestedModelId;
  const owner = requested && view.people.find(person => person.outfits.some(outfit => outfit.modelId === requested));
  const target = owner && owner.outfits.find(outfit => outfit.modelId === requested);
  const failedTarget = owner && target ? notificationText(owner.label + " / " + target.label) : "登録を確認できない姿";
  const previousExport = /could not import/i.test(warningMessage ?? "");
  const migration = /could not read|migrat|移行/i.test(warningMessage ?? "");
  const unregistered = /could not be registered/i.test(warningMessage ?? "");
  const problem = unregistered ? "表示中の姿を共有名簿に登録できません。名簿を確認してください。" :
    previousExport ? "前回の書き出しを移行できません。参照先を確認してください。" :
    migration ? "ステージ設定を読み込めず、移行できません。保存先を確認してください。" :
    warningMessage ? "モデル選択または構図が未保存です。保存先を確認してください。" :
    "姿を切り替えられません。登録内容と参照先を確認してください。";
  return <div className="settings-warnings">
    <SettingsInputWarning selection={selection}/>
    {showSelection && <div className="settings-warning" role="alert">
      <AlertTriangle size={18} aria-hidden="true"/>
      <span>{problem}
        {failedSwitch && requested && `　切替先　${failedTarget}`}
        {view.model && `　表示中　${notificationText(view.name + " / " + view.model.label)}`}
      </span>
      <PlayerButton onClick={() => openPage?.("characters")}>キャラクターで確認</PlayerButton>
    </div>}
  </div>;
}
