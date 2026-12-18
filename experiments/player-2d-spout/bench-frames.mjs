// Each pipe gets its own mutable copy when another lane needs the same frame.
// A false result rejects this frame before modifying or enqueueing anything.
export function offerFrame({ pipe, info, lane, id, slot, data, now }) {
  if (!pipe.writable || pipe.writableNeedDrain) {
    info.busy.push(slot);
    return false;
  }
  // Eight opaque pixels. Encode a run-specific id, lane, generation and slot in RGB.
  const key = Buffer.alloc(24);
  id.copy(key);
  key.write(lane, 12);
  key.writeUInt32LE(info.generation, 16);
  key.writeUInt32LE(slot, 20);
  for (let i = 0; i < 8; i++) {
    key.copy(data, i * 4, i * 3, i * 3 + 3);
    data[i * 4 + 3] = 255;
  }
  data.copy(data, data.length - 32, 0, 32);
  const marker = data.subarray(0, 32).toString("hex");
  const at = now();
  pipe.write(data);
  info.writes.push({ slot, marker, at });
  return true;
}
