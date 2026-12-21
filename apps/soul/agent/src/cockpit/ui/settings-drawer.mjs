// @ts-check
import { html, useState, useEffect, useLayoutEffect, useRef } from "../vendor/htm.preact.standalone.mjs";
import { streamLocksInputs } from "../view-logic/settings.mjs";
import { createConversationInstructionController, currentRoleView } from "../view-logic/conversation-instruction.mjs";
import { SettingsNotifications } from "./settings/notifications.mjs";
import { SettingsSelect } from "./settings/select.mjs";
import { DrawerStatus, settingsRequests } from "./settings/shared.mjs";
import { DirectAudioToggle, usePreparation } from "./settings/preparation.mjs";
import { StreamTab } from "./settings/stream.mjs";
import { DiscordTab } from "./settings/discord.mjs";
import { RoleTab } from "./settings/role.mjs";
import { OperationTab } from "./settings/operation.mjs";
import { MemoryTab } from "./settings/memory.mjs";
import { LogTab } from "./settings/log.mjs";

export { SettingsSelect, DrawerStatus, DirectAudioToggle };

/**
 * 設定のダイアログのタブ（配信の組み直し Domain E・stream-restructure.md §6: 配信の準備 / ロール / 運転 / 記憶 / ログ）。
 * Discord モード Domain G（discord-mode.md §9 の推奨）: 配信の準備の次に「Discord の準備」を足して 6 つ（ロール・運転・記憶・
 * ログは体験の外の共通の場所のまま）。
 */
export const SETTINGS_CATEGORIES = Object.freeze([
  Object.freeze({ id: "prepare", label: "配信の準備" }),
  Object.freeze({ id: "discord", label: "Discord の準備" }),
  Object.freeze({ id: "role", label: "ロール" }),
  Object.freeze({ id: "drive", label: "運転" }),
  Object.freeze({ id: "memory", label: "記憶" }),
  Object.freeze({ id: "log", label: "ログ" })
]);

/** @param {string} currentId @param {string} key @returns {string} */
export function settingsModalNextCategory(currentId, key) {
  const index = SETTINGS_CATEGORIES.findIndex((category) => category.id === currentId);
  if (index < 0) return SETTINGS_CATEGORIES[0].id;
  if (key === "Home") return SETTINGS_CATEGORIES[0].id;
  if (key === "End") return SETTINGS_CATEGORIES[SETTINGS_CATEGORIES.length - 1].id;
  if (key === "ArrowLeft") return SETTINGS_CATEGORIES[(index - 1 + SETTINGS_CATEGORIES.length) % SETTINGS_CATEGORIES.length].id;
  if (key === "ArrowRight") return SETTINGS_CATEGORIES[(index + 1) % SETTINGS_CATEGORIES.length].id;
  return currentId;
}

/**
 * Deterministic seam used by the real dialog key handler. Navigation is
 * delegated to the caller, which supplies the same guarded category action
 * used by tab clicks; focus is therefore moved only after that action is
 * accepted (or after explicit discard of a dirty draft).
 * @param {{ tabs: Array<any>; currentIndex: number; key: string; onNavigate: (nextId: string, after?: () => void) => void }} input
 * @returns {string | null}
 */
export function settingsModalKeyboardCategoryAction({ tabs, currentIndex, key, onNavigate }) {
  if (!Array.isArray(tabs) || currentIndex < 0 || currentIndex >= tabs.length) return null;
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return null;
  const currentTab = tabs[currentIndex];
  const currentId = currentTab && typeof currentTab.id === "string"
    ? currentTab.id.replace("cockpit-settings-tab-", "")
    : "";
  const nextId = settingsModalNextCategory(currentId, key);
  const nextTab = tabs.find((tab) => tab && tab.id === "cockpit-settings-tab-" + nextId);
  if (!nextTab) return null;
  onNavigate(nextId, () => {
    if (typeof nextTab.focus === "function") nextTab.focus();
  });
  return nextId;
}

/**
 * Shared executable navigation seam for every close/back/category path.
 * @param {{ dirty?: boolean; action: () => void; onPrompt: (action: () => void) => void }} input
 * @returns {"prompt" | "proceed"}
 */
export function settingsModalGuardedNavigation({ dirty, action, onPrompt }) {
  if (settingsModalCloseAction({ dirty }) === "prompt") {
    onPrompt(action);
    return "prompt";
  }
  action();
  return "proceed";
}

