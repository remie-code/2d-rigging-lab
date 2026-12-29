import { TextDecoder } from "node:util";
import { isObject } from "./wire";

export const maxObservationBytes = 16 * 1024;
export const maxObservationAgeUs = 120_000;

type Point = { readonly x: number; readonly y: number; readonly score: number } | null;

interface Side {
  readonly held: boolean;
  readonly lastDetectedUs: number | null;
  readonly arm: readonly [Point, Point, Point];
  readonly hand: readonly Point[];
}

export interface HandObservation {
  readonly version: 1;
  readonly generation: number;
  readonly seq: number;
  readonly captureUs: number;
  readonly ageUs: number;
  readonly width: number;
  readonly height: number;
  readonly left: Side;
  readonly right: Side;
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function isCounter(value: unknown, min = 1): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

function bounded(value: unknown): value is number {
  return typeof value === "number" && Math.abs(value) <= 1_000_000;
}

function point(value: unknown): value is Point {
  return value === null || (isObject(value) && Object.keys(value).length === 3 &&
    bounded(value.x) && bounded(value.y) && bounded(value.score) && value.score > 0);
}

function side(value: unknown, captureUs: number): value is Side {
  if (!isObject(value) || Object.keys(value).length !== 4 || typeof value.held !== "boolean" ||
      !Array.isArray(value.arm) || value.arm.length !== 3 || !value.arm.every(point) ||
      !Array.isArray(value.hand) || value.hand.length !== 21 || !value.hand.every(point)) return false;
  if (!value.hand.some(p => p !== null)) return !value.held && value.lastDetectedUs === null;
  return value.held
    ? isCounter(value.lastDetectedUs, 0) && value.lastDetectedUs < captureUs
    : value.lastDetectedUs === captureUs;
}

function observation(value: unknown): value is HandObservation {
  return isObject(value) && Object.keys(value).length === 9 && value.version === 1 &&
    isCounter(value.generation) && isCounter(value.seq) &&
    isCounter(value.captureUs, 0) && isCounter(value.ageUs, 0) &&
    isCounter(value.width) && value.width <= 16384 && isCounter(value.height) && value.height <= 16384 &&
    side(value.left, value.captureUs) && side(value.right, value.captureUs);
}

/** One UTF-8 record without its LF. Never expose JSON diagnostics containing observations. */
export function parseHandObservation(bytes: Uint8Array): HandObservation | null {
  if (bytes.byteLength > maxObservationBytes) return null;
  try {
    const text = utf8.decode(bytes);
    const value: unknown = JSON.parse(text);
    if (!observation(value)) return null;
    // v1 has only fixed keys and no string values. A duplicate key discarded by
    // JSON.parse adds a colon compared with the validated, re-serialized object.
    const encoded = JSON.stringify(value);
    if (text.split(":").length !== encoded.split(":").length) return null;
    return value;
  } catch {
    return null;
  }
}
