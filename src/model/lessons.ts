import type { LifeObject } from "./life.ts";
import { localDate } from "./ids.ts";
import type { Settings } from "./settings.ts";

export interface LessonSave {
  at: number;
  title: string | null;
  /** Newest creation time among the save's visible objects. */
  lastCreated: number | null;
}

export interface RawLesson {
  start: number;
  /** Later of the last stroke and the last save of the lesson: erasing and moving are placed at save times. */
  end: number;
  /** Creation time of the lesson's last stroke (the drawing span is start..lastStroke). */
  lastStroke: number;
  /** Indices into the object table of the strokes/shapes drawn in the lesson (pieces of seen originals excluded). */
  objects: number[];
  /** Board pages that got a new object, ascending. */
  pages: number[];
  /** Typed name of the newest save in [start, next start); null if none or default. */
  title: string | null;
  /** Indices of the saves made during the lesson. */
  saves: number[];
  /** Pauses longer than the chapter gap: the time each pause ends. */
  chapters: number[];
  /** Window [from, to) used to attribute saves and inferred events. */
  from: number;
  to: number;
}

const normName = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/**
 * Splits a board's drawing into lessons. Erasing and moving never start a lesson: only creation times count.
 * `saves` is in save order.
 */
export function splitLessons(objects: LifeObject[], saves: LessonSave[], s: Settings): RawLesson[] {
  const drawn: number[] = [];
  objects.forEach((o, i) => {
    if (o.pieceOf === null) drawn.push(i);
  });
  drawn.sort((a, b) => objects[a]!.createdAt - objects[b]!.createdAt || a - b);
  if (drawn.length === 0) return [];
  const time = (pos: number) => objects[drawn[pos]!]!.createdAt;

  const starts = new Set<number>([0]);
  const gapMs = s.lessonGapMin * 60_000;
  for (let p = 1; p < drawn.length; p++) {
    if (time(p) - time(p - 1) > gapMs) starts.add(p);
    else if (s.splitOnDate && localDate(time(p), s.tz) !== localDate(time(p - 1), s.tz)) starts.add(p);
  }

  if (s.splitOnName) {
    for (let k = 1; k < saves.length; k++) {
      const a = saves[k - 1]!;
      const b = saves[k]!;
      if (a.title === null || b.title === null || normName(a.title) === normName(b.title)) continue;
      if (a.lastCreated === null) continue;
      // Largest gap between consecutive strokes from A's last stroke up to B's save time.
      let first = -1;
      for (let p = 0; p < drawn.length; p++) {
        if (time(p) >= a.lastCreated) {
          first = p;
          break;
        }
      }
      if (first < 0) continue;
      let best = -1;
      let bestGap = 0;
      for (let p = first + 1; p < drawn.length && time(p) <= b.at; p++) {
        const g = time(p) - time(p - 1);
        if (g > bestGap) ((bestGap = g), (best = p));
      }
      if (best > 0) starts.add(best);
    }
  }

  const bounds = [...starts].sort((x, y) => x - y);
  const lessons: RawLesson[] = [];
  const chapterMs = s.chapterGapMin * 60_000;
  bounds.forEach((from, bi) => {
    const to = bi + 1 < bounds.length ? bounds[bi + 1]! : drawn.length;
    const idx = drawn.slice(from, to);
    const pages = [...new Set(idx.map((i) => objects[i]!.page))].sort((a, b) => a - b);
    const chapters: number[] = [];
    for (let p = from + 1; p < to; p++) if (time(p) - time(p - 1) > chapterMs) chapters.push(time(p));
    lessons.push({
      start: time(from),
      end: time(to - 1),
      lastStroke: time(to - 1),
      objects: idx,
      pages,
      title: null,
      saves: [],
      chapters,
      from: bi === 0 ? -Infinity : time(from),
      to: bi + 1 < bounds.length ? time(bounds[bi + 1]!) : Infinity,
    });
  });
  for (const l of lessons) {
    let newest: number | null = null;
    saves.forEach((sv, k) => {
      if (sv.at >= l.from && sv.at < l.to) {
        l.saves.push(k);
        if (sv.at >= l.start && sv.at > l.end) l.end = sv.at;
        if (newest === null || sv.at >= saves[newest]!.at) newest = k;
      }
    });
    l.title = newest === null ? null : saves[newest]!.title;
  }
  return lessons;
}
