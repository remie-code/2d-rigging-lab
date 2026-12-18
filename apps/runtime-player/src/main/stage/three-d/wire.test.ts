import { expect, it, vi } from "vitest";
import { encodeLine, JsonLineDecoder } from "./wire";

it("decodes split UTF-8 and joined records with a partial tail", () => {
  const decoder = new JsonLineDecoder();
  const receive = vi.fn();
  const first = encodeLine({ name: "役者\nA" });
  const second = encodeLine({ seq: 2 });
  const third = encodeLine({ seq: 3 });
  const split = first.indexOf("役") + 1;
  decoder.push(first.subarray(0, split), receive);
  expect(receive).not.toHaveBeenCalled();
  decoder.push(Buffer.concat([first.subarray(split), second, third.subarray(0, -1)]), receive);
  expect(receive.mock.calls).toEqual([[{ name: "役者\nA" }], [{ seq: 2 }]]);
  decoder.push(third.subarray(-1), receive);
  expect(receive).toHaveBeenNthCalledWith(3, { seq: 3 });
});

it("bounds each record by UTF-8 byte length, even before its delimiter arrives", () => {
  const text = "役" + "a".repeat(65536 - Buffer.byteLength(JSON.stringify({ text: "役" })));
  const line = encodeLine({ text });
  expect(line.byteLength).toBe(65537);
  const receive = vi.fn();
  const decoder = new JsonLineDecoder();
  decoder.push(Buffer.concat([line, line.subarray(0, -1)]), receive);
  expect(receive).toHaveBeenCalledExactlyOnceWith({ text });
  expect(() => decoder.push(Buffer.from(" "), receive)).toThrow();
  expect(() => encodeLine({ text: text + "a" })).toThrow();
});

it.each([
  Buffer.from('{"name":"secret",}\n'), Buffer.from([123, 34, 255, 34, 58, 49, 125, 10]),
  Buffer.from('{"data":[1e999]}\n'), Buffer.from("[]\n"), Buffer.from("null\n"), Buffer.from("\n")
])("rejects malformed or non-object record %# before applying another message", (data) => {
  const receive = vi.fn();
  const decoder = new JsonLineDecoder();
  expect(() => decoder.push(Buffer.concat([data, encodeLine({ seq: 2 })]), receive))
    .toThrow(expect.objectContaining({ message: expect.not.stringContaining("secret") }));
  expect(receive).not.toHaveBeenCalled();
});

it("rejects non-finite fields before serialization can turn them into null", () => {
  expect(() => encodeLine({ view: { zoomScale: NaN } })).toThrow();
  expect(() => encodeLine({ weights: [{ value: Infinity }] })).toThrow();
});
