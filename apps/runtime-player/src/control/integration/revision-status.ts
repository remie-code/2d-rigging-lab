import { useMemo, useSyncExternalStore } from "react";

interface StatusApi<T> {
  getStatus(): Promise<T>;
  onStatusChanged(listener: (status: T) => void): () => void;
}

export function createRevisionStatus<T extends { readonly revision: number }>(api: StatusApi<T>) {
  let snapshot: { value: T | null; failed: boolean; pending: boolean } = {
    value: null, failed: false, pending: false
  };
  let lifecycle = 0;
  let requestId = 0;
  let reading = false;
  let notifications = 0;
  let changed: (() => void) | undefined;

  function update(patch: Partial<typeof snapshot>) {
    snapshot = { ...snapshot, ...patch };
    changed?.();
  }

  function receive(value: T) {
    if (snapshot.value && snapshot.value.revision > value.revision) return;
    notifications++;
    if (reading) {
      requestId++;
      reading = false;
      update({ value, failed: false, pending: false });
    } else {
      update({ value, failed: false });
    }
  }

  async function request(action?: () => Promise<T>) {
    if (!changed || snapshot.pending) return;
    const id = ++requestId;
    reading = !action;
    const before = notifications;
    update({ pending: true });
    try {
      const next = await (action ? action() : api.getStatus());
      if (id === requestId) receive(next);
    } catch {
      if (id === requestId && notifications === before) update({ failed: true });
    } finally {
      if (id === requestId) {
        reading = false;
        update({ pending: false });
      }
    }
  }

  return {
    read: () => snapshot,
    receive,
    request,
    subscribe(listener: () => void) {
      changed = listener;
      const active = ++lifecycle;
      const unsubscribe = api.onStatusChanged(value => {
        if (active === lifecycle) receive(value);
      });
      if (!snapshot.value) void request();
      return () => {
        lifecycle++;
        requestId++;
        reading = false;
        changed = undefined;
        snapshot = { value: null, failed: false, pending: false };
        unsubscribe();
      };
    }
  };
}

export function useRevisionStatus<T extends { readonly revision: number }>(api: StatusApi<T>) {
  const store = useMemo(() => createRevisionStatus(api), [api]);
  const state = useSyncExternalStore(store.subscribe, store.read, store.read);
  return { ...state, request: store.request, receive: store.receive };
}
