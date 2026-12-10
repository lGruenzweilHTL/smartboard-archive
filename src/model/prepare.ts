import type { Affine, Bbox } from "./data.ts";
import { shapeId, strokeId } from "./ids.ts";
import type { InPage, InSave, Rgba } from "./input.ts";

/** One stroke or shape of one save, normalised. `key` is unique within its save. */
export interface PObj {
  key: string;
  kind: "stroke" | "shape";
  createdAt: number;
  /** Page index within its save (boards.ts maps it to the board's page). */
  page: number;
  color: string;
  width: number;
  m: Affine;
  bbox: Bbox;
  /** Index in the save's `strokes` or `shapes`. */
  index: number;
  local?: Int32Array;
  type?: string;
  d?: number[];
}

export interface PSave {
  /** Index in the class's save list (sorted). */
  saveIndex: number;
  save: InSave;
  objects: PObj[];
  warnings: string[];
}

export function hexColor(c: Rgba): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}${h(c.a)}`;
}

export function pageColor(p: InPage): string {
  return hexColor(p.color);
}

function affine(matrix: ArrayLike<number>): Affine {
  if (matrix.length < 6) throw new RangeError(`matrix needs at least 6 numbers, got ${matrix.length}`);
  return [matrix[0]!, matrix[1]!, matrix[2]!, matrix[3]!, matrix[4]!, matrix[5]!];
}

export function strokeBbox(local: Int32Array, m: Affine): Bbox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < local.length; i += 2) {
    const lx = local[i]! / 10;
    const ly = local[i + 1]! / 10;
    const x = m[0] * lx + m[1] * ly + m[2];
    const y = m[3] * lx + m[4] * ly + m[5];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x0 === Infinity ? [0, 0, 0, 0] : [x0, y0, x1, y1];
}

export function prepareSave(save: InSave, saveIndex: number): PSave {
  const warnings = [...(save.warnings ?? [])];
  const objects: PObj[] = [];
  const seen = new Map<string, number>();
  const uniq = (id: string) => {
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    if (n > 1) warnings.push(`save ${save.id}: duplicate object id ${id}`);
    return n === 1 ? id : `${id}~${n}`;
  };
  save.strokes.forEach((s, index) => {
    const m = affine(s.matrix);
    objects.push({
      key: uniq(strokeId(s.createdAt, s.local)),
      kind: "stroke",
      createdAt: s.createdAt,
      page: s.page,
      color: hexColor(s.color),
      width: s.width,
      m,
      bbox: strokeBbox(s.local, m),
      index,
      local: s.local,
    });
  });
  save.shapes.forEach((s, index) => {
    objects.push({
      key: uniq(shapeId(s.createdAt, s.type, s.params)),
      kind: "shape",
      createdAt: s.createdAt,
      page: s.page,
      color: hexColor(s.color),
      width: s.width,
      m: affine(s.matrix),
      bbox: [...s.bbox],
      index,
      type: s.type,
      d: s.params.slice(1),
    });
  });
  return { saveIndex, save, objects, warnings };
}
