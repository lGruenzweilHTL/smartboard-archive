import { copyFile, mkdir, mkdtemp, readdir, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSite, type BuildOptions } from "../src/archive/build.ts";
import { memoryLog } from "../src/archive/log.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/model/settings.ts";

export const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
/** Saves are received just after the samples' strokes (2026-12-10 07:58–08:03 UTC). */
export const RECEIVED = Date.UTC(2026, 11, 10, 8, 10, 0);
export const SAMPLES = new URL("../iwbWhiteBoard/twb/", import.meta.url).pathname;
/** Samples in the order they were saved on the board. */
export const SAMPLE_ORDER = ["1a", "1b", "2", "3", "6a", "6b", "6c", "imgundo", "multipage", "TpvBoard_2026_12_04_10_44_07"];

export async function setup(settings: Partial<Settings> = {}) {
  const root = await mkdtemp(join(tmpdir(), "build-"));
  const dirs = { inbox: join(root, "inbox"), store: join(root, "store"), out: join(root, "site"), hidden: join(root, "hidden.txt") };
  await mkdir(dirs.inbox);
  await mkdir(dirs.store);
  await mkdir(dirs.out);
  const log = memoryLog();
  const run = (o: Partial<BuildOptions> = {}) =>
    buildSite({ ...dirs, settings: { ...DEFAULT_SETTINGS, ...settings }, now: NOW, log, ...o });
  return { root, ...dirs, log, run };
}

export async function upload(inbox: string, cls: string, name: string, bytes: Uint8Array, mtime = RECEIVED) {
  await mkdir(join(inbox, cls), { recursive: true });
  const path = join(inbox, cls, name);
  await writeFile(path, bytes);
  await utimes(path, new Date(mtime), new Date(mtime));
}

/** Copies the real samples into one class, one minute apart in `SAMPLE_ORDER`. */
export async function uploadSamples(inbox: string, cls = "demo", only: string[] = SAMPLE_ORDER) {
  await mkdir(join(inbox, cls), { recursive: true });
  for (const [n, name] of SAMPLE_ORDER.entries()) {
    if (!only.includes(name)) continue;
    const path = join(inbox, cls, `${name}.twb`);
    await copyFile(join(SAMPLES, `${name}.twb`), path);
    const t = new Date(RECEIVED + n * 60_000);
    await utimes(path, t, t);
  }
}

/** Every file and folder below `dir` with what a rewrite would change. */
export async function snapshot(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string) => {
    for (const e of (await readdir(d, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(d, e.name);
      const s = await stat(p);
      out.push(`${p} ${e.isDirectory() ? "dir" : `${s.ino} ${s.size} ${s.mtimeMs}`}`);
      if (e.isDirectory()) await walk(p);
    }
  };
  await walk(dir);
  return out;
}
