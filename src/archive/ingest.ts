/** Copies new, complete `.twb` uploads from `inbox/<board>/` into the write-once `store/<board>/`. */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, stat, link, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseTwb, TwbFormatError } from "../twb/parse.ts";
import { isBoardName } from "./names.ts";
import type { Log } from "./log.ts";

/** Files changed more recently than this may still be uploading. */
export const SETTLE_MS = 10_000;
/** A file that still fails to parse after this long is reported as broken instead of "still uploading". */
export const UPLOAD_GRACE_MS = 10 * 60_000;

export interface IngestOptions {
  inbox: string;
  store: string;
  /** Current time in Unix ms; injectable for tests. */
  now: number;
  log: Log;
}

export interface FailedFile {
  /** `<board>/<filename>` relative to `inbox`. */
  file: string;
  error: string;
}

export interface IngestResult {
  /** `<board>/<filename>` relative to `store`, for each file copied in this run. */
  stored: string[];
  /** Files left for a later run: too new, or not parseable yet. */
  pending: string[];
  failed: FailedFile[];
}

interface StoreEntry {
  size: number;
  mtimeMs: number;
}

/**
 * Scans `inbox` once. Never throws for a bad upload; throws when `store` cannot be written.
 * The stored copy gets the upload's mtime, so an unchanged upload is recognised by size and mtime without hashing.
 */
export async function ingest({ inbox, store, now, log }: IngestOptions): Promise<IngestResult> {
  const result: IngestResult = { stored: [], pending: [], failed: [] };

  for (const board of await listDirs(inbox)) {
    if (!isBoardName(board)) {
      log.warn(`inbox: skipping folder '${board}': board names are lowercase [a-z0-9-]`);
      continue;
    }
    const inboxDir = join(inbox, board);
    const storeDir = join(store, board);
    const names = (await readdir(inboxDir, { withFileTypes: true }))
      .filter((e) => e.isFile() && !e.name.startsWith(".") && /\.twb$/i.test(e.name))
      .map((e) => e.name)
      .sort();
    if (names.length === 0) continue;
    const stored = await readStoreDir(storeDir);

    for (const name of names) {
      const rel = `${board}/${name}`;
      const path = join(inboxDir, name);
      let info;
      try {
        info = await stat(path);
      } catch (error) {
        // Deleted by the board between readdir and stat.
        if (isCode(error, "ENOENT")) continue;
        throw error;
      }
      const stem = name.replace(/\.twb$/i, "");
      const candidates = [...stored.keys()].filter((n) => n === `${stem}.twb` || isSuffixedCopy(n, stem));
      if (candidates.some((n) => sameFile(stored.get(n)!, info))) continue;
      if (now - info.mtimeMs < SETTLE_MS) {
        result.pending.push(rel);
        continue;
      }

      const bytes = new Uint8Array(await readFile(path));
      const sha = sha256(bytes);
      if (await hasSameContent(storeDir, candidates, sha)) continue;

      try {
        parseTwb(bytes);
      } catch (error) {
        const message = error instanceof TwbFormatError ? error.message : `parser crashed: ${String(error)}`;
        if (now - info.mtimeMs < UPLOAD_GRACE_MS) {
          log.info(`inbox: ${rel} does not parse yet, retrying next run (${message})`);
          result.pending.push(rel);
        } else {
          log.warn(`inbox: ${rel} does not parse: ${message}`);
          result.failed.push({ file: rel, error: message });
        }
        continue;
      }

      const target = stored.has(`${stem}.twb`) ? `${stem}_${sha.slice(0, 8)}.twb` : `${stem}.twb`;
      // Not recursive: a missing `store` root must fail the run, not be recreated empty.
      await mkdir(storeDir).catch((error: unknown) => {
        if (!isCode(error, "EEXIST")) throw error;
      });
      await writeOnce(join(storeDir, target), bytes, info.mtime);
      stored.set(target, { size: info.size, mtimeMs: info.mtimeMs });
      log.info(`store: added ${board}/${target}`);
      result.stored.push(`${board}/${target}`);
    }
  }
  return result;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Writes to a temporary name, then hard-links into place; fails instead of replacing an existing file. */
async function writeOnce(path: string, bytes: Uint8Array, mtime: Date): Promise<void> {
  const tmp = `${path}.tmp-${randomBytes(4).toString("hex")}`;
  try {
    await writeFile(tmp, bytes, { flag: "wx", mode: 0o644, flush: true });
    await utimes(tmp, mtime, mtime);
    await link(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

async function readStoreDir(dir: string): Promise<Map<string, StoreEntry>> {
  const entries = new Map<string, StoreEntry>();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (isCode(error, "ENOENT")) return entries;
    throw error;
  }
  for (const name of names) {
    if (!name.endsWith(".twb")) continue;
    const info = await stat(join(dir, name));
    entries.set(name, { size: info.size, mtimeMs: info.mtimeMs });
  }
  return entries;
}

async function hasSameContent(dir: string, names: string[], sha: string): Promise<boolean> {
  for (const name of names) {
    if (sha256(new Uint8Array(await readFile(join(dir, name)))) === sha) return true;
  }
  return false;
}

function sameFile(a: StoreEntry, b: { size: number; mtimeMs: number }): boolean {
  return a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 1;
}

function isSuffixedCopy(name: string, stem: string): boolean {
  return name.startsWith(`${stem}_`) && /^_[0-9a-f]{8}\.twb$/.test(name.slice(stem.length));
}

async function listDirs(dir: string): Promise<string[]> {
  return (await readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

export function isCode(error: unknown, code: string): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code;
}
