import { useEffect, useState } from "react";

// Subscribe before reading. A delayed read must never replace a live notification.
export function subscribeDiagnostics<T>(
  read: () => Promise<T>,
  listen: (receive: (value: T) => void) => () => void,
  receive: (value: T) => void,
  fail: () => void
) {
  let active = true;
  let notified = false;
  let revision = -1;
  let unsubscribe: (() => void) | undefined;
  function accept(value: T) {
    if (!active) return;
    if (value && typeof value === "object" && "revision" in value && typeof value.revision === "number") {
      if (value.revision < revision) return;
      revision = value.revision;
    }
    receive(value);
  }
  try {
    unsubscribe = listen(value => {
      notified = true;
      accept(value);
    });
    void read().then(value => {
      if (!notified) accept(value);
    }, () => {
      if (active && !notified) fail();
    });
  } catch {
    fail();
  }
  return () => {
    active = false;
    unsubscribe?.();
  };
}

export function useDiagnosticSource<T>(
  enabled: boolean,
  read: () => Promise<T>,
  listen: (receive: (value: T) => void) => () => void
) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ value: T | null; failed: boolean }>({ value: null, failed: false });
  useEffect(() => {
    if (!enabled) return;
    setState({ value: null, failed: false });
    return subscribeDiagnostics(read, listen, value => setState({ value, failed: false }),
      () => setState({ value: null, failed: true }));
  }, [enabled, read, listen, attempt]);
  return { ...state, retry: () => setAttempt(n => n + 1) };
}

// Raw input, error strings and user-chosen names are untrusted. Suppress the
// entire field, including malformed/encoded URLs, instead of parsing a suffix.
export function diagnosticText(text: string): string {
  return /(?:https?|wss?)(?::|%3a)|token\b\s*(?:["']?\s*[:=]|%3d|\s+\S)|bearer\s+|(?:^|[^\w-])[\w-]{32}(?![\w-])/i.test(text)
    ? "（認証情報を非表示）" : text;
}

export function diagnosticJson(value: unknown): string {
  return JSON.stringify(value, (key, field: unknown) => {
    if (/token|url|authorization|password/i.test(key) || diagnosticText(key) !== key) return undefined;
    return typeof field === "string" ? diagnosticText(field) : field;
  }, 2);
}
