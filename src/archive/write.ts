/** Writes one class's data folder: `site/data/<class>/{index.json, boards/<boardId>/…}`. */
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { buildCatalog } from "../model/catalog.ts";
import type { Bbox, LessonEntry } from "../model/data.ts";
import type { InSave } from "../model/input.ts";
import type { Settings } from "../model/settings.ts";
import { isLeftover, linkOrCopy, TMP, Writer } from "./fsutil.ts";
import { renderLessonSvg } from "./lesson-svg.ts";
import type { Hidden } from "./hidden.ts";

/** What is needed from the parsed file beyond the model's input: background images and where they go. */
export interface PageAsset {
  image: Uint8Array | null;
  box: Bbox | null;
}

export interface ClassInput {
  cls: string;
  /** Parallel arrays, one entry per parsable, not hidden save. */
  saves: InSave[];
  assets: PageAsset[][];
  /** Path of each save's copy in `store`. */
  storePaths: string[];
}

export interface ClassResult {
  index: LessonEntry[];
  warnings: string[];
  boards: number;
}

export async function writeClass(
  input: ClassInput,
  dataDir: string,
  settings: Settings,
  hidden: Hidden,
  w: Writer,
): Promise<ClassResult> {
  const { cls, saves, assets, storePaths } = input;
  const classDir = join(dataDir, cls);
  const boardsDir = join(classDir, "boards");
  await mkdir(boardsDir, { recursive: true });
  for (const dir of [classDir, boardsDir]) {
    for (const name of await readdir(dir)) if (isLeftover(name)) await rm(join(dir, name), { recursive: true, force: true });
  }

  const catalog = buildCatalog(saves, settings);
  const shown = new Set(catalog.lessons.filter((l) => !hidden.lesson(cls, l.id)).map((l) => l.id));
  const index = catalog.lessons.filter((l) => shown.has(l.id));

  const keep = new Set<string>();
  for (const board of catalog.boards) {
    const lessons = board.data.lessons.filter((l) => shown.has(l.id));
    if (lessons.length === 0) continue; // every lesson of the board is hidden
    keep.add(board.id);

    const tmp = join(boardsDir, `${TMP}${board.id}-${randomBytes(4).toString("hex")}`);
    await mkdir(tmp);
    try {
      const data = { ...board.data, lessons, pages: board.data.pages.map((p) => ({ ...p })) };

      // points.bin: each stroke's local points in table order, little-endian Int32 pairs.
      const total = data.strokes.reduce((n, s) => n + s.count, 0);
      const all = new Int32Array(total * 2);
      const bytes = Buffer.alloc(total * 8);
      let at = 0;
      data.strokes.forEach((s, i) => {
        const src = board.strokeSources[i]!;
        const local = saves[src.save]!.strokes[src.stroke]!.local;
        if (local.length !== s.count * 2 || s.first !== at) {
          throw new Error(`board ${cls}/${board.id}: stroke ${i} has ${local.length >> 1} points, table says ${s.count} at ${s.first}`);
        }
        all.set(local, at * 2);
        at += s.count;
      });
      for (let i = 0; i < all.length; i++) bytes.writeInt32LE(all[i]!, i * 4);
      await writeFile(join(tmp, "points.bin"), bytes);

      // Backgrounds: image file and, for the SVG, where it goes.
      for (let i = 0; i < data.pages.length; i++) {
        const page = data.pages[i]!;
        if (page.bgImage === null) continue;
        const src = board.pageSources[i]!;
        const asset = assets[src.save]![src.page];
        if (asset?.image == null) {
          page.bgImage = null;
          continue;
        }
        await writeFile(join(tmp, page.bgImage), asset.image);
        if (asset.box !== null) page.bgBox = asset.box;
      }

      await writeFile(join(tmp, "board.json"), JSON.stringify(data));
      for (const lesson of lessons) await writeFile(join(tmp, `${lesson.id}.svg`), renderLessonSvg(data, all, lesson));
      for (const k of board.saveIndexes) await linkOrCopy(storePaths[k]!, join(tmp, `${saves[k]!.id}.twb`));
      await w.swapDir(tmp, join(boardsDir, board.id));
    } catch (error) {
      await rm(tmp, { recursive: true, force: true });
      throw error;
    }
  }

  for (const name of await readdir(boardsDir)) {
    if (keep.has(name)) continue;
    await rm(join(boardsDir, name), { recursive: true, force: true });
    w.writes++;
  }
  await w.ifChanged(join(classDir, "index.json"), JSON.stringify(index, null, 2) + "\n");
  return { index, warnings: catalog.warnings, boards: keep.size };
}
