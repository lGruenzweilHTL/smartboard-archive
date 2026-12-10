/** Class names, save names and local times derived from filenames. */

const DEFAULT_NAME = /^TpvBoard_(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})$/i;
const CLASS_NAME = /^[a-z0-9][a-z0-9-]*$/;
/** Ingest appends `_<hash8>` to the stem when the same name arrives with new content. */
const HASH_SUFFIX = /_[0-9a-f]{8}$/;

/** A class name is a folder name in `inbox` and `store` and part of the URL. */
export function isClassName(name: string): boolean {
  return CLASS_NAME.test(name);
}

/** The name the teacher typed: the stem without ingest's hash suffix. Not meaningful for default names. */
export function typedName(stem: string): string {
  return stem.replace(HASH_SUFFIX, "");
}

/** True for the app's default name `TpvBoard_YYYY_MM_DD_HH_mm_ss` (with or without ingest's hash suffix). */
export function isDefaultName(stem: string): boolean {
  return DEFAULT_NAME.test(typedName(stem));
}

/**
 * Save time (Unix ms) from a default name, read as wall-clock time in `tz` (the board clock's zone).
 * Null for any other name or an impossible date.
 */
export function defaultNameTime(stem: string, tz: string): number | null {
  const m = DEFAULT_NAME.exec(typedName(stem));
  if (m === null) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (
    date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d ||
    date.getUTCHours() !== h || date.getUTCMinutes() !== mi || date.getUTCSeconds() !== s
  ) {
    return null;
  }
  return localToEpoch(date.getTime(), tz);
}

/** `wallUtc` is the wall-clock time as if it were UTC; returns the instant at which `tz` shows that wall-clock time. */
function localToEpoch(wallUtc: number, tz: string): number {
  let guess = wallUtc - zoneOffset(wallUtc, tz);
  guess = wallUtc - zoneOffset(guess, tz);
  return guess;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Offset of `tz` from UTC at instant `ms`, in ms. */
function zoneOffset(ms: number, tz: string): number {
  let f = formatters.get(tz);
  if (f === undefined) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(ms)) if (part.type !== "literal") p[part.type] = Number(part.value);
  const wall = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return wall - Math.floor(ms / 1000) * 1000;
}
