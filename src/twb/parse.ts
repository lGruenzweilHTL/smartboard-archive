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
  /** Index into `TwbDocument.pages`, from the stroke's `i`. */
  page: number;
  /** World coordinates: `matrix` applied to `local`. */
  points: Point[];
  /** Raw points, interleaved x,y in 0.1 local pixels (negative wrap applied). */
  local: Int32Array;
  /** Current transform, `history[v]`. */
  matrix: Matrix;
  /** Every transform the stroke had, oldest first. */
  history: Matrix[];
  /** Position in the file's stroke list `r`. */
  index: number;
}

export interface TwbShape {
  /** Shape type name, e.g. `ShapeCylinder`. */
  type: string;
  /** The file's `d` array as is (local coordinates). */
  params: number[];
  color: Rgba;
  /** Line width in board pixels. */
  width: number;
  page: number;
  createdAt: Date;
  /** Current transform. */
  matrix: Matrix;
  history: Matrix[];
  /** Position in the file's shape list `s`. */
  index: number;
  /** Polylines in world coordinates that approximate the shape. */
  outline: Point[][];
}

export interface TwbPage {
  background: Rgba;
  /** Viewport matrix of this page when the file was saved. */
  viewport: Matrix;
  /** PNG of this page's last viewport; empty if the file has none for it. */
  thumbnail: Uint8Array;
  /** PNG bytes of the page's background image, or null when it has none. */
  backgroundImage: Uint8Array | null;
}

export interface TwbDocument {
  /** Page 1's background. */
  background: Rgba;
  /** Page 1's viewport matrix when the file was saved. */
  viewport: Matrix;
  /** PNG of page 1's last viewport. */
  thumbnail: Uint8Array;
  /** All pages in order, page 1 first. Each page has its own coordinate space. */
  pages: TwbPage[];
  /** Strokes of all pages in drawing order. */
  strokes: TwbStroke[];
  /** Shapes of all pages, in file order. */
  shapes: TwbShape[];
  /** Content the parser found but cannot render yet. Empty means the render is complete. */
  warnings: string[];
}

const HEADER_SIZE = 12;
const POINT_SIZE = 4;
/**
 * Point coordinates are uint16 tenths of a pixel; x reaches 38400 on a 3840 px panel, so they are not int16.
 * A point just past the left or top edge wraps around (65535 is -0.1 px): treat the top quarter as negative.
 */
const NEGATIVE_FROM = 0xc000;
/** Tag in the top 4 bits of a stroke's `level`; the low 60 bits are a Unix time in ms. */
const LEVEL_TIME_MASK = (1n << 60n) - 1n;
/** Index sections never seen filled. Probably pictures and text. */
const UNSUPPORTED_SECTIONS = ["i", "p"] as const;
/** In the page object list, `i = 4 * index + kind`. */
const KIND_STROKE = 2;
const KIND_SHAPE = 3;
/** Segments per full ellipse in a shape outline. */
const ELLIPSE_SEGMENTS = 48;
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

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

  // One thumbnail per page, stored back to back before the point blob.
  const thumbnailRefs = asArray(index.t, "t");
  if (thumbnailRefs.length === 0) throw new TwbFormatError("t is empty");
  let pointsStart = HEADER_SIZE;
  const thumbnails = thumbnailRefs.map((raw, n) => {
    const ref = asObject(raw, `t[${n}]`);
    const start = asNumber(ref.n, `t[${n}].n`);
    const length = asNumber(ref.e, `t[${n}].e`);
    checkRange(start, length, HEADER_SIZE, jsonOffset, `t[${n}] thumbnail`);
    pointsStart = Math.max(pointsStart, start + length);
    return bytes.slice(start, start + length);
  });

  // `j` (page settings) and `m` (viewports) hold one entry per page.
  const pageSettings = asArray(index.j, "j");
  const viewports = asArray(index.m, "m");
  if (pageSettings.length === 0) throw new TwbFormatError("j is empty");
  if (viewports.length !== pageSettings.length) {
    warnings.push(`${pageSettings.length} pages in 'j' but ${viewports.length} viewport(s) in 'm'`);
  }
  const current = new Map<number, number>(); // object `i` -> index of its current transform
  const pages: TwbPage[] = pageSettings.map((raw, n) => {
    const settings = asObject(raw, `j[${n}]`);
    readObjectList(settings.v, `j[${n}].v`, current);
    return {
      background: argbToRgba(asNumber(settings.b, `j[${n}].b`)),
      viewport: n < viewports.length ? asMatrix(viewports[n], `m[${n}]`) : IDENTITY,
      thumbnail: thumbnails[n] ?? new Uint8Array(0),
      backgroundImage: readBackgroundImage(bytes, settings.w, `j[${n}].w`, jsonOffset, warnings),
    };
  });

  const strokes = asArray(index.r, "r").map((raw, n) =>
    readStroke(view, asObject(raw, `r[${n}]`), n, pointsStart, jsonOffset, pages.length, current, warnings),
  );
  const shapes =
    index.s === undefined
      ? []
      : asArray(index.s, "s").map((raw, n) =>
          readShape(asObject(raw, `s[${n}]`), n, pages.length, current, warnings),
        );

  for (const key of UNSUPPORTED_SECTIONS) {
    const section = index[key];
    if (section === undefined) continue;
    const items = asArray(section, key);
    if (items.length > 0) {
      warnings.push(`${items.length} unsupported item(s) in section '${key}'`);
    }
  }

  const first = pages[0]!;
  return {
    background: first.background,
    viewport: first.viewport,
    thumbnail: first.thumbnail,
    pages,
    strokes,
    shapes,
    warnings,
  };
}

