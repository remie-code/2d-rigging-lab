import { useEffect, useId, useRef, useState } from "react";
import { ScanFace, TriangleAlert } from "lucide-react";
import type { HandTrackingStatus } from "../../preload/hand-tracking-bridge-contract";

import { PlayerButton, PlayerStatus } from "../control-window-components";
import type { PlayerSurfaceProps } from "../player-ui";
import { connectionView, createLookForwardRequest, frontView, type TrackingSnapshot } from "./tracking-status";
import "./tracking-strip.css";

type StatusSource<T> = {
  getStatus: () => Promise<T>;
  onStatusChanged: (listener: (status: T) => void) => () => void;
};

// A notification takes precedence over an earlier read, including a failed read.
// The input stream and profile have independent clocks.
export function watchStatus<T>(source: StatusSource<T>, apply: (status: T | null) => void, revision?: (status: T) => number) {
  let active = true;
  let generation = 0;
  let latest = -1;
  function accept(status: T) {
    if (revision) {
      const version = revision(status);
      if (version < latest) return;
      latest = version;
    }
    generation++;
    apply(status);
  }
  const unsubscribe = source.onStatusChanged(status => {
    if (active) accept(status);
  });
  async function read() {
    const current = ++generation;
    const status = await source.getStatus().catch(() => null);
    if (active && current === generation) {
      if (status === null) apply(null);
      else accept(status);
    }
  }
  void read();
  return {
    read,
    dispose() {
      active = false;
      unsubscribe();
    }
  };
}

export function TrackingStrip(props: PlayerSurfaceProps) {
  return props.capabilities.tracking ? <TrackingControls {...props} /> : null;
}

export function useTracking({ selection, notify }: PlayerSurfaceProps) {
  const api = window.runtimePlayer;
  const [input, setInput] = useState<TrackingSnapshot["input"]>();
  const [profile, setProfile] = useState<TrackingSnapshot["profile"]>();
  const [preferences, setPreferences] = useState<TrackingSnapshot["preferences"]>();
  const [hand, setHand] = useState<HandTrackingStatus | null>();
  const [pending, setPending] = useState<"start" | "stop" | "refresh" | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const mounted = useRef(false);
  const refresh = useRef<() => Promise<void>>(async () => {});
  const model = selection?.status.displayedModelId;
  const owner = useRef(0);
  const receiveRequest = useRef(0);

  useEffect(() => {
    mounted.current = true;
    const inputWatch = watchStatus(api.input, setInput);
    const profileWatch = watchStatus(api.inputProfile, setProfile);
    const prefsWatch = watchStatus(api.inputPreferences, setPreferences, status => status.revision);
    const handWatch = watchStatus(api.handTracking, setHand, status => status.revision);
    refresh.current = async () => {
      await Promise.all([inputWatch.read(), profileWatch.read(), prefsWatch.read(), handWatch.read()]);
    };
    const onFocus = () => { void refresh.current(); };
    window.addEventListener("focus", onFocus);
    return () => {
      mounted.current = false;
      window.removeEventListener("focus", onFocus);
      inputWatch.dispose();
      profileWatch.dispose();
      prefsWatch.dispose();
      handWatch.dispose();
    };
  }, [api]);

  useEffect(() => {
    owner.current++;
    setCalibrating(false);
  }, [model, profile?.threeDCalibration?.generation, profile?.activeProfileId]);

  const snapshot = { input: input ?? null, profile: profile ?? null, preferences: preferences ?? null };
  const loading = input === undefined || (input?.connectionState === "idle" && preferences === undefined);
  const connection = connectionView(snapshot, hand?.connected && hand.preferences.enabled);
  const action = connection.action;
  const front = frontView(snapshot, selection);
  const starting = pending === "start";
  const receivingBusy = !!pending && !starting;

  async function receive() {
    if (receivingBusy || loading) return;
    const current = ++receiveRequest.current;
    const active = () => mounted.current && current === receiveRequest.current;
    const request = starting ? "stop" : action;
    setPending(request);
    try {
      if (request === "start") await api.input.connect();
      if (request === "stop") {
        owner.current++;
        setCalibrating(false);
        await api.input.disconnect();
      }
      // Both windows can operate the same receiver. Read its current state
      // instead of applying an old command response over a newer notification.
      if (active()) await refresh.current();
    } catch {
      if (active()) {
        notify("受信状態を変更できませんでした。", "error");
        await refresh.current();
      }
    } finally {
      if (active()) setPending(null);
    }
  }

  async function calibrate() {
    if (pending || calibrating || front.disabled || !profile) return;
    const current = ++owner.current;
    const active = () => mounted.current && owner.current === current;
    setCalibrating(true);
    try {
      const result = await api.inputProfile.lookForward(createLookForwardRequest(profile));
      if (!active() || result.superseded) return;
      if (result.result === "ok") {
        notify(profile?.threeDCalibration?.profileId ? "3Dの正面をプロファイルに保存しました。" : "今回の正面を合わせました。", "success");
      } else {
        notify(profile?.threeDCalibration ? result.message : "顔を検出できません。正面を向いて再試行してください。", "error");
      }
    } catch {
      if (active()) notify("正面合わせに失敗しました。もう一度お試しください。", "error");
    } finally {
      if (active()) {
        setCalibrating(false);
        void refresh.current();
      }
    }
  }

  return { input, profile, preferences, hand, pending, loading, receivingBusy, starting, connection, front, calibrating, receive, calibrate, refresh };
}

function TrackingControls(props: PlayerSurfaceProps) {
  const { input, profile, pending, loading, receivingBusy, starting, connection, front, calibrating, receive, calibrate, refresh } = useTracking(props);
  const hint = useId();
  const warning = props.selection?.status.inputWarning
    ? "3D入力が遅れています。復帰しない場合は同じモデルを選び直してください。" : null;
  const retryProfile = profile === null && input?.connectionState === "receiving";
  return (
    <section className="tracking-strip" aria-label="トラッキング">
      <div className="tracking-connection" data-testid="player-connection">
        <h2><ScanFace aria-hidden size={23} />iFacialMocap</h2>
        <span role="status">
          <PlayerStatus tone={loading ? "neutral" : connection.tone}>
            {loading ? "確認中" : connection.label}
          </PlayerStatus>
        </span>
        {!loading && warning ? <span role="alert" className="tracking-delay" title={warning} aria-label={warning}>3D遅延</span>
          : !loading && connection.detail && <span className="tracking-detail">{connection.detail}</span>}
        <PlayerButton className="tracking-receive" onClick={receive} disabled={loading || receivingBusy}>
          {starting ? "停止" : pending === "stop" ? "停止中" : pending || loading ? "確認中" : connection.button}
        </PlayerButton>
      </div>
      <div className="tracking-front" data-testid="player-front">
        <PlayerButton variant="primary" className="tracking-calibrate" aria-describedby={hint}
          disabled={loading || !!pending || calibrating || front.disabled} onClick={calibrate}>
          <ScanFace aria-hidden size={24} />
          {calibrating || profile?.threeDCalibration?.phase === "calibrating" ? "正面を確認中" : "正面に合わせる"}
        </PlayerButton>
        <div id={hint} className="tracking-hint" role="status">
          {loading || profile === undefined ? "入力を確認中" : retryProfile ?
            <PlayerButton onClick={() => void refresh.current()}>校正情報を再確認</PlayerButton> :
            <>
              <span className={front.warning ? "tracking-warning" : undefined}>
                {front.warning && <TriangleAlert aria-hidden size={15} />}{front.first}
              </span>
              <span>{front.second}</span>
            </>}
        </div>
      </div>
    </section>
  );
}
