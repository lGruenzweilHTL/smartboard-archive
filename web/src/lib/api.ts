import type { BoardData, ClassEntry, LessonEntry } from "$model/data.ts";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function get(url: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new HttpError(0, "Keine Verbindung zum Server.");
  }
  if (!res.ok) {
    throw new HttpError(res.status, res.status === 404 ? "Daten nicht gefunden." : res.status === 403 ? "Kein Zugriff auf diese Daten." : `Fehler ${res.status} beim Laden.`);
  }
  return res;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await get(url);
  try {
    return (await res.json()) as T;
  } catch {
    throw new HttpError(res.status, "Die Daten sind unlesbar.");
  }
}

/** Remember successful requests only; a failure is retried on the next call. */
function memo<A extends string[], T>(fn: (...a: A) => Promise<T>) {
  const cache = new Map<string, Promise<T>>();
  return (...a: A): Promise<T> => {
    const key = a.join("\u0000");
    let p = cache.get(key);
    if (!p) {
      p = fn(...a);
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    return p;
  };
}

export const loadClasses = () => getJson<ClassEntry[]>("/data/classes.json");
export const loadIndex = memo((cls: string) => getJson<LessonEntry[]>(`/data/${enc(cls)}/index.json`));

export interface Loaded {
  board: BoardData;
  points: Int32Array;
}

export const loadBoard = memo(async (cls: string, board: string): Promise<Loaded> => {
  const base = boardBase(cls, board);
  const [json, bin] = await Promise.all([getJson<BoardData>(`${base}board.json`), get(`${base}points.bin`).then((r) => r.arrayBuffer())]);
  return { board: json, points: toInt32LE(bin) };
});

function toInt32LE(buf: ArrayBuffer): Int32Array {
  const n = Math.floor(buf.byteLength / 4);
  const little = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  if (little) return new Int32Array(buf, 0, n);
  const view = new DataView(buf);
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) out[i] = view.getInt32(i * 4, true);
  return out;
}

/** Name of the logged-in account from the central Caddy, or null if unavailable (dev, error, HTML fallback). */
export async function whoami(): Promise<string | null> {
  try {
    const res = await fetch("/whoami");
    if (!res.ok) return null;
    if ((res.headers.get("content-type") ?? "").includes("html")) return null;
    const text = (await res.text()).trim();
    return text && text.length < 100 ? text : null;
  } catch {
    return null;
  }
}

const enc = encodeURIComponent;
export const boardBase = (cls: string, board: string) => `/data/${enc(cls)}/boards/${enc(board)}/`;
export const thumbUrl = (cls: string, board: string, lesson: string) => `${boardBase(cls, board)}${enc(lesson)}.svg`;
export const fileUrl = (cls: string, board: string, name: string) => `${boardBase(cls, board)}${enc(name)}`;

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : "Unbekannter Fehler.";
}
