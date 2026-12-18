import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { createStageFramingStore } from "./stage-framing-store";

const v1 = { coordinateSpace: "stage-viewport-px-v1", zoomScale: 1.25, pan: { x: 185, y: -320 } };
const v2 = { coordinateSpace: "stage-frame-center-v2", zoomScale: 1.25, pan: { x: 320, y: -80 } };

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "stage-framing-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, "stage-selection", "runtime-player.json");
  await mkdir(path.dirname(file));
  const document = {
    schemaVersion: "runtime-player-stage-selection-v1",
    selectedModelId: "active",
    framing: {
      active: v1, inactive: { ...v1, zoomScale: 0.5, pan: { x: 10.75, y: -2.25 } }, migrated: v2
    },
    migration: { state: "pending", directoryPath: root, packageId: "old", transform: v1 }
  };
  await writeFile(file, JSON.stringify(document));
  return { root, file, document };
}

describe("Stage selection view migration", () => {
  it("converts every model and the pending window view once, retaining existing v2 values", async () => {
    const { root, file, document } = await fixture();
    const store = createStageFramingStore(root);
    const loaded = await store.read();
    const expected = {
      ...document,
      framing: {
        active: v2,
        inactive: { ...v2, zoomScale: 0.5, pan: { x: -259.25, y: -482.25 } },
        migrated: v2
      },
      migration: { ...document.migration, transform: v2 }
    };
    expect({ ...loaded, framing: Object.fromEntries(loaded.framing) }).toEqual({
      selectedModelId: "active", framing: expected.framing, migration: expected.migration
    });
    expect(await readFile(file, "utf8")).toBe(JSON.stringify(document));
    await store.save(loaded);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(expected);
    expect(await createStageFramingStore(root).read()).toEqual(loaded);
  });

  it("preserves an unreadable inactive view or pending transform until a valid retry", async () => {
    const { root, file, document } = await fixture();
    const store = createStageFramingStore(root);
    const valid = await store.read();
    for (const damaged of [
      { ...document, framing: { ...document.framing, inactive: { ...v1, zoomScale: Number.MAX_VALUE } } },
      { ...document, migration: { ...document.migration, transform: { ...v1, coordinateSpace: "unknown" } } }
    ]) {
      const bytes = JSON.stringify(damaged);
      await writeFile(file, bytes);
      await expect(store.read()).rejects.toThrow();
      await expect(store.save(valid)).rejects.toThrow();
      expect(await readFile(file, "utf8")).toBe(bytes);
    }
    await writeFile(file, JSON.stringify(document));
    expect(await store.read()).toEqual(valid);
  });
});