/**
 * Shared fake-only event routing seam. The mounted handlers below all call
 * this through `runGuardedNavigation`; keeping the event kind explicit makes
 * the dirty contract executable without a DOM dependency.
 * 配信の組み直し Domain E: 旧「頭脳」の種類（"brain"）は消した（頭の選択はロールの選択になり、未保存の会話指示が
 * あってもロールの select は編集ページの外にしか無い）。
 * @param {{ eventType: string; dirty?: boolean; action: () => void; onPrompt: (action: () => void) => void }} input
 * @returns {"prompt" | "proceed" | null}
 */
export function settingsModalEventRoute({ eventType, dirty, action, onPrompt }) {
  if (!["close", "back", "category-click", "category-keyboard"].includes(eventType)) return null;
  return settingsModalGuardedNavigation({ dirty, action, onPrompt });
}

/** @param {{ dirty?: boolean }} state @returns {"prompt" | "close"} */
export function settingsModalCloseAction(state) {
  return state && state.dirty ? "prompt" : "close";
}

/** @param {number} index @param {number} length @param {boolean} shift @returns {number} */
export function settingsModalFocusBoundary(index, length, shift) {
  if (length <= 0) return -1;
  if (shift && index <= 0) return length - 1;
  if (!shift && index >= length - 1) return 0;
  return index;
}

/** @param {Array<any>} nodes @returns {Array<any>} */
export function settingsModalFocusableNodes(nodes) {
  return nodes.filter((node) => {
    const element = /** @type {any} */ (node);
    if (element.disabled || element.tabIndex < 0 || element.closest?.("[hidden], [inert], [aria-hidden=true]")) return false;
    // A collapsed details still exposes its summary, including controls inside it.
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === "DETAILS" && !parent.open && !parent.querySelector(":scope > summary")?.contains(element)) {
        return false;
      }
    }
    return !element.getClientRects || element.getClientRects().length > 0;
  });
}

/** @param {Array<any>} nodes @returns {any | null} */
export function settingsModalFocusEntryTarget(nodes) {
  return settingsModalFocusableNodes(nodes)[0] || null;
}

/** @param {any} previous @param {boolean} open @returns {any | null} */
export function settingsModalFocusReturnTarget(previous, open) {
  return open ? null : previous || null;
}

/**
 * Accessible Cockpit Settings modal. The component stays mounted while closed
 * so immediate-control input state survives a close/reopen cycle. The
 * conversation editor is a page within this same dialog (ロールのタブの中); it never creates a
 * nested dialog or changes existing immediate-setting endpoint handlers.
 *
 * @param {{ open?: boolean; onClose?: () => void; settings: any; discordAvailable?: boolean; speakStartFixed?: boolean | null;
 *   chatDisplay?: string | null;
 *   applySnapshot: (s: any) => void; fetchImpl?: any; promptEditorSlot?: any;
 *   saveStreamPrep: (request: () => Promise<{ ok: boolean; status?: number; j: any }>) => Promise<void>; streamPrepSaving?: boolean;
 *   draftDirty?: boolean; dirty?: boolean; onDiscardDraft?: () => void; onContinueDraft?: () => void;
 *   closeRequestRef?: { current: (() => void) | null }; driveSlot?: any; logSlot?: any; notifications?: any; notificationSlot?: any }} props
 */
