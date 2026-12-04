/**
 * One build run: inbox → store → site. Safe to run any number of times.
 * Only boards that are new or were rendered by an older renderer are rendered again;
 * pages and meta files are rewritten only when their content changes.
 */
import { createHash, randomBytes } from "node:crypto";
import { access, constants, copyFile, link, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseTwb, type TwbDocument } from "../twb/parse.ts";
import { toSvg } from "../twb/svg.ts";
import { toThumbSvg } from "../site/thumb.ts";
import { boardPage, indexPage, type Assets, type PageContext } from "../site/pages.ts";
import { buildCatalog, parseHidden, RENDERER_VERSION, type BoardMeta, type HiddenList } from "./catalog.ts";
import { ingest, isCode, sha256, type FailedFile } from "./ingest.ts";
import { idFromTime, isBoardName, parseSaveName } from "./names.ts";
import type { Log } from "./log.ts";

export interface BuildOptions {
  /** Upload folder; when left out, the site is only rebuilt from `store`. */
  inbox?: string;
  store: string;
  out: string;
  /** Path of `hidden.txt`; a missing file hides nothing. */
  hidden?: string;
  tz: string;
  now: number;
  log: Log;
}

export interface BuildSummary {
  stored: string[];
  rendered: string[];
  removed: string[];
  pending: string[];
  failed: FailedFile[];
  boards: number;
}

/** A folder the build cannot work without; the CLI exits non-zero. */
export class BuildSetupError extends Error {
  override name = "BuildSetupError";
}

const ASSETS_DIR = new URL("../site/assets/", import.meta.url);
const TMP_PREFIX = ".tmp-";
const OLD_PREFIX = ".old-";

interface StoreFile {
  board: string;
  file: string;
}

/** A freshly rendered board waiting in a temporary folder for its page. */
interface Rendered {
  meta: BoardMeta;
  tmp: string;
}

export async function buildSite(options: BuildOptions): Promise<BuildSummary> {
  const { inbox, store, out, tz, now, log } = options;
  await requireWritable(store, "store");
  await requireWritable(out, "site");
  if (inbox !== undefined) await requireReadable(inbox, "inbox");

  const summary: BuildSummary = { stored: [], rendered: [], removed: [], pending: [], failed: [], boards: 0 };
  if (inbox !== undefined) {
    const result = await ingest({ inbox, store, now, log });
    summary.stored = result.stored;
    summary.pending = result.pending;
    summary.failed = result.failed;
  }

  const hidden = await readHidden(options.hidden);
  const boardsDir = join(out, "b");
  await mkdir(boardsDir, { recursive: true });
  await removeLeftovers(boardsDir);

  // Collect metadata, rendering what is new or outdated into temporary folders.
  const metas: BoardMeta[] = [];
  const rendered = new Map<string, Rendered>();
  const usedIds = new Set<string>();
  for (const { board, file } of await listStore(store, log)) {
    const key = `${board}/${file}`;
    try {
      const saveName = parseSaveName(file);
      let meta = saveName === null ? null : await readMeta(join(boardsDir, board, saveName.id), file);
      if (meta === null) {
        const bytes = new Uint8Array(await readFile(join(store, board, file)));
        const doc = parseTwb(bytes);
        const name = saveName ?? fallbackName(doc, file, tz, log);
        let id = name.id;
        const sha = sha256(bytes);
        if (usedIds.has(`${board}/${id}`)) id = `${id}-${sha.slice(0, 8)}`;
        // A fallback name or an ID clash is only known after parsing; reuse the output if it is current.
        meta = await readMeta(join(boardsDir, board, id), file);
        if (meta === null) {
          if (hidden(board, id)) {
            usedIds.add(`${board}/${id}`);
            continue;
          }
          const result = await renderBoard({ board, file, id, savedAt: name.savedAt, sha, doc, store, boardsDir });
          rendered.set(`${board}/${id}`, result);
          summary.rendered.push(`${board}/${id}`);
          meta = result.meta;
        }
      }
      usedIds.add(`${board}/${meta.id}`);
      metas.push(meta);
    } catch (error) {
      if (isSetupError(error)) throw error;
      // A file that made it into store parsed once; a failure now is a renderer bug. Keep going.
      const message = error instanceof Error ? error.message : String(error);
      log.warn(`render: ${key} failed: ${message}`);
      summary.failed.push({ file: `store/${key}`, error: message });
    }
  }

  const catalog = buildCatalog(metas, hidden);
  const assets = await writeAssets(out);
  const context: PageContext = { catalog, assets, tz };

  for (const meta of catalog.boards) {
    const page = boardPage(meta, context);
    const metaJson = JSON.stringify(meta, null, 2) + "\n";
    const fresh = rendered.get(`${meta.board}/${meta.id}`);
    if (fresh !== undefined) {
      await writeFile(join(fresh.tmp, "meta.json"), metaJson);
      await writeFile(join(fresh.tmp, "index.html"), page);
      await replaceDir(fresh.tmp, join(boardsDir, meta.board, meta.id));
      rendered.delete(`${meta.board}/${meta.id}`);
    } else {
      const dir = join(boardsDir, meta.board, meta.id);
      await writeIfChanged(join(dir, "meta.json"), metaJson);
      await writeIfChanged(join(dir, "index.html"), page);
    }
  }
  // Rendered but hidden after all (e.g. hidden through its session); drop the temporary folders.
  for (const { tmp } of rendered.values()) await rm(tmp, { recursive: true, force: true });

  summary.removed = await removeStale(boardsDir, new Set(catalog.boards.map((m) => `${m.board}/${m.id}`)));
  for (const removed of summary.removed) log.info(`site: removed ${removed}`);

  await writeIfChanged(join(out, "index.html"), indexPage(context));
  summary.boards = catalog.index.length;
  await writeAtomic(
    join(out, "_status.json"),
    JSON.stringify(
      {
        builtAt: new Date(now).toISOString(),
        boards: catalog.index.length,
        saves: catalog.boards.length,
        pending: summary.pending,
        failed: summary.failed,
      },
      null,
      2,
    ) + "\n",
  );
  return summary;
}

