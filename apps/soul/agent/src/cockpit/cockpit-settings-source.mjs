// @ts-check
import { readFileSync } from "node:fs";

// Keep source assertions spanning several tabs in the same order as the dialog.
export function settingsSource() {
  const modules = [
    "settings-drawer", "settings/shared", "settings/preparation", "settings/select",
    "settings/stream", "settings/discord", "settings/role", "settings/operation", "settings/memory", "settings/log"
  ].map((path) => readFileSync(new URL(`./ui/${path}.mjs`, import.meta.url), "utf8").replace(/\r\n/g, "\n"));
  return modules.join("\n");
}
