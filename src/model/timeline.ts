import type { Affine, ObjectLife } from "./data.ts";

export interface Segment {
  from: number;
  to: number;
  x0: number;
  x1: number;
  collapsed: boolean;
}
export interface Timeline {
  start: number;
  end: number;
  width: number;
  segments: Segment[];
}

/**
 * activity: sorted times (appear times, save times). Gaps between consecutive activity times longer than gapMs
 * are collapsed to collapsedWidth; other time maps 1 ms -> 1/1000 unit (1 unit per second).
 * `start` and `end` count as activity, so idle time at either end collapses too.
 */
export function buildTimeline(
  start: number,
  end: number,
  activity: number[],
  gapMs: number,
  collapsedWidth: number,
): Timeline {
  if (!(end > start)) return { start, end, width: 0, segments: [] };
  const pts = [start, ...activity.filter((t) => t > start && t < end), end];
  pts.sort((a, b) => a - b);
  const segments: Segment[] = [];
  let x = 0;
  for (let i = 1; i < pts.length; i++) {
    const from = pts[i - 1]!;
    const to = pts[i]!;
    if (to === from) continue;
    const collapsed = to - from > gapMs;
    const last = segments[segments.length - 1];
    if (!collapsed && last && !last.collapsed) {
      last.to = to;
      last.x1 = last.x0 + (to - last.from) / 1000;
      x = last.x1;
      continue;
    }
    const w = collapsed ? collapsedWidth : (to - from) / 1000;
    segments.push({ from, to, x0: x, x1: x + w, collapsed });
    x += w;
  }
  return { start, end, width: x, segments };
}

export function timeToX(t: Timeline, time: number): number {
  const segs = t.segments;
  if (segs.length === 0 || time <= t.start) return 0;
  if (time >= t.end) return t.width;
  for (const s of segs) {
    if (time <= s.to) return s.x0 + ((time - s.from) / (s.to - s.from)) * (s.x1 - s.x0);
  }
  return t.width;
}

export function xToTime(t: Timeline, x: number): number {
  const segs = t.segments;
  if (segs.length === 0 || x <= 0) return t.start;
  if (x >= t.width) return t.end;
  for (const s of segs) {
    if (x <= s.x1) {
      const w = s.x1 - s.x0;
      return w === 0 ? s.from : s.from + ((x - s.x0) / w) * (s.to - s.from);
    }
  }
  return t.end;
}

/** appear <= time && (vanish === null || vanish > time) */
export function visibleAt<T extends ObjectLife>(objects: T[], time: number): T[] {
  return objects.filter((o) => o.appear <= time && (o.vanish === null || o.vanish > time));
}

/** Newest of `m` / `moves[].m` with `at <= time`. */
export function matrixAt(o: ObjectLife, time: number): Affine {
  let m = o.m;
  let at = -Infinity;
  for (const mv of o.moves) {
    if (mv.at <= time && mv.at >= at) {
      m = mv.m;
      at = mv.at;
    }
  }
  return m;
}

/** First chapter strictly after `time`. */
export function nextChapter(chapters: number[], time: number): number | null {
  for (const c of chapters) if (c > time) return c;
  return null;
}

/** Last chapter before `time - 1000`, so repeated presses step back. */
export function prevChapter(chapters: number[], time: number): number | null {
  let r: number | null = null;
  for (const c of chapters) if (c < time - 1000) r = c;
  return r;
}