async function renderBoard(p: {
  board: string;
  file: string;
  id: string;
  savedAt: string;
  sha: string;
  doc: TwbDocument;
  store: string;
  boardsDir: string;
}): Promise<Rendered> {
  const { board, file, id, savedAt, sha, doc, store, boardsDir } = p;
  const boardDir = join(boardsDir, board);
  await mkdir(boardDir, { recursive: true });
  const tmp = join(boardDir, `${TMP_PREFIX}${id}-${randomBytes(4).toString("hex")}`);
  await mkdir(tmp);

  const svg = toSvg(doc);
  await writeFile(join(tmp, "board.svg"), svg);
  await writeFile(join(tmp, "thumb.svg"), toThumbSvg(doc));
  await linkOrCopy(join(store, board, file), join(tmp, "board.twb"));

  const [, , width = 1, height = 1] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(" ").map(Number);
  // Version grouping uses all strokes, erased ones too, so erasing the first stroke keeps the session.
  const times = doc.strokes.map((s) => s.createdAt.getTime());
  const visible = doc.strokes.filter((s) => !s.deleted);
  const meta: BoardMeta = {
    board,
    id,
    file,
    savedAt,
    drawnFrom: times.length > 0 ? Math.min(...times) : null,
    drawnTo: times.length > 0 ? Math.max(...times) : null,
    width,
    height,
    strokes: visible.length,
    sha256: sha,
    renderer: RENDERER_VERSION,
    warnings: doc.warnings,
    versions: [],
  };
  return { meta, tmp };
}

function fallbackName(doc: TwbDocument, file: string, tz: string, log: Log) {
  const last = doc.strokes.reduce((max, s) => Math.max(max, s.createdAt.getTime()), -Infinity);
  if (last === -Infinity) {
    // No strokes and no usable name: still give it a stable ID from the filename.
    const id = `x-${createHash("sha256").update(file).digest("hex").slice(0, 12)}`;
    log.warn(`store: ${file} has no TpvBoard_ name and no strokes; using ID ${id}`);
    return { id, savedAt: "0000-00-00T00:00:00" };
  }
  const name = idFromTime(last, tz);
  log.warn(`store: ${file} has no TpvBoard_ name; using last stroke time ${name.savedAt}`);
  return name;
}

/** Cached metadata if the board folder is complete and current for this store file. */
async function readMeta(dir: string, file: string): Promise<BoardMeta | null> {
  let text: string;
  try {
    text = await readFile(join(dir, "meta.json"), "utf8");
  } catch (error) {
    if (isCode(error, "ENOENT") || isCode(error, "ENOTDIR")) return null;
    throw error;
  }
  let meta: BoardMeta;
  try {
    meta = JSON.parse(text) as BoardMeta;
  } catch {
    return null; // Rewritten by this run.
  }
  return meta.renderer === RENDERER_VERSION && meta.file === file ? meta : null;
}

