// The product and the experiment must resolve one IPC mock even with nested pnpm stores.
import { vi } from "vitest";
export const ipcMain = { handle: vi.fn() };
