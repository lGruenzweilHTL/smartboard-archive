import type { LessonEntry } from "$model/data.ts";
import { MONTHS, MONTHS_SHORT, WEEKDAYS, WEEKDAYS_LONG, clock, dayKey, isoWeek, parts, weekRange, type Parts } from "./format.ts";

export interface FeedItem {
  entry: LessonEntry;
  p: Parts;
  day: string;
  weekKey: string;
  week: number;
  weekLabel: string;
  /** Lowercase text for substring matches. */
  hay: string;
}

export interface WeekGroup {
  key: string;
  label: string;
  items: FeedItem[];
}

export function prepare(entries: LessonEntry[]): FeedItem[] {
  return [...entries]
    .sort((a, b) => b.start - a.start)
    .map((entry) => {
      const p = parts(entry.start);
      const w = isoWeek(p.y, p.m, p.d);
      const hay = [
        entry.title ?? "",
        WEEKDAYS[p.wd],
        WEEKDAYS_LONG[p.wd],
        MONTHS[p.m - 1],
        MONTHS_SHORT[p.m - 1],
        p.m === 1 ? "jänner" : "",
        clock(entry.start),
        dayKey(entry.start),
      ]
        .join(" ")
        .toLowerCase();
      return {
        entry,
        p,
        day: dayKey(entry.start),
        weekKey: `${w.year}-${w.week}`,
        week: w.week,
        weekLabel: `KW ${w.week} · ${weekRange(w.monday)}`,
        hay,
      };
    });
}

/** Terms: `KW 49`, `4.12.`, `4.12.2026`, or plain words matched as substrings of title, weekday, month, time. */
export function matches(item: FeedItem, query: string): boolean {
  let q = query.trim().toLowerCase();
  if (!q) return true;
  for (const m of q.matchAll(/\bkw\s*(\d{1,2})\b/g)) {
    if (item.week !== Number(m[1])) return false;
  }
  q = q.replace(/\bkw\s*\d{1,2}\b/g, " ");
  for (const term of q.split(/\s+/).filter(Boolean)) {
    const date = /^(\d{1,2})\.(\d{1,2})\.?(?:(\d{4}))?$/.exec(term);
    if (date) {
      if (item.p.d !== Number(date[1]) || item.p.m !== Number(date[2]) || (date[3] && item.p.y !== Number(date[3]))) return false;
    } else if (/^\d{1,2}\.$/.test(term)) {
      if (item.p.d !== Number(term.slice(0, -1))) return false;
    } else if (!item.hay.includes(term)) return false;
  }
  return true;
}

export function filterItems(items: FeedItem[], query: string, day: string | null): FeedItem[] {
  return items.filter((i) => (!day || i.day === day) && matches(i, query));
}

export function groupByWeek(items: FeedItem[]): WeekGroup[] {
  const groups: WeekGroup[] = [];
  for (const item of items) {
    let g = groups[groups.length - 1];
    if (!g || g.key !== item.weekKey) {
      g = { key: item.weekKey, label: item.weekLabel, items: [] };
      groups.push(g);
    }
    g.items.push(item);
  }
  return groups;
}
