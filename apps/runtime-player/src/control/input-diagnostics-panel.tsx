import { Copy } from "lucide-react";
import type {
  RuntimePlayerInputDiagnosticsSnapshot,
  RuntimePlayerInputRemoteEndpoint,
  RuntimePlayerInputStatus
} from "../preload/input-bridge-contract";
import type { TrackingVector3 } from "../preload/input-tracking-frame-contract";
import { PlayerButton } from "./control-window-components";
import { diagnosticJson, diagnosticText } from "./integration/diagnostics-data";
import { DiagnosticRows, measure } from "./integration/diagnostics-details";

function remote(endpoint?: RuntimePlayerInputRemoteEndpoint) {
  return endpoint ? endpoint.address + ":" + endpoint.port : "なし";
}

function vector(value?: TrackingVector3) {
  return value && "x " + value.x.toFixed(3) + "　y " + value.y.toFixed(3) + "　z " + value.z.toFixed(3);
}

export function InputDiagnosticsPanel({ status, diagnostics, copy, copying }: {
  status: RuntimePlayerInputStatus | null;
  diagnostics: RuntimePlayerInputDiagnosticsSnapshot | null;
  copy: () => void;
  copying: boolean;
}) {
  const snapshot = diagnostics ?? status?.diagnostics;
  const handshake = snapshot?.handshake;
  const parsed = snapshot?.parsedFrame;
  const parser = snapshot?.parser;
  return <details className="diagnostic-input">
    <summary>入力診断</summary>
    <PlayerButton onClick={copy} disabled={copying}>
      <Copy size={18} aria-hidden="true"/>入力診断をコピー
    </PlayerButton>
    <DiagnosticRows rows={[
      ["受信状態", status && { idle: "停止中", listening: "受信待ち", receiving: "受信中", stale: "途絶", error: "エラー" }[status.connectionState]],
      ["通信", status?.transportLabel], ["受信ポート", status?.receivePort],
      ["ローカルIP", status && (status.localIpCandidates.join("、") || "未検出")],
      ["iPhone IP", status?.iphoneHost ?? "指定なし"], ["送信元", remote(status?.remote)],
      ["ハンドシェイク", handshake && { "not-attempted": "未実行", pending: "送信中", sent: "送信済み", error: "エラー" }[handshake.result]],
      ["送信先", remote(handshake?.target)], ["送信開始", handshake?.attemptedAtIso],
      ["送信完了", handshake?.completedAtIso], ["送信エラー", handshake?.errorMessage ?? "なし"],
      ["受信数", status?.packetCount], ["受信速度", measure(status?.estimatedFps, "fps")],
      ["最終受信", status?.lastPacketAtIso], ["受信からの経過", measure(status?.lastPacketAgeMs)],
      ["不正な区間数", parser?.malformedSegmentCount], ["更新時刻", snapshot?.updatedAtIso],
      ["受信エラー", status?.errorMessage ?? "なし"]
    ]} />
    <h3>生データのサンプル</h3>
    <pre>{diagnosticText(snapshot?.rawFrameSample ?? "未受信")}</pre>
    <h3>解析結果</h3>
    <DiagnosticRows rows={[
      ["ブレンドシェイプ数", parsed?.blendshapeCount],
      ["頭の回転", vector(parsed?.headRotationEulerDeg)], ["頭の位置", vector(parsed?.headPositionRaw)],
      ["左目", vector(parsed?.leftEyeEulerDeg)], ["右目", vector(parsed?.rightEyeEulerDeg)]
    ]} />
    {!!parsed?.blendshapes.length && <ul className="diagnostic-shapes">
      {parsed.blendshapes.map(({ name, value }, index) =>
        <li key={index}>{diagnosticText(name)}　{value.toFixed(3)}</li>)}
    </ul>}
    <h3>正規化したトラッキングデータ</h3>
    <pre>{snapshot?.trackingFrame ? diagnosticJson(snapshot.trackingFrame) : "未取得"}</pre>
    <DiagnosticRows rows={[
      ["解析の警告", parser?.parseWarnings.join("　") || "なし"],
      ["直近の解析エラー", parser?.lastParseError ?? "なし"],
      ["正規化の警告", snapshot?.normalizationWarnings?.join("　") || "なし"]
    ]} />
  </details>;
}
