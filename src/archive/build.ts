/**
 * One build run: inbox → store → site/data. Safe to run any number of times.
 * A class is rebuilt only if it has a new save (or a changed hidden entry), or all classes if the
 * renderer version or the output-relevant settings changed. A run that changes nothing writes nothing.
 */
import { createHash } from "node:crypto";
import { access, constants, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Bbox, LessonEntry, ClassEntry } from "../model/data.ts";
import type { Settings } from "../model/settings.ts";
import { parseTwb } from "../twb/parse.ts";
import { screenArea } from "../twb/svg.ts";
import { adaptTwb } from "./adapt.ts";
import { settingsHash } from "./config.ts";
import { isLeftover, Writer } from "./fsutil.ts";
import { parseHidden, type Hidden } from "./hidden.ts";
import { ingest, isCode, type FailedFile, type SaveMetaFile } from "./ingest.ts";
import type { Log } from "./log.ts";
import { isClassName } from "./names.ts";
import { RENDERER_VERSION } from "./version.ts";
import { writeClass, type PageAsset } from "./write.ts";

export interface BuildOptions {
  /** Upload folder; when left out, the site is only rebuilt from `store`. */
  inbox?: string;
  store: string;
  /** Site root; data goes to `<out>/data`. */
  out: string;
  /** Path of `hidden.txt`; a missing file hides nothing. */
  hidden?: string;
  /** Built web app (`web/dist`); copied into the site root when it changed. */
  app?: string;
  settings: Settings;
  now: number;
  log: Log;
}

export interface BuildSummary {
  stored: string[];
  pending: string[];
  failed: FailedFile[];
  /** Classes whose data was rebuilt in this run. */
  rebuilt: string[];
  /** Data folders removed (class gone or hidden). */
  removed: string[];
  classes: number;
  lessons: number;
  saves: number;
  /** Files of the web app that were added, changed or removed. */
  appChanged: number;
  /** True if the run wrote anything. */
  changed: boolean;
}

/** A folder the build cannot work without; the CLI exits non-zero. */
export class BuildSetupError extends Error {
  override name = "BuildSetupError";
}

/** Per class, kept in `data/_build.json` so unchanged classes are skipped and still show up in `_status.json`. */
interface ClassRecord {
  fingerprint: string;
  saves: number;
  boards: number;
  warnings: string[];
  /** Store files that no longer parse (a parser bug: they parsed once at ingest). */
  broken: FailedFile[];
}

interface BuildFile {
  renderer: number;
  settingsHash: string;
  classes: Record<string, ClassRecord>;
}

/** Names the app copy must never touch. */
const RESERVED = new Set(["data", "_status.json", "_app.json"]);

