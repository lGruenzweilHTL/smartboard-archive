/** Stable IDs and local-time helpers. Pure; no Node or DOM imports. */

function fnv(bytes: Iterable<number>): string {
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function* int32Bytes(values: ArrayLike<number>): Generator<number> {
  for (let i = 0; i < values.length; i++) {
    const v = values[i]! | 0;
    yield v & 0xff;
    yield (v >>> 8) & 0xff;
    yield (v >>> 16) & 0xff;
    yield (v >>> 24) & 0xff;
  }
}

/** `<createdAt>-<hash8 of the first 4 points and the point count>`; from raw local points, so moves keep it. */
export function strokeId(createdAt: number, local: Int32Array): string {
  const count = local.length >> 1;
  const head = local.subarray(0, Math.min(local.length, 8));
  return `${createdAt}-${fnv([...int32Bytes(head), ...int32Bytes([count])])}`;
}

/** `<createdAt>-<hash8 of type and params>`. */
export function shapeId(createdAt: number, type: string, params: ArrayLike<number>): string {
  const text = `${type}|${Array.from(params).join(",")}`;
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    bytes.push(c & 0xff, c >>> 8);
  }
  return `${createdAt}-${fnv(bytes)}`;
}

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function localParts(ms: number, tz: string): LocalParts {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(ms)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return { year: p.year!, month: p.month!, day: p.day!, hour: p.hour! % 24, minute: p.minute! };
}

const two = (n: number) => String(n).padStart(2, "0");

/** `YYYY-MM-DD` in the zone. */
export function localDate(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${String(p.year).padStart(4, "0")}-${two(p.month)}-${two(p.day)}`;
}

/** `YYYY-MM-DD_HHmm` in the zone: the base of lesson and board IDs. */
export function localId(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${localDate(ms, tz)}_${two(p.hour)}${two(p.minute)}`;
}

/** `base`, or `base-2`, `base-3`… if taken. Adds the result to `taken`. */
export function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}
