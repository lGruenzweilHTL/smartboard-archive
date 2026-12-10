/** File helpers: temp name + rename everywhere, and a count of what was really written. */
import { randomBytes } from "node:crypto";
import { copyFile, link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { isCode } from "./ingest.ts";

export const TMP = ".tmp-";
export const OLD = ".old-";

/** True for names left behind by a run that was killed half-way. */
export function isLeftover(name: string): boolean {
  return name.startsWith(TMP) || name.startsWith(OLD) || name.includes(`.${TMP.slice(1)}`);
}

/** Writes through a temporary name; counts the files it changed so a run can tell whether it did anything. */
export class Writer {
  writes = 0;

  async atomic(path: string, content: string | Uint8Array): Promise<void> {
    const tmp = `${path}.${TMP.slice(1)}${randomBytes(4).toString("hex")}`;
    await writeFile(tmp, content);
    await rename(tmp, path);
    this.writes++;
  }

  /** Writes only if the content differs from what is there. Returns whether it wrote. */
  async ifChanged(path: string, content: string | Uint8Array): Promise<boolean> {
    const next = typeof content === "string" ? Buffer.from(content) : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
    try {
      if (next.equals(await readFile(path))) return false;
    } catch (error) {
      if (!isCode(error, "ENOENT")) throw error;
    }
    await this.atomic(path, next);
    return true;
  }

  /** Moves a finished folder into place. The old folder is gone only for the moment between two renames. */
  async swapDir(tmp: string, final: string): Promise<void> {
    const old = `${dirname(final)}/${OLD}${randomBytes(4).toString("hex")}`;
    let hadOld = true;
    try {
      await rename(final, old);
    } catch (error) {
      if (!isCode(error, "ENOENT")) throw error;
      hadOld = false;
    }
    await rename(tmp, final);
    if (hadOld) await rm(old, { recursive: true, force: true });
    this.writes++;
  }
}

/** Hard link; a copy if linking fails (another file system, no support). A missing source is an error either way. */
export async function linkOrCopy(from: string, to: string): Promise<void> {
  try {
    await link(from, to);
  } catch (error) {
    if (isCode(error, "ENOENT")) throw error;
    await copyFile(from, to);
  }
}