/** Collects `i -> v` from a page's object list (`v[*].a[*]`). */
function readObjectList(value: unknown, where: string, into: Map<number, number>): void {
  if (value === undefined) return;
  asArray(value, where).forEach((rawLayer, l) => {
    const layer = asObject(rawLayer, `${where}[${l}]`);
    if (layer.a === undefined) return;
    asArray(layer.a, `${where}[${l}].a`).forEach((rawEntry, e) => {
      const entry = asObject(rawEntry, `${where}[${l}].a[${e}]`);
      into.set(
        asNumber(entry.i, `${where}[${l}].a[${e}].i`),
        asNumber(entry.v, `${where}[${l}].a[${e}].v`),
      );
    });
  });
}

function readBackgroundImage(
  bytes: Uint8Array,
  raw: unknown,
  where: string,
  end: number,
  warnings: string[],
): Uint8Array | null {
  if (raw === undefined) return null;
  const w = asObject(raw, where);
  const start = asNumber(w.bitIndex, `${where}.bitIndex`);
  const length = asNumber(w.bitSize, `${where}.bitSize`);
  if (!Number.isInteger(start) || !Number.isInteger(length) || start < HEADER_SIZE || length <= 0 || start + length > end) {
    warnings.push(`${where} background image [${start}, ${start + length}) is outside the file`);
    return null;
  }
  return bytes.slice(start, start + length);
}

/** Picks the current transform from a history; falls back to the last entry with a warning. */
function currentTransform(
  history: Matrix[],
  v: number | undefined,
  where: string,
  warnings: string[],
): Matrix {
  if (v !== undefined && Number.isInteger(v) && v >= 0 && v < history.length) return history[v]!;
  warnings.push(
    v === undefined
      ? `${where} is not in its page's object list; using its last transform`
      : `${where} current transform ${v} is out of range (${history.length} entries); using the last one`,
  );
  return history[history.length - 1]!;
}

function readHistory(raw: unknown, where: string): { history: Matrix[]; deleted: boolean[] } {
  const entries = asArray(raw, where);
  if (entries.length === 0) throw new TwbFormatError(`${where} is empty`);
  const history = entries.map((e, k) => asMatrix(asObject(e, `${where}[${k}]`).m, `${where}[${k}].m`));
  const deleted = entries.map((e) => (e as Record<string, unknown>).d === true);
  return { history, deleted };
}

function checkPage(value: unknown, where: string, pageCount: number): number {
  const page = asNumber(value, where);
  if (!Number.isInteger(page) || page < 0 || page >= pageCount) {
    throw new TwbFormatError(`${where} is ${page}, but the file has ${pageCount} page(s)`);
  }
  return page;
}

function readTime(level: unknown, where: string): Date {
  if (typeof level !== "string" || !/^\d+$/.test(level)) {
    throw new TwbFormatError(`${where} is not an integer`);
  }
  return new Date(Number(BigInt(level) & LEVEL_TIME_MASK));
}

function apply(m: Matrix, x: number, y: number): Point {
  return [m[0]! * x + m[1]! * y + m[2]!, m[3]! * x + m[4]! * y + m[5]!];
}

