import { vi } from "vitest";

vi.mock("node:dgram", () => ({
  createSocket: () => { throw new Error("No UDP sockets in this test"); }
}));