async function listStore(store: string, log: Log): Promise<StoreFile[]> {
  const files: StoreFile[] = [];
  for (const entry of await readdir(store, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!isBoardName(entry.name)) {
      log.warn(`store: skipping folder '${entry.name}'`);
      continue;
    }
    for (const file of (await readdir(join(store, entry.name))).sort()) {
      if (file.endsWith(".twb") && !file.startsWith(".")) files.push({ board: entry.name, file });
    }
  }
  return files.sort((a, b) => a.board.localeCompare(b.board) || a.file.localeCompare(b.file));
}

async function readHidden(path: string | undefined): Promise<HiddenList> {
  if (path === undefined) return parseHidden("");
  try {
    return parseHidden(await readFile(path, "utf8"));
  } catch (error) {
    if (isCode(error, "ENOENT")) return parseHidden("");
    throw error;
  }
}

/** Copies the stylesheet and script with a content hash in the name; removes older copies. */
async function writeAssets(out: string): Promise<Assets> {
  const dir = join(out, "assets");
  await mkdir(dir, { recursive: true });
  const names: string[] = [];
  for (const [base, ext] of [["style", "css"], ["viewer", "js"]] as const) {
    const content = await readFile(new URL(`${base}.${ext}`, ASSETS_DIR));
    const name = `${base}.${createHash("sha256").update(content).digest("hex").slice(0, 8)}.${ext}`;
    await writeIfChanged(join(dir, name), content);
    names.push(name);
  }
  for (const existing of await readdir(dir)) {
    if (!names.includes(existing)) await rm(join(dir, existing), { force: true });
  }
  return { css: `assets/${names[0]}`, js: `assets/${names[1]}` };
}

/** Removes board folders that are no longer in the catalog (hidden), and empty board-name folders. */
async function removeStale(boardsDir: string, keep: Set<string>): Promise<string[]> {
  const removed: string[] = [];
  for (const board of await readdir(boardsDir)) {
    const boardDir = join(boardsDir, board);
    const ids = await readdir(boardDir).catch(() => null);
    if (ids === null) continue;
    for (const id of ids) {
      if (keep.has(`${board}/${id}`)) continue;
      await rm(join(boardDir, id), { recursive: true, force: true });
      removed.push(`${board}/${id}`);
    }
    if ((await readdir(boardDir)).length === 0) await rm(boardDir, { recursive: true, force: true });
  }
  return removed;
}

/** Temporary folders from a run that was killed half-way. */
async function removeLeftovers(boardsDir: string): Promise<void> {
  for (const board of await readdir(boardsDir)) {
    const entries = await readdir(join(boardsDir, board)).catch(() => []);
    for (const entry of entries) {
      if (entry.startsWith(TMP_PREFIX) || entry.startsWith(OLD_PREFIX)) {
        await rm(join(boardsDir, board, entry), { recursive: true, force: true });
      }
    }
  }
}

/** Moves a finished folder into place. The old folder is gone only for the moment between two renames. */
async function replaceDir(tmp: string, final: string): Promise<void> {
  const old = join(final, "..", `${OLD_PREFIX}${randomBytes(4).toString("hex")}`);
  let hadOld = true;
  try {
    await rename(final, old);
  } catch (error) {
    if (!isCode(error, "ENOENT")) throw error;
    hadOld = false;
  }
  await rename(tmp, final);
  if (hadOld) await rm(old, { recursive: true, force: true });
}

async function writeIfChanged(path: string, content: string | Uint8Array): Promise<boolean> {
  const next = typeof content === "string" ? Buffer.from(content) : Buffer.from(content);
  try {
    if (next.equals(await readFile(path))) return false;
  } catch (error) {
    if (!isCode(error, "ENOENT")) throw error;
  }
  await writeAtomic(path, next);
  return true;
}

async function writeAtomic(path: string, content: string | Uint8Array): Promise<void> {
  const tmp = `${path}${TMP_PREFIX}${randomBytes(4).toString("hex")}`;
  await writeFile(tmp, content);
  await rename(tmp, path);
}

async function linkOrCopy(from: string, to: string): Promise<void> {
  try {
    await link(from, to);
  } catch (error) {
    // Hard links need one file system; fall back to a copy.
    if (!isCode(error, "EXDEV") && !isCode(error, "EPERM")) throw error;
    await copyFile(from, to);
  }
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

/** File system errors on store or site are not a bad board; they stop the run. */
function isSetupError(error: unknown): boolean {
  return (
    error instanceof BuildSetupError ||
    ["EACCES", "EROFS", "ENOSPC", "EDQUOT", "EIO", "EMFILE"].some((code) => isCode(error, code))
  );
}
