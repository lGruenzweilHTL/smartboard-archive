/**
 * Parser for `.twb` whiteboard files written by the TPV "iwbWhiteBoard" app.
 * Format notes: docs/twb-format.md.
 *
 * Uses only Web platform APIs (DataView, TextDecoder), so it runs in Node and in Cloudflare Workers.
 */

export class TwbFormatError extends Error {
  override name = "TwbFormatError";
}

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** World coordinates in board pixels. */
export type Point = readonly [x: number, y: number];

/** 3x3 matrix in Android `Matrix` order: scaleX, skewX, transX, skewY, scaleY, transY, persp0, persp1, persp2. */
export type Matrix = readonly number[];

export interface TwbStroke {
  color: Rgba;
  /** Pen width in board pixels. */
  width: number;
  createdAt: Date;
  /** Probably set by the eraser; not yet seen in a real file. */
  deleted: boolean;
  points: Point[];
}

export interface TwbDocument {
  background: Rgba;
  /** Viewport matrix when the file was saved. */
  viewport: Matrix;
  /** PNG of the last viewport. */
  thumbnail: Uint8Array;
  /** Strokes in drawing order. */
  strokes: TwbStroke[];
  /** Content the parser found but cannot render yet. Empty means the render is complete. */
  warnings: string[];
}

const HEADER_SIZE = 12;
const POINT_SIZE = 4;
/** Tag in the top 4 bits of a stroke's `level`; the low 60 bits are a Unix time in ms. */
const LEVEL_TIME_MASK = (1n << 60n) - 1n;
/** Index sections that are always empty in known samples. Probably images, shapes and text. */
const UNSUPPORTED_SECTIONS = ["i", "p", "s"] as const;

export function parseTwb(bytes: Uint8Array): TwbDocument {
  if (bytes.length < HEADER_SIZE) {
    throw new TwbFormatError(`file is ${bytes.length} bytes, too short for a .twb header`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredSize = view.getUint32(0);
  const jsonOffset = view.getUint32(4);
  if (declaredSize !== bytes.length) {
    throw new TwbFormatError(
      `header says ${declaredSize} bytes but file has ${bytes.length}: truncated or not a .twb file`,
    );
  }
  if (jsonOffset < HEADER_SIZE || jsonOffset >= bytes.length) {
    throw new TwbFormatError(`JSON index offset ${jsonOffset} is outside the file`);
  }

  const index = readIndex(bytes.subarray(jsonOffset));
  const warnings: string[] = [];

  const thumbnailRef = asObject(asArray(index.t, "t")[0], "t[0]");
  const thumbStart = asNumber(thumbnailRef.n, "t[0].n");
  const thumbLength = asNumber(thumbnailRef.e, "t[0].e");
  checkRange(thumbStart, thumbLength, HEADER_SIZE, jsonOffset, "thumbnail");
  const thumbnail = bytes.slice(thumbStart, thumbStart + thumbLength);

  // `j` (page settings) and `m` (viewports) are lists; samples so far hold one page.
  const pages = asArray(index.j, "j");
  const viewports = asArray(index.m, "m");
  if (pages.length > 1) warnings.push(`${pages.length} pages in 'j'; only page 1 is rendered`);
  if (viewports.length > 1) warnings.push(`${viewports.length} viewports in 'm'; only page 1 is rendered`);
  const page = asObject(pages[0], "j[0]");
  const background = argbToRgba(asNumber(page.b, "j[0].b"));
  const viewport = asMatrix(viewports[0], "m[0]");

  const pointsStart = thumbStart + thumbLength;
  const strokes = asArray(index.r, "r").map((raw, n) =>
    readStroke(view, asObject(raw, `r[${n}]`), n, pointsStart, jsonOffset, warnings),
  );

  for (const key of UNSUPPORTED_SECTIONS) {
    const section = index[key];
    if (section === undefined) continue;
    const items = asArray(section, key);
    if (items.length > 0) {
      warnings.push(`${items.length} unsupported item(s) in section '${key}'`);
    }
  }

  return { background, viewport, thumbnail, strokes, warnings };
}

function readStroke(
  view: DataView,
  raw: Record<string, unknown>,
  n: number,
  pointsStart: number,
  pointsEnd: number,
  warnings: string[],
): TwbStroke {
  const where = `r[${n}]`;
  const offset = asNumber(raw.p, `${where}.p`);
  const length = asNumber(raw.l, `${where}.l`);
  checkRange(offset, length, pointsStart, pointsEnd, `${where} points`);
  if (length % POINT_SIZE !== 0) {
    throw new TwbFormatError(`${where}.l is ${length}, not a multiple of ${POINT_SIZE}`);
  }

  const transforms = asArray(raw.s, `${where}.s`);
  if (transforms.length === 0) {
    throw new TwbFormatError(`${where}.s is empty`);
  }
  if (transforms.length > 1) {
    warnings.push(`${where} has ${transforms.length} transform entries; using the last one`);
  }
  const transform = asObject(transforms[transforms.length - 1], `${where}.s`);
  const m = asMatrix(transform.m, `${where}.s.m`);

  const points: Point[] = [];
  for (let p = offset; p < offset + length; p += POINT_SIZE) {
    const x = view.getUint16(p) / 10;
    const y = view.getUint16(p + 2) / 10;
    points.push([m[0]! * x + m[1]! * y + m[2]!, m[3]! * x + m[4]! * y + m[5]!]);
  }

  const level = raw.level;
  if (typeof level !== "string" || !/^\d+$/.test(level)) {
    throw new TwbFormatError(`${where}.level is not an integer`);
  }

  return {
    color: argbToRgba(asNumber(raw.c, `${where}.c`)),
    width: asNumber(raw.k, `${where}.k`),
    createdAt: new Date(Number(BigInt(level) & LEVEL_TIME_MASK)),
    deleted: transform.d === true,
    points,
  };
}

function readIndex(jsonBytes: Uint8Array): Record<string, unknown> {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(jsonBytes);
  } catch {
    throw new TwbFormatError("JSON index is not valid UTF-8");
  }
  // `level` values exceed 2^53 and would lose precision as numbers, so read them as strings.
  const quoted = text.replace(/"level":(\d+)/g, '"level":"$1"');
  let parsed: unknown;
  try {
    parsed = JSON.parse(quoted);
  } catch (error) {
    throw new TwbFormatError(`JSON index does not parse: ${(error as Error).message}`);
  }
  return asObject(parsed, "index");
}

function argbToRgba(argb: number): Rgba {
  const v = argb >>> 0;
  return { r: (v >>> 16) & 0xff, g: (v >>> 8) & 0xff, b: v & 0xff, a: v >>> 24 };
}

function checkRange(start: number, length: number, min: number, max: number, what: string): void {
  if (start < min || length < 0 || start + length > max) {
    throw new TwbFormatError(`${what} [${start}, ${start + length}) is outside [${min}, ${max})`);
  }
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TwbFormatError(`${where} is not an object`);
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new TwbFormatError(`${where} is not an array`);
  return value;
}

function asNumber(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TwbFormatError(`${where} is not a number`);
  }
  return value;
}

function asMatrix(value: unknown, where: string): Matrix {
  const items = asArray(value, where);
  if (items.length !== 9) throw new TwbFormatError(`${where} has ${items.length} values, expected 9`);
  return items.map((v, i) => asNumber(v, `${where}[${i}]`));
}
