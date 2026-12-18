import { vi } from "vitest";

export function createStageFrameGl() {
  return {
    SCISSOR_TEST: 0x0c11,
    COLOR_BUFFER_BIT: 0x4000,
    enable: vi.fn(),
    disable: vi.fn(),
    clearColor: vi.fn(),
    scissor: vi.fn(),
    clear: vi.fn()
  };
}
