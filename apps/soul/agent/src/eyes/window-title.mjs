// Whitespace is part of the window's name. Only an entirely blank value means clear.
export function normalizeWindowTitle(value) {
  return typeof value === "string" && value.trim() ? value : null;
}
