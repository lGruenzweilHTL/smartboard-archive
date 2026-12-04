/** Board names, board IDs and local times derived from filenames. */

export interface SaveName {
  /** `<YYYY-MM-DD>_<HHmmss>`, plus `-<hash>` for a renamed duplicate. Used in URLs. */
  id: string;
  /** Local wall-clock time, `YYYY-MM-DDTHH:mm:ss`, without a zone. */
  savedAt: string;
}

const SAVE_NAME = /^TpvBoard_(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})(?:_([0-9a-f]{8}))?\.twb$/i;
const BOARD_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** A board name is a folder name in `inbox` and part of the URL. */
export function isBoardName(name: string): boolean {
  return BOARD_NAME.test(name);
}

/** Reads ID and local save time from `TpvBoard_YYYY_MM_DD_HH_mm_ss[_hash8].twb`; null if the name differs. */
export function parseSaveName(filename: string): SaveName | null {
  const m = SAVE_NAME.exec(filename);
  if (m === null) return null;
  const [, y, mo, d, h, mi, s, hash] = m as unknown as [string, string, string, string, string, string, string, string | undefined];
  if (!validDateTime(+y, +mo, +d, +h, +mi, +s)) return null;
  const id = `${y}-${mo}-${d}_${h}${mi}${s}` + (hash === undefined ? "" : `-${hash.toLowerCase()}`);
  return { id, savedAt: `${y}-${mo}-${d}T${h}:${mi}:${s}` };
}

/** Fallback when a filename does not match: ID and save time from a Unix ms time in `timeZone`. */
export function idFromTime(ms: number, timeZone: string): SaveName {
  const p = localParts(ms, timeZone);
  return {
    id: `${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}${p.second}`,
    savedAt: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`,
  };
}

/** Local date (`YYYY-MM-DD`) and time (`HH:mm`) of a Unix ms time in `timeZone`. */
export function formatLocal(ms: number, timeZone: string): { date: string; time: string } {
  const p = localParts(ms, timeZone);
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(ms: number, timeZone: string): Record<"year" | "month" | "day" | "hour" | "minute" | "second", string> {
  let fmt = formatters.get(timeZone);
  if (fmt === undefined) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, fmt);
  }
  const parts = Object.fromEntries(fmt.formatToParts(ms).map((p) => [p.type, p.value]));
  return {
    year: parts.year ?? "",
    month: parts.month ?? "",
    day: parts.day ?? "",
    hour: parts.hour ?? "",
    minute: parts.minute ?? "",
    second: parts.second ?? "",
  };
}

function validDateTime(y: number, mo: number, d: number, h: number, mi: number, s: number): boolean {
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d &&
    date.getUTCHours() === h &&
    date.getUTCMinutes() === mi &&
    date.getUTCSeconds() === s
  );
}