export async function buildSite(options: BuildOptions): Promise<BuildSummary> {
  const { inbox, store, out, settings, now, log } = options;
  await requireWritable(store, "store");
  await requireWritable(out, "site");
  if (inbox !== undefined) await requireReadable(inbox, "inbox");

  const w = new Writer();
  const summary: BuildSummary = {
    stored: [], pending: [], failed: [], rebuilt: [], removed: [],
    classes: 0, lessons: 0, saves: 0, appChanged: 0, changed: false,
  };
  if (inbox !== undefined) {
    const result = await ingest({ inbox, store, now, log, settings });
    summary.stored = result.stored;
    summary.pending = result.pending;
    summary.failed = result.failed;
  }

  const hidden = await readHidden(options.hidden);
  const dataDir = join(out, "data");
  await mkdir(dataDir, { recursive: true });
  for (const name of await readdir(dataDir)) if (isLeftover(name)) await rm(join(dataDir, name), { recursive: true, force: true });

  const hash = settingsHash(settings);
  const previous = await readBuildFile(join(dataDir, "_build.json"));
  const all = previous === null || previous.renderer !== RENDERER_VERSION || previous.settingsHash !== hash;
  if (all && previous !== null) {
    log.info(`build: renderer version or settings changed, rebuilding every class`);
  }

  const records: Record<string, ClassRecord> = {};
  const entries: ClassEntry[] = [];
  const present = new Set<string>();
  for (const cls of await listClasses(store, log)) {
    if (hidden.class(cls)) continue;
    present.add(cls);
    const files = await listTwb(join(store, cls));
    const fingerprint = fingerprintOf(files, hidden.entriesFor(cls));
    const before = previous?.classes[cls];
    let index: LessonEntry[] | null = null;
    if (!all && before?.fingerprint === fingerprint) index = await readIndex(join(dataDir, cls, "index.json"));
    let record = before;
    if (index === null || record === undefined) {
      const built = await buildClass(cls, files, { store, dataDir, settings, hidden, w, log });
      index = built.index;
      record = { fingerprint, saves: built.saves, boards: built.boards, warnings: built.warnings, broken: built.broken };
      summary.rebuilt.push(cls);
      log.info(`site: ${cls}: ${built.saves} save(s), ${built.boards} board(s), ${index.length} lesson(s)`);
    }
    records[cls] = record;
    const newest = index[0];
    entries.push({
      id: cls,
      newest: newest === undefined ? null : { lesson: newest.id, board: newest.board, start: newest.start, title: newest.title },
      lessons: index.length,
    });
    summary.lessons += index.length;
    summary.saves += record.saves;
  }
  summary.classes = entries.length;

  // Classes that are gone from the store or hidden now.
  for (const name of await readdir(dataDir)) {
    if (present.has(name) || !isClassName(name)) continue;
    if (!(await stat(join(dataDir, name))).isDirectory()) continue;
    await rm(join(dataDir, name), { recursive: true, force: true });
    w.writes++;
    summary.removed.push(name);
    log.info(`site: removed data of ${name}`);
  }

  await w.ifChanged(join(dataDir, "classes.json"), JSON.stringify(entries, null, 2) + "\n");
  await w.ifChanged(join(dataDir, "_build.json"), JSON.stringify({ renderer: RENDERER_VERSION, settingsHash: hash, classes: records } satisfies BuildFile, null, 2) + "\n");

  if (options.app !== undefined) summary.appChanged = await copyApp(options.app, out, w, log);

  // _status.json changes only with its content; builtAt is the time of the last run that changed something.
  const status = {
    renderer: RENDERER_VERSION,
    settings,
    settingsHash: hash,
    classes: summary.classes,
    saves: summary.saves,
    lessons: summary.lessons,
    pending: summary.pending,
    failed: summary.failed,
    broken: Object.entries(records).flatMap(([cls, r]) => r.broken.map((b) => ({ class: cls, ...b }))),
    warnings: Object.entries(records).flatMap(([cls, r]) => r.warnings.map((message) => ({ class: cls, message }))),
  };
  const statusPath = join(out, "_status.json");
  const old = await readJson<Record<string, unknown>>(statusPath);
  const { builtAt: oldBuiltAt, ...oldRest } = old ?? {};
  if (old === null || JSON.stringify(oldRest) !== JSON.stringify(status)) {
    const builtAt = w.writes > 0 || typeof oldBuiltAt !== "string" ? new Date(now).toISOString() : oldBuiltAt;
    await w.atomic(statusPath, JSON.stringify({ builtAt, ...status }, null, 2) + "\n");
  }

  summary.changed = w.writes > 0;
  if (summary.changed) log.info(`settings: ${Object.entries(settings).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  return summary;
}

async function buildClass(
  cls: string,
  files: string[],
  ctx: { store: string; dataDir: string; settings: Settings; hidden: Hidden; w: Writer; log: Log },
) {
  const { store, dataDir, settings, hidden, w, log } = ctx;
  const saves = [];
  const assets: PageAsset[][] = [];
  const storePaths: string[] = [];
  const broken: FailedFile[] = [];
  for (const file of files) {
    const stem = file.replace(/\.twb$/, "");
    if (hidden.save(cls, stem)) continue;
    const path = join(store, cls, file);
    try {
      const doc = parseTwb(new Uint8Array(await readFile(path)));
      const receivedMs = await receivedTime(path);
      saves.push(adaptTwb(doc, { stem, receivedMs, deviceTz: settings.deviceTz }));
      assets.push(doc.pages.map((p) => ({ image: p.backgroundImage, box: p.backgroundImage === null ? null : corners(screenArea(p.viewport)) })));
      storePaths.push(path);
    } catch (error) {
      if (isCode(error, "EACCES") || isCode(error, "EIO") || isCode(error, "EMFILE")) throw error;
      // It parsed at ingest; a failure now is a parser bug. Report it and keep going.
      const message = error instanceof Error ? error.message : String(error);
      log.warn(`store: ${cls}/${file} failed: ${message}`);
      broken.push({ file: `store/${cls}/${file}`, error: message });
    }
  }
  const result = await writeClass({ cls, saves, assets, storePaths }, dataDir, settings, hidden, w);
  return { ...result, saves: saves.length, broken };
}

/** Modification time as received: `<stem>.meta.json`, else the store copy's own mtime (ingest copies it over). */
async function receivedTime(twbPath: string): Promise<number> {
  const meta = await readJson<Partial<SaveMetaFile>>(twbPath.replace(/\.twb$/, ".meta.json"));
  if (typeof meta?.mtimeMs === "number" && Number.isFinite(meta.mtimeMs)) return meta.mtimeMs;
  return (await stat(twbPath)).mtimeMs;
}

/** `screenArea` returns [x, y, width, height]; the data files use [x0, y0, x1, y1]. */
function corners([x, y, w, h]: readonly [number, number, number, number]): Bbox {
  return [x, y, x + w, y + h];
}

function fingerprintOf(files: string[], hiddenEntries: string[]): string {
  return createHash("sha256").update(JSON.stringify({ files, hidden: hiddenEntries })).digest("hex");
}

async function listClasses(store: string, log: Log): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(store, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!isClassName(entry.name)) {
      log.warn(`store: skipping folder '${entry.name}'`);
      continue;
    }
    out.push(entry.name);
  }
  return out.sort();
}

async function listTwb(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((f) => f.endsWith(".twb") && !f.startsWith(".")).sort();
}

async function readHidden(path: string | undefined): Promise<Hidden> {
  if (path === undefined) return parseHidden("");
  try {
    return parseHidden(await readFile(path, "utf8"));
  } catch (error) {
    if (isCode(error, "ENOENT")) return parseHidden("");
    throw error;
  }
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if (isCode(error, "ENOENT") || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function readBuildFile(path: string): Promise<BuildFile | null> {
  const f = await readJson<BuildFile>(path);
  return f !== null && typeof f.renderer === "number" && typeof f.classes === "object" && f.classes !== null ? f : null;
}

async function readIndex(path: string): Promise<LessonEntry[] | null> {
  const index = await readJson<LessonEntry[]>(path);
  return Array.isArray(index) ? index : null;
}

/**
 * Copies the built web app into the site root, only files that changed, `index.html` last.
 * `data/`, `_status.json` and the manifest are never touched. Files of an earlier copy that are gone from
 * the app (old hashed assets) are removed. A missing app folder is a warning, not a failure.
 */
async function copyApp(app: string, out: string, w: Writer, log: Log): Promise<number> {
  const before = w.writes;
  let names: string[];
  try {
    names = (await readdir(app, { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => relative(app, join(e.parentPath, e.name)).split(sep).join("/"));
  } catch (error) {
    if (isCode(error, "ENOENT")) {
      log.warn(`app folder ${app} not found; the site keeps its previous web app`);
      return 0;
    }
    throw error;
  }
  const files = names.filter((n) => !RESERVED.has(n.split("/")[0]!)).sort((a, b) => Number(a === "index.html") - Number(b === "index.html") || (a < b ? -1 : 1));
  if (files.length !== names.length) log.warn(`app: ignoring files under ${[...RESERVED].join(", ")}`);
  if (!files.includes("index.html")) {
    log.warn(`app folder ${app} has no index.html; not copied`);
    return 0;
  }
  const manifestPath = join(out, "_app.json");
  const old = (await readJson<string[]>(manifestPath)) ?? [];
  for (const name of files) {
    const target = join(out, name);
    await mkdir(join(target, ".."), { recursive: true });
    await w.ifChanged(target, new Uint8Array(await readFile(join(app, name))));
  }
  for (const name of old) {
    if (files.includes(name) || RESERVED.has(name.split("/")[0]!) || name.split("/").includes("..")) continue;
    await rm(join(out, name), { force: true });
    w.writes++;
  }
  await w.ifChanged(manifestPath, JSON.stringify(files, null, 2) + "\n");
  const changed = w.writes - before;
  if (changed > 0) log.info(`app: updated ${changed} file(s) from ${app}`);
  return changed;
}

async function requireWritable(dir: string, what: string): Promise<void> {
  try {
    await access(dir, constants.W_OK | constants.X_OK);
  } catch (error) {
    throw new BuildSetupError(`${what} folder ${dir} is missing or not writable: ${(error as Error).message}`);
  }
}

async function requireReadable(dir: string, what: string): Promise<void> {
  try {
    await access(dir, constants.R_OK | constants.X_OK);
  } catch (error) {
    throw new BuildSetupError(`${what} folder ${dir} is missing or not readable: ${(error as Error).message}`);
  }
}
