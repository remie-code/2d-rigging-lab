import type { RuntimePlayerBrowserSourceBindAddress } from "../../preload/browser-source-status-contract";
import { runtimePlayerBrowserSourceProtocolVersion } from "../../preload/browser-source-transport-contract";

export const runtimePlayerBrowserSourceBindAddress =
  "127.0.0.1" satisfies RuntimePlayerBrowserSourceBindAddress;

export const runtimePlayerBrowserSourceDefaultPort = 17308 as const;

export const runtimePlayerBrowserSourceTokenQueryKey = "token" as const;

export function createBrowserSourceStageUrl(input: {
  readonly port: number;
  readonly token: string;
}): string {
  const url = new URL(
    `http://${runtimePlayerBrowserSourceBindAddress}:${input.port}/stage`
  );
  url.searchParams.set(runtimePlayerBrowserSourceTokenQueryKey, input.token);
  return url.toString();
}

export function createBrowserSourceWebSocketPath(token: string): string {
  const query = new URLSearchParams({
    [runtimePlayerBrowserSourceTokenQueryKey]: token,
    v: String(runtimePlayerBrowserSourceProtocolVersion)
  });
  return `/ws?${query}`;
}

export function createBrowserSourceWebSocketUrl(input: {
  readonly port: number;
  readonly token: string;
}): string {
  return new URL(
    createBrowserSourceWebSocketPath(input.token),
    `ws://${runtimePlayerBrowserSourceBindAddress}:${input.port}`
  ).toString();
}
