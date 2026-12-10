import type { Affine, Bbox, ObjectLife } from "./data.ts";
import type { PObj } from "./prepare.ts";

export interface LifeSave {
  at: number;
  /** Objects visible in this save, pages already mapped to board pages. */
  objects: PObj[];
}

export interface LifeObject {
  key: string;
  kind: "stroke" | "shape";
  createdAt: number;
  /** Board page. */
  page: number;
  /** Where the points / parameters come from: save index (in the list given to computeLife) and index in it. */
  src: { save: number; index: number };
  /** Index in the result table of the stroke this is a piece of; null otherwise. */
  pieceOf: number | null;
  life: ObjectLife;
  type?: string;
  d?: number[];
  count: number;
}

export interface LifeResult {
  objects: LifeObject[];
  /** Per save: newest creation time among its visible objects, null if none. */
  lastCreated: Array<number | null>;
  warnings: string[];
}

function sameMatrix(a: Affine, b: Affine): boolean {
  for (let i = 0; i < 6; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True if `piece` (interleaved x,y) is a contiguous run of whole points of `orig`. */
export function isContiguousRun(orig: Int32Array, piece: Int32Array): boolean {
  const no = orig.length >> 1;
  const np = piece.length >> 1;
  if (np === 0 || np > no) return false;
  for (let s = 0; s + np <= no; s++) {
    let ok = true;
    for (let i = 0; i < np * 2; i++) {
      if (orig[s * 2 + i] !== piece[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * True if `piece` is a stroke cut out of `orig` by the eraser: same creation time, colour, width and page, and its
 * points a contiguous run of the original's.
 */
export function isPieceOf(orig: PObj, piece: PObj): boolean {
  if (orig.kind !== "stroke" || piece.kind !== "stroke" || !orig.local || !piece.local) return false;
  if (orig.createdAt !== piece.createdAt || orig.color !== piece.color || orig.width !== piece.width || orig.page !== piece.page) return false;
  return isContiguousRun(orig.local, piece.local);
}

/** The object table of one board from its saves in order. */
export function computeLife(saves: LifeSave[]): LifeResult {
  const table: LifeObject[] = [];
  const byKey = new Map<string, number>();
  const lastCreated: Array<number | null> = [];
  const warnings: string[] = [];
  let prev = new Set<string>();

  saves.forEach((save, k) => {
    const cur = new Map<string, PObj>();
    let newest: number | null = null;
    for (const o of save.objects) {
      cur.set(o.key, o);
      if (newest === null || o.createdAt > newest) newest = o.createdAt;
    }
    lastCreated.push(newest);

    // Gone since the previous save.
    const vanishedNow: number[] = [];
    for (const key of prev) {
      if (cur.has(key)) continue;
      const idx = byKey.get(key)!;
      table[idx]!.life.vanish = save.at;
      table[idx]!.life.approx = true;
      vanishedNow.push(idx);
    }
    const originals = new Map<number, number[]>();
    for (const idx of vanishedNow) {
      const t = table[idx]!;
      if (t.kind !== "stroke") continue;
      const list = originals.get(t.createdAt) ?? [];
      list.push(idx);
      originals.set(t.createdAt, list);
    }

    for (const o of save.objects) {
      const known = byKey.get(o.key);
      if (known !== undefined) {
        const t = table[known]!;
        if (!prev.has(o.key)) {
          // Back after having been gone (undo). Show it as never gone.
          t.life.vanish = null;
          warnings.push(`object ${o.key} reappeared in a later save`);
        }
        const lastM = t.life.moves.length ? t.life.moves[t.life.moves.length - 1]!.m : t.life.m;
        if (!sameMatrix(lastM, o.m)) {
          t.life.moves.push({ at: save.at, m: o.m });
        }
        t.life.bbox = o.bbox;
        continue;
      }
      let pieceOf: number | null = null;
      if (k > 0 && o.kind === "stroke" && o.local) {
        for (const idx of originals.get(o.createdAt) ?? []) {
          const orig = table[idx]!;
          const origObj = saves[orig.src.save]!.objects.find((x) => x.key === orig.key);
          if (origObj && isPieceOf({ ...origObj, page: orig.page }, o)) {
            pieceOf = idx;
            break;
          }
        }
      }
      const life: ObjectLife = {
        page: o.page,
        color: o.color,
        width: o.width,
        appear: pieceOf !== null ? save.at : o.createdAt,
        vanish: null,
        approx: pieceOf !== null,
        m: o.m,
        moves: [],
        bbox: o.bbox,
      };
      const entry: LifeObject = {
        key: o.key,
        kind: o.kind,
        createdAt: o.createdAt,
        page: o.page,
        src: { save: k, index: o.index },
        pieceOf,
        life,
        count: o.local ? o.local.length >> 1 : 0,
      };
      if (o.type !== undefined) entry.type = o.type;
      if (o.d !== undefined) entry.d = o.d;
      byKey.set(o.key, table.length);
      table.push(entry);
    }
    prev = new Set(cur.keys());
  });

  return { objects: table, lastCreated, warnings };
}

export function unionBbox(a: Bbox | null, b: Bbox): Bbox {
  if (!a) return [...b];
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}
