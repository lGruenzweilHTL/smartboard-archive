// German date and time formatting in Europe/Vienna.
export const TZ = "Europe/Vienna";

const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});

export interface Parts {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  /** 0 = Monday ... 6 = Sunday. */
  wd: number;
}

const cache = new Map<number, Parts>();

export function parts(ms: number): Parts {
  const hit = cache.get(ms);
  if (hit) return hit;
  const p: Record<string, number> = {};
  for (const x of formatter.formatToParts(ms)) if (x.type !== "literal") p[x.type] = Number(x.value);
  const wd = (new Date(Date.UTC(p.year!, p.month! - 1, p.day!)).getUTCDay() + 6) % 7;
  const r = { y: p.year!, m: p.month!, d: p.day!, h: p.hour!, mi: p.minute!, s: p.second!, wd };
  if (cache.size > 5000) cache.clear();
  cache.set(ms, r);
  return r;
}

export const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
export const WEEKDAYS_LONG = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
export const MONTHS_SHORT = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."];
export const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const pad = (n: number) => String(n).padStart(2, "0");

export const clock = (ms: number) => {
  const p = parts(ms);
  return `${pad(p.h)}:${pad(p.mi)}`;
};
export const clockSeconds = (ms: number) => {
  const p = parts(ms);
  return `${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`;
};
export const dayKey = (ms: number) => {
  const p = parts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
};
/** `Do, 4. Dez.` */
export const dayLabel = (ms: number) => {
  const p = parts(ms);
  return `${WEEKDAYS[p.wd]}, ${p.d}. ${MONTHS_SHORT[p.m - 1]}`;
};
/** `Do, 4. Dez., 10:20` */
export const dateTimeLabel = (ms: number) => `${dayLabel(ms)}, ${clock(ms)}`;
/** `Donnerstag, 4. Dezember 2026` */
export const longDate = (ms: number) => {
  const p = parts(ms);
  return `${WEEKDAYS_LONG[p.wd]}, ${p.d}. ${MONTHS[p.m - 1]} ${p.y}`;
};

/** `1 Std. 21 Min.`, `45 Min.`, `< 1 Min.` */
export function duration(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 1) return "< 1 Min.";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} Min.`;
  return m === 0 ? `${h} Std.` : `${h} Std. ${m} Min.`;
}

export function isoWeek(y: number, m: number, d: number): { year: number; week: number; monday: Date } {
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = (date.getUTCDay() + 6) % 7;
  const monday = new Date(date.getTime() - dayNum * 86400000);
  const thursday = new Date(monday.getTime() + 3 * 86400000);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / 86400000 / 7) + 1;
  return { year, week, monday };
}

/** `1.–5. Dez.` (Monday to Friday of the week). */
export function weekRange(monday: Date): string {
  const fri = new Date(monday.getTime() + 4 * 86400000);
  const a = { d: monday.getUTCDate(), m: monday.getUTCMonth() };
  const b = { d: fri.getUTCDate(), m: fri.getUTCMonth() };
  if (a.m === b.m) return `${a.d}.–${b.d}. ${MONTHS_SHORT[b.m]}`;
  return `${a.d}. ${MONTHS_SHORT[a.m]}–${b.d}. ${MONTHS_SHORT[b.m]}`;
}