function readShape(
  raw: Record<string, unknown>,
  n: number,
  pageCount: number,
  current: Map<number, number>,
  warnings: string[],
): TwbShape {
  const where = `s[${n}]`;
  if (typeof raw.t !== "string") throw new TwbFormatError(`${where}.t is not a string`);
  const type = raw.t;
  const params = asArray(raw.d, `${where}.d`).map((v, k) => asNumber(v, `${where}.d[${k}]`));
  const { history } = readHistory(raw.s, `${where}.s`);
  const matrix = currentTransform(history, current.get(4 * n + KIND_SHAPE), where, warnings);

  let local: Point[][];
  if (type === "ShapeCylinder") {
    if (params.length < 5) throw new TwbFormatError(`${where}.d has ${params.length} values, expected 5`);
    local = cylinderOutline(params[1]!, params[2]!, params[3]!, params[4]!);
  } else {
    warnings.push(`unknown shape type '${type}'`);
    if (params.length >= 5) {
      const [x1, y1, x0, y0] = [params[1]!, params[2]!, params[3]!, params[4]!];
      local = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
    } else {
      local = [];
    }
  }

  return {
    type,
    params,
    color: argbToRgba(asNumber(raw.c, `${where}.c`)),
    width: asNumber(raw.k, `${where}.k`),
    page: checkPage(raw.i, `${where}.i`, pageCount),
    createdAt: readTime(raw.level, `${where}.level`),
    matrix,
    history,
    index: n,
    outline: local.map((line) => line.map(([x, y]) => apply(matrix, x, y))),
  };
}

/**
 * Cylinder: x0/x1 are the sides, y0/y1 the centre lines of the top and bottom ellipses,
 * whose half-height is 1/8 of the width. Top ellipse whole, bottom ellipse front half, two sides.
 */
export function cylinderOutline(x1: number, y1: number, x0: number, y0: number): Point[][] {
  const cx = (x0 + x1) / 2;
  const rx = Math.abs(x1 - x0) / 2;
  const ry = Math.abs(x1 - x0) / 8;
  const arc = (cy: number, from: number, to: number): Point[] => {
    const steps = Math.round((ELLIPSE_SEGMENTS * (to - from)) / (2 * Math.PI));
    return Array.from({ length: steps + 1 }, (_, k) => {
      const a = from + ((to - from) * k) / steps;
      return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as Point;
    });
  };
  return [
    arc(y0, 0, 2 * Math.PI),
    arc(y1, 0, Math.PI),
    [[cx - rx, y0], [cx - rx, y1]],
    [[cx + rx, y0], [cx + rx, y1]],
  ];
}

function readStroke(
  view: DataView,
  raw: Record<string, unknown>,
  n: number,
  pointsStart: number,
  pointsEnd: number,
  pageCount: number,
  current: Map<number, number>,
  warnings: string[],
): TwbStroke {
  const where = `r[${n}]`;
  const offset = asNumber(raw.p, `${where}.p`);
  const length = asNumber(raw.l, `${where}.l`);
  checkRange(offset, length, pointsStart, pointsEnd, `${where} points`);
  if (length % POINT_SIZE !== 0) {
    throw new TwbFormatError(`${where}.l is ${length}, not a multiple of ${POINT_SIZE}`);
  }

  const { history, deleted } = readHistory(raw.s, `${where}.s`);
  const v = current.get(4 * n + KIND_STROKE);
  const m = currentTransform(history, v, where, warnings);
  const chosen = v !== undefined && Number.isInteger(v) && v >= 0 && v < history.length ? v : history.length - 1;

  const local = new Int32Array(length / 2);
  const points: Point[] = [];
  for (let p = offset, k = 0; p < offset + length; p += POINT_SIZE, k += 2) {
    const rx = rawCoordinate(view.getUint16(p));
    const ry = rawCoordinate(view.getUint16(p + 2));
    local[k] = rx;
    local[k + 1] = ry;
    points.push(apply(m, rx / 10, ry / 10));
  }

  const page = checkPage(raw.i, `${where}.i`, pageCount);
  const createdAt = readTime(raw.level, `${where}.level`);

  return {
    color: argbToRgba(asNumber(raw.c, `${where}.c`)),
    width: asNumber(raw.k, `${where}.k`),
    createdAt,
    deleted: deleted[chosen] === true,
    page,
    points,
    local,
    matrix: m,
    history,
    index: n,
  };
}

function rawCoordinate(raw: number): number {
  return raw >= NEGATIVE_FROM ? raw - 0x10000 : raw;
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
