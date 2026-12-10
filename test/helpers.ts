import { readFileSync } from "node:fs";

export const SAMPLE_PATH = new URL(
  "../iwbWhiteBoard/twb/TpvBoard_2026_12_04_10_44_07.twb",
  import.meta.url,
);

/** Two pages: four strokes on page 1, one on page 2. */
export const MULTIPAGE_PATH = new URL("../iwbWhiteBoard/twb/multipage.twb", import.meta.url);

export function readSample(path: URL = SAMPLE_PATH): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface SyntheticStroke {
  points: Array<[number, number]>; // raw uint16 values (tenths of a pixel)
  color?: number; // signed ARGB int32, as the board writes it
  width?: number;
  createdAtMs?: number;
  matrix?: number[];
  deleted?: boolean;
  /** Page index, written as the stroke's `i`. */
  page?: number;
  /** Overrides `matrix`/`deleted` with the raw `s` list, to test several transform entries. */
  transforms?: Array<{ d: boolean; m: number[] }>;
  /** Current transform index written to the page's object list; defaults to the last entry. Use -1 to leave the stroke out of the list. */
  current?: number;
  /** Overrides the byte length written to the index, to test corrupt references. */
  declaredLength?: number;
}

/**
 * Builds a minimal .twb file in the layout the board writes:
 * 12-byte header, PNG thumbnail, packed points, JSON index.
 * `extra` is merged into the JSON index, to simulate sections we have not seen filled yet.
 */
export function buildTwb(
  strokes: SyntheticStroke[],
  extra: Record<string, unknown> = {},
): Uint8Array {
  const thumbnail = Uint8Array.from(PNG_SIGNATURE);
  const pointBytes = strokes.reduce((sum, s) => sum + s.points.length * 4, 0);
  const pointsStart = 12 + thumbnail.length;
  const jsonOffset = pointsStart + pointBytes;

  let cursor = pointsStart;
  const records = strokes.map((s) => {
    const record = {
      p: cursor,
      l: s.declaredLength ?? s.points.length * 4,
      c: s.color ?? -16777216,
      k: s.width ?? 5,
      i: s.page ?? 0,
      level: ((1n << 60n) | BigInt(s.createdAtMs ?? 0)).toString(),
      s: s.transforms ?? [{ d: s.deleted ?? false, m: s.matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1] }],
    };
    cursor += s.points.length * 4;
    return record;
  });

  const index: Record<string, unknown> = {
    m: [[1, 0, 0, 0, 1, 0, 0, 0, 1]],
    j: [{ b: -11309703, g: true, q: 2, v: [], c: 0 }],
    i: [],
    p: [],
    s: [],
    r: records,
    t: [{ n: 12, e: thumbnail.length }],
    ...extra,
  };
  // Object list per page, unless the caller supplied one: entry `i = 4 * index + 2` names the current transform.
  const pageList = index.j as Array<Record<string, unknown>>;
  pageList.forEach((settings, page) => {
    if (settings.v !== undefined && !(Array.isArray(settings.v) && settings.v.length === 0)) return;
    const a: Array<{ v: number; i: number }> = [];
    strokes.forEach((s, n) => {
      if ((s.page ?? 0) !== page || s.current === -1) return;
      const count = s.transforms?.length ?? 1;
      a.push({ v: s.current ?? count - 1, i: 4 * n + 2 });
    });
    settings.v = [{ k: false, a }];
  });

  // `level` exceeds 2^53, so it is written as a bare integer, like the board does.
  const json = JSON.stringify(index).replace(/"level":"(\d+)"/g, '"level":$1');
  const jsonBytes = new TextEncoder().encode(json);

  const out = new Uint8Array(jsonOffset + jsonBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length);
  view.setUint32(4, jsonOffset);
  view.setUint32(8, 0);
  out.set(thumbnail, 12);
  let p = pointsStart;
  for (const s of strokes) {
    for (const [x, y] of s.points) {
      view.setUint16(p, x);
      view.setUint16(p + 2, y);
      p += 4;
    }
  }
  out.set(jsonBytes, jsonOffset);
  return out;
}