export function CockpitSettingsModal({
  open,
  onClose,
  settings,
  discordAvailable = false,
  speakStartFixed = null,
  chatDisplay,
  applySnapshot,
  saveStreamPrep,
  streamPrepSaving = false,
  fetchImpl,
  promptEditorSlot,
  draftDirty = false,
  dirty = false,
  onDiscardDraft,
  onContinueDraft,
  closeRequestRef,
  driveSlot = null,
  logSlot = null, notifications, notificationSlot = null
}) {
  const [activeCategory, setActiveCategory] = useState("prepare");
  const [conversationEditorOpen, setConversationEditorOpen] = useState(false);
  const [conversationEditorVersion, setConversationEditorVersion] = useState(0);
  const conversationEditorRef = useRef(/** @type {any} */ (null));
  if (!conversationEditorRef.current) {
    conversationEditorRef.current = createConversationInstructionController({
      fetchImpl,
      onFailure: failure => notifications?.report(failure),
      onChange: () => setConversationEditorVersion((/** @type {number} */ value) => value + 1)
    });
  }
  const conversationEditor = conversationEditorRef.current;
  // Reading the version makes the controller's injected change hook an
  // explicit render dependency while keeping the state itself outside JSX.
  void conversationEditorVersion;
  // 性格の指示（会話指示）の編集は今のロール（snapshot の role）だけ。
  const currentRole = currentRoleView(settings && settings.role);
  const editorRoleId = currentRole ? currentRole.id : "";
  const conversationEditorState = conversationEditor.getState(editorRoleId);
  const [closeWarning, setCloseWarning] = useState(false);
  const warningOrigin = useRef(/** @type {HTMLElement | null} */ (null));
  const pendingNavigationRef = useRef(/** @type {(() => void) | null} */ (null));
  const dialogRef = useRef(/** @type {HTMLElement | null} */ (null));
  const previousFocusRef = useRef(/** @type {HTMLElement | null} */ (null));
  const wasOpenRef = useRef(false);
  const isDraftDirty = !!(draftDirty || dirty || (conversationEditorOpen && conversationEditorState.dirty));
  // 場の途中（開きかけ・開いている・閉じかけ）か。マイク・文字起こしとロールの選択・編集はこの間触れない。
  const streamLocked = streamLocksInputs(settings && settings.stream);
  const tabProps = { activeCategory, settings, applySnapshot, notifications, streamLocked, ...settingsRequests(fetchImpl) };
  const prepProps = { ...tabProps, fetchImpl, saveStreamPrep, streamPrepSaving };
  const preparation = usePreparation(prepProps);

  // Detail navigation temporarily hides the editor. Never discard or reload it.
  const lastPanelFocus = useRef(/** @type {HTMLElement | null} */ (null));
  const [origin, setOrigin] = useState(/** @type {{ category: string; target: HTMLElement | null } | null} */ (null));
  const restoreFocus = useRef(/** @type {HTMLElement | null} */ (null));
  const clearDetails = () => {
    if (!origin) return;
    notifications.returnFromDetails();
    setOrigin(null);
  };
  const showDetails = () => {
    const target = lastPanelFocus.current;
    setOrigin(origin ?? {
      category: activeCategory,
      target: target?.closest("[role=tabpanel]")?.id === "cockpit-settings-panel-" + activeCategory ? target : null
    });
    setActiveCategory("log");
  };
  const returnFromDetails = () => {
    if (!origin) return;
    restoreFocus.current = origin.target ?? document.getElementById("cockpit-settings-tab-" + origin.category);
    setActiveCategory(origin.category);
    clearDetails();
  };
  useLayoutEffect(() => {
    if (!origin && restoreFocus.current) {
      const target = restoreFocus.current;
      restoreFocus.current = null;
      target.focus();
      if (document.activeElement !== target) /** @type {HTMLElement | null | undefined} */ (dialogRef.current?.querySelector("[aria-selected=true]"))?.focus();
    }
  }, [origin]);
  const runGuardedNavigation = (/** @type {() => void} */ action, /** @type {string} */ eventType = "close") => {
    settingsModalEventRoute({
      eventType,
      dirty: isDraftDirty,
      action,
      onPrompt: (pendingAction) => {
        warningOrigin.current = /** @type {HTMLElement | null} */ (globalThis.document?.activeElement);
        pendingNavigationRef.current = pendingAction;
        setCloseWarning(true);
      }
    });
  };

  const requestClose = () => {
    runGuardedNavigation(() => {
      setCloseWarning(false);
      clearDetails();
      if (typeof onClose === "function") onClose();
    }, "close");
  };

  const discardCurrentConversationDraft = () => {
    conversationEditor.discard(editorRoleId);
    if (typeof onDiscardDraft === "function") onDiscardDraft();
  };

  const continueCurrentConversationDraft = () => {
    setCloseWarning(false);
    pendingNavigationRef.current = null;
    warningOrigin.current?.focus();
    warningOrigin.current = null;
    if (typeof onContinueDraft === "function") onContinueDraft();
  };

  const completeDiscardNavigation = () => {
    warningOrigin.current = null;
    discardCurrentConversationDraft();
    setCloseWarning(false);
    const action = pendingNavigationRef.current;
    pendingNavigationRef.current = null;
    if (action) action();
  };

  const requestCategory = (
    /** @type {string} */ categoryId,
    /** @type {(() => void) | undefined} */ afterNavigation,
    /** @type {string} */ eventType = "category-click"
  ) => {
    if (origin && categoryId === origin.category) return returnFromDetails();
    if (categoryId === activeCategory) return;
    runGuardedNavigation(() => {
      clearDetails();
      setActiveCategory(categoryId);
      if (categoryId !== "role") setConversationEditorOpen(false);
      if (typeof afterNavigation === "function") afterNavigation();
      else /** @type {HTMLElement | null | undefined} */ (dialogRef.current?.querySelector(`#cockpit-settings-tab-${categoryId}`))?.focus();
    }, eventType);
  };

  // Changing pages removes the focused button. Keep focus inside the same dialog.
  const previousEditorOpen = useRef(conversationEditorOpen);
  useLayoutEffect(() => {
    const changed = previousEditorOpen.current !== conversationEditorOpen;
    previousEditorOpen.current = conversationEditorOpen;
    if (!changed || !open || activeCategory !== "role") return;
    const selector = conversationEditorOpen ? ".conversation-instruction-back" : ".conversation-instruction-open";
    const button = /** @type {HTMLElement | null | undefined} */ (dialogRef.current?.querySelector(selector));
    button?.focus();
  }, [open, activeCategory, conversationEditorOpen]);

  const requestEditorBack = () => runGuardedNavigation(() => setConversationEditorOpen(false), "back");

  useEffect(() => {
    if (editorRoleId && conversationEditorOpen && !conversationEditorState.loaded && conversationEditorState.status === "idle") {
      conversationEditor.load(editorRoleId);
    }
  }, [conversationEditorOpen, editorRoleId, conversationEditorState.loaded, conversationEditorState.status]);

  useEffect(() => {
    if (!isDraftDirty && closeWarning) {
      setCloseWarning(false);
      pendingNavigationRef.current = null;
    }
  }, [isDraftDirty, closeWarning]);

  // The header gear uses this ref when the modal is already open, so dirty
  // drafts cannot be closed by bypassing the shell's close guard.
  useLayoutEffect(() => {
    if (!closeRequestRef || typeof closeRequestRef !== "object") return undefined;
    closeRequestRef.current = requestClose;
    return () => {
      if (closeRequestRef.current === requestClose) closeRequestRef.current = null;
    };
  }, [closeRequestRef, origin, open, editorRoleId, isDraftDirty, onClose, onDiscardDraft, onContinueDraft]);

  useLayoutEffect(() => {
    if (!open || !closeWarning) return;
    /** @type {HTMLElement | null | undefined} */ (dialogRef.current?.querySelector(".cockpit-settings-dirty-warning button:last-child"))?.focus();
  }, [open, closeWarning]);

  // One modal owns focus entry/containment/return and Escape handling.
  useLayoutEffect(() => {
    const doc = globalThis.document;
    if (!open || !doc || !dialogRef.current) {
      const returnTarget = settingsModalFocusReturnTarget(previousFocusRef.current, !!open);
      if (!open && wasOpenRef.current && returnTarget) {
        returnTarget.focus();
        previousFocusRef.current = null;
      }
      wasOpenRef.current = !!open;
      return undefined;
    }
    if (!wasOpenRef.current) {
      // 通常画面の通知も、同じ記録を選択してから設定を開く。
      if (notifications?.getSnapshot?.().selectedId) showDetails();
      previousFocusRef.current = /** @type {HTMLElement | null} */ (doc.activeElement);
      const first = settingsModalFocusEntryTarget(Array.from(dialogRef.current.querySelectorAll("[data-cockpit-settings-focus], button, input, select, textarea")));
      if (first && typeof first.focus === "function") first.focus();
    }
    wasOpenRef.current = true;
    const dialog = dialogRef.current;
    const onKeyDown = (/** @type {KeyboardEvent} */ ev) => {
      if (ev.defaultPrevented || ev.isComposing) return;
      if (ev.key === "Escape") {
        // Native pickers own Escape until their list is dismissed.
        if (globalThis.CSS?.supports("selector(select:open)") && dialog.querySelector("select:open")) return;
        if (closeWarning) {
          ev.preventDefault();
          continueCurrentConversationDraft();
          return;
        }
        ev.preventDefault();
        if (origin) returnFromDetails();
        else requestClose();
        return;
      }
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
        const tabs = Array.from(dialog.querySelectorAll("[role='tab']"));
        const currentIndex = tabs.indexOf(doc.activeElement);
        if (currentIndex >= 0) {
          const nextId = settingsModalKeyboardCategoryAction({
            tabs,
            currentIndex,
            key: ev.key,
            onNavigate: (nextId, after) => requestCategory(nextId, after, "category-keyboard")
          });
          if (nextId) {
            ev.preventDefault();
            return;
          }
        }
      }
      if (ev.key !== "Tab") return;
      const focusable = settingsModalFocusableNodes(Array.from(dialog.querySelectorAll("button, input, select, textarea, summary, a[href], [tabindex]")));
      if (focusable.length === 0) return;
      const first = /** @type {HTMLElement} */ (focusable[0]);
      const last = /** @type {HTMLElement} */ (focusable[focusable.length - 1]);
      const current = doc.activeElement;
      const currentIndex = focusable.indexOf(current);
      const boundaryIndex = settingsModalFocusBoundary(currentIndex, focusable.length, ev.shiftKey);
      if (ev.shiftKey && current === first) {
        ev.preventDefault();
        /** @type {HTMLElement} */ (focusable[boundaryIndex]).focus();
      } else if (!ev.shiftKey && current === last) {
        ev.preventDefault();
        /** @type {HTMLElement} */ (focusable[boundaryIndex]).focus();
      }
    };
    dialog.addEventListener("keydown", onKeyDown);
    return () => dialog.removeEventListener("keydown", onKeyDown);
  }, [open, origin, activeCategory, editorRoleId, conversationEditorOpen, closeWarning, isDraftDirty, onClose, onDiscardDraft, onContinueDraft]);

  return html`
    <div class="cockpit-settings-backdrop" data-open=${open ? "true" : "false"} hidden=${!open}
      onClick=${(/** @type {any} */ ev) => { if (ev && ev.target === ev.currentTarget) requestClose(); }}>
    <section id="cockpit-settings-dialog" ref=${dialogRef}
      class=${"cockpit-settings-modal" + (open ? " open" : "")}
      onfocusin=${(/** @type {any} */ event) => {
        if (event.target.closest("[role=tabpanel]")) lastPanelFocus.current = event.target;
      }}
      role="dialog" aria-modal="true" aria-labelledby="cockpit-settings-title" tabIndex="-1">
      <div class="drawer-head cockpit-settings-head">
        <h2 id="cockpit-settings-title">準備・設定</h2>
        <button class="cockpit-settings-close" type="button" aria-label="設定を閉じる" data-cockpit-settings-focus="true" onClick=${requestClose}>閉じる</button>
      </div>
      <nav class="cockpit-settings-tabs" aria-label="Settings categories" role="tablist">
        ${SETTINGS_CATEGORIES.map((category) => html`
          <button key=${category.id} id=${"cockpit-settings-tab-" + category.id}
            class="cockpit-settings-tab" type="button" role="tab"
            aria-selected=${activeCategory === category.id}
            aria-controls=${"cockpit-settings-panel-" + category.id}
            tabIndex=${activeCategory === category.id ? 0 : -1}
            onClick=${() => requestCategory(category.id)}>${category.label}</button>
          `)}
      </nav>
      ${notificationSlot ?? (notifications && open ? html`<${SettingsNotifications} notifications=${notifications} onDetails=${showDetails} />` : null)}
      ${closeWarning ? html`
        <div class="cockpit-settings-dirty-warning" role="status" aria-live="polite">
          <span>未保存の性格の指示があります。</span>
          <button type="button" onClick=${completeDiscardNavigation}>破棄して続ける</button>
          <button type="button" onClick=${continueCurrentConversationDraft}>編集を続ける</button>
        </div>
      ` : null}
      <${StreamTab} ...${prepProps} preparation=${preparation} chatDisplay=${chatDisplay} />
      <${DiscordTab} open=${open} ...${prepProps} preparation=${preparation} discordAvailable=${discordAvailable} />
      <${RoleTab} ...${tabProps} speakStartFixed=${speakStartFixed}
        currentRole=${currentRole} editorRoleId=${editorRoleId} conversationEditor=${conversationEditor}
        conversationEditorOpen=${conversationEditorOpen} setConversationEditorOpen=${setConversationEditorOpen}
        conversationEditorState=${conversationEditorState} promptEditorSlot=${promptEditorSlot}
        requestEditorBack=${requestEditorBack} />
      <${OperationTab} ...${tabProps} driveSlot=${driveSlot} />
      <${MemoryTab} open=${open} ...${tabProps} />
      <${LogTab} ...${tabProps} open=${open} logSlot=${logSlot} onReturnFromDetails=${origin ? returnFromDetails : null} />
    </section>
    </div>
  `;
}

// Backwards-compatible name retained for existing imports while the rendered
// surface is now the accessible Cockpit Settings modal.
export const SettingsDrawer = CockpitSettingsModal;
