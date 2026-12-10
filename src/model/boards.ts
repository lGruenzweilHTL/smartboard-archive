import { isPieceOf } from "./life.ts";
import type { PObj, PSave } from "./prepare.ts";

/**
 * Board number per save (saves in save order). Save B continues the most recent earlier save A of which it contains
 * at least `share` of the visible objects; none: it starts a new board. An object of A counts as present in B if B
 * has the same ID or a piece of it (a stroke the eraser replaced by its pieces).
 */
export function chainBoards(saves: PObj[][], share: number): number[] {
  const keys = saves.map((s) => new Set(s.map((o) => o.key)));
  const board: number[] = [];
  let next = 0;
  for (let j = 0; j < saves.length; j++) {
    let found = -1;
    for (let i = j - 1; i >= 0 && found < 0; i--) {
      const a = saves[i]!;
      if (a.length === 0) continue;
      let shared = 0;
      for (const o of a) if (keys[j]!.has(o.key) || saves[j]!.some((p) => isPieceOf(o, p))) shared++;
      if (shared >= share * a.length - 1e-9) found = i;
    }
    board.push(found >= 0 ? board[found]! : next++);
  }
  return board;
}

export interface PageMapping {
  /** Per save of the board, the board page of each of its pages. */
  map: number[][];
  /** Per board page: the newest save (index within the board's save list) and its page index that defines it. */
  source: Array<{ save: number; page: number }>;
}

/**
 * Page identity of a board. Board pages are the newest save's pages, by index. An older save's page is matched to the
 * board page that holds most of its object IDs (this survives shifted pages); a page without any shared object keeps
 * its index if that board page is free, otherwise it becomes an extra board page (e.g. a since deleted last page).
 */
export function mapPages(saves: PSave[]): PageMapping {
  const last = saves.length - 1;
  const known = new Map<string, number>();
  const source: PageMapping["source"] = [];
  const map: number[][] = saves.map(() => []);
  for (let k = last; k >= 0; k--) {
    const s = saves[k]!;
    const n = s.save.pages.length;
    const m: number[] = new Array(n).fill(-1);
    if (k === last) {
      for (let p = 0; p < n; p++) {
        m[p] = p;
        source.push({ save: k, page: p });
      }
    } else {
      const claimed = new Set<number>();
      for (let p = 0; p < n; p++) {
        const votes = new Map<number, number>();
        for (const o of s.objects) {
          if (o.page !== p) continue;
          const bp = known.get(o.key);
          if (bp !== undefined) votes.set(bp, (votes.get(bp) ?? 0) + 1);
        }
        let best = -1;
        let bestN = 0;
        for (const [bp, c] of votes) if (c > bestN || (c === bestN && bp < best)) ((best = bp), (bestN = c));
        if (best >= 0) {
          m[p] = best;
          claimed.add(best);
        }
      }
      for (let p = 0; p < n; p++) {
        if (m[p]! >= 0) continue;
        if (p < source.length && !claimed.has(p)) {
          m[p] = p;
          claimed.add(p);
        } else {
          m[p] = source.length;
          claimed.add(source.length);
          source.push({ save: k, page: p });
        }
      }
    }
    map[k] = m;
    for (const o of s.objects) if (!known.has(o.key)) known.set(o.key, m[o.page] ?? o.page);
  }
  return { map, source };
}

/** Objects of a save with their page replaced by the board page. */
export function remapObjects(s: PSave, map: number[]): PObj[] {
  return s.objects.map((o) => ({ ...o, page: map[o.page] ?? o.page }));
}
