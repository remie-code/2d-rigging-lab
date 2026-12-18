import type { RuntimePlayerBrowserSourceStatusProvider } from "../broadcast-source/browser-source-bridge-handlers";
import type { RuntimePlayerBrowserSourceConfigStore } from "../broadcast-source/browser-source-config-store";
import { RuntimePlayerBrowserSourceServer } from "../broadcast-source/browser-source-server";
import { RuntimePlayerBrowserSourceSession, type BrowserSourceSessionStatusListener } from "../broadcast-source/browser-source-session";
import type { OutputEndpoint } from "./output-endpoint";

// Stage subscribes before settings are loaded. Keep the same provider across OFF/ON,
// including when the first attempt to obtain the persisted credentials fails.
export function createBrowserSourceOutput(
  store: Pick<RuntimePlayerBrowserSourceConfigStore, "getOrCreateConfig">
): OutputEndpoint & RuntimePlayerBrowserSourceStatusProvider {
  const listeners = new Set<BrowserSourceSessionStatusListener>();
  let status = new RuntimePlayerBrowserSourceSession({ token: "" }).getStatus();
  let server: RuntimePlayerBrowserSourceServer | undefined;
  let detach: (() => void) | undefined;
  let disconnect: (() => void) | undefined;
  let generation = 0;
  let loading: ReturnType<typeof store.getOrCreateConfig> | undefined;

  return {
    getStatus: () => server?.getStatus() ?? status,
    onStatusChanged(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async start(connect, onError) {
      const id = ++generation;
      loading = store.getOrCreateConfig();
      const config = await loading;
      if (generation !== id) return;
      server = new RuntimePlayerBrowserSourceServer({ port: config.preferredPort, token: config.token });
      detach = server.onStatusChanged((next) => {
        status = next;
        for (const listener of listeners) {
          try {
            listener(next);
          } catch (error) {
            console.error("Could not report Browser Source status", error);
          }
        }
        if (next.state === "error") onError(next.errorMessage ?? next.statusLabel);
      });
      disconnect = connect(server);
      await server.start();
    },
    async stop() {
      ++generation;
      disconnect?.();
      disconnect = undefined;
      // A first launch can still be writing the token. Drain it before reopening the slot.
      await loading?.catch(() => undefined);
      loading = undefined;
      await server?.stop();
      detach?.();
      detach = undefined;
      server = undefined;
    }
  };
}
