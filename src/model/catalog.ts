import type { BoardData, LessonEntry, LessonRef, PageData, SaveData, ShapeData, StrokeData } from "./data.ts";
import { chainBoards, mapPages, remapObjects } from "./boards.ts";
import { localId, uniqueId } from "./ids.ts";
import { computeLife, unionBbox, type LifeObject } from "./life.ts";
import { splitLessons } from "./lessons.ts";
import { pageColor, prepareSave } from "./prepare.ts";
import type { InSave } from "./input.ts";
import type { Settings } from "./settings.ts";
import type { Bbox } from "./data.ts";

export interface StrokeSource {
  /** Index into the `saves` array given to buildCatalog. */
  save: number;
  /** Index into that save's `strokes`; its `local` is what goes into points.bin. */
  stroke: number;
}

export interface CatalogBoard {
  id: string;
  data: BoardData;
  /** Parallel to `data.strokes`. */
  strokeSources: StrokeSource[];
  /** Parallel to `data.pages`: the save and page whose background (colour / image) the page uses. */
  pageSources: Array<{ save: number; page: number }>;
  /** Parallel to `data.saves`: index into the `saves` array given to buildCatalog. */
  saveIndexes: number[];
}

export interface Catalog {
  boards: CatalogBoard[];
  /** Newest first. */
  lessons: LessonEntry[];
  warnings: string[];
}

/** Everything the builder writes for one class, from all of the class's saves. Pure. */
export function buildCatalog(input: InSave[], settings: Settings): Catalog {
  const warnings: string[] = [];
  const order = input.map((_, i) => i).sort((a, b) => input[a]!.at - input[b]!.at || (input[a]!.id < input[b]!.id ? -1 : 1));
  const prepared = order.map((orig) => prepareSave(input[orig]!, orig));
  for (const p of prepared) warnings.push(...p.warnings.filter((w) => !(p.save.warnings ?? []).includes(w)));

  const boardOf = chainBoards(prepared.map((p) => p.objects), settings.continueShare);
  const boardCount = boardOf.length ? Math.max(...boardOf) + 1 : 0;

  interface Built {
    firstTime: number;
    board: Omit<CatalogBoard, "id">;
    lessons: Array<{ ref: Omit<LessonRef, "id">; entry: Omit<LessonEntry, "id" | "board"> }>;
  }
  const built: Built[] = [];
  for (let b = 0; b < boardCount; b++) {
    const saves = prepared.filter((_, i) => boardOf[i] === b);
    const { map, source } = mapPages(saves);
    const life = computeLife(saves.map((s, k) => ({ at: s.save.at, objects: remapObjects(s, map[k]!) })));
    warnings.push(...life.warnings);
    if (life.objects.length === 0) {
      warnings.push(`board with save ${saves[0]!.save.id} holds no drawing`);
      continue;
    }

    const toSource = (o: LifeObject): StrokeSource => ({ save: saves[o.src.save]!.saveIndex, stroke: o.src.index });
    const strokeObjs = life.objects.filter((o) => o.kind === "stroke");
    const shapeObjs = life.objects.filter((o) => o.kind === "shape");
    const byAppear = (a: LifeObject, b: LifeObject) => a.life.appear - b.life.appear || a.createdAt - b.createdAt;
    strokeObjs.sort(byAppear);
    shapeObjs.sort(byAppear);

    let first = 0;
    const strokes: StrokeData[] = strokeObjs.map((o) => {
      const d: StrokeData = { ...o.life, first, count: o.count };
      first += o.count;
      return d;
    });
    const shapes: ShapeData[] = shapeObjs.map((o) => ({ ...o.life, type: o.type ?? "", d: o.d ?? [] }));

    const bounds: Array<Bbox | null> = source.map(() => null);
    for (const o of life.objects) bounds[o.page] = unionBbox(bounds[o.page] ?? null, o.life.bbox);
    const pages: PageData[] = source.map((src, i) => {
      const pg = saves[src.save]!.save.pages[src.page]!;
      return {
        bg: pageColor(pg),
        bgImage: pg.hasBackgroundImage ? `bg-${i}.png` : null,
        bounds: bounds[i] ?? [0, 0, 0, 0],
      };
    });
    const saveData: SaveData[] = saves.map((s) => ({ id: s.save.id, title: s.save.title, at: s.save.at, twb: `${s.save.id}.twb` }));

    const lessonSaves = saves.map((s, k) => ({ at: s.save.at, title: s.save.title, lastCreated: life.lastCreated[k] ?? null }));
    const raw = splitLessons(life.objects, lessonSaves, settings);
    const lessons: Built["lessons"] = raw.map((l) => {
      const warn = new Set<string>();
      for (const k of l.saves) for (const w of saves[k]!.warnings) warn.add(w);
      let approx = false;
      for (const o of life.objects) {
        if (!o.life.approx || !l.pages.includes(o.page)) continue;
        for (const t of [o.life.appear, o.life.vanish]) if (t !== null && t >= l.from && t < l.to) approx = true;
      }
      return {
        ref: { start: l.start, end: l.end, lastStroke: l.lastStroke, pages: l.pages },
        entry: { title: l.title, start: l.start, end: l.end, lastStroke: l.lastStroke, strokes: l.objects.length, pages: l.pages, approx, warnings: [...warn] },
      };
    });

    const chapters = raw.flatMap((l) => l.chapters).sort((a, b) => a - b);
    const firstTime = Math.min(...life.objects.map((o) => o.createdAt));
    built.push({
      firstTime,
      board: {
        data: { pages, strokes, shapes, saves: saveData, lessons: [], chapters },
        strokeSources: strokeObjs.map(toSource),
        pageSources: source.map((s) => ({ save: saves[s.save]!.saveIndex, page: s.page })),
        saveIndexes: saves.map((s) => s.saveIndex),
      },
      lessons,
    });
  }

  // IDs: boards and lessons are unique within the class.
  built.sort((a, b) => a.firstTime - b.firstTime);
  const boardIds = new Set<string>();
  const lessonIds = new Set<string>();
  const boards: CatalogBoard[] = [];
  const entries: LessonEntry[] = [];
  const pending: Array<{ start: number; b: number; l: number }> = [];
  built.forEach((bt, b) => bt.lessons.forEach((l, li) => pending.push({ start: l.ref.start, b, l: li })));
  pending.sort((x, y) => x.start - y.start || x.b - y.b || x.l - y.l);
  const boardId = built.map((bt) => uniqueId(localId(bt.firstTime, settings.tz), boardIds));
  const lessonId = new Map<string, string>();
  for (const p of pending) lessonId.set(`${p.b}:${p.l}`, uniqueId(localId(p.start, settings.tz), lessonIds));
  built.forEach((bt, b) => {
    bt.lessons.forEach((l, li) => {
      const id = lessonId.get(`${b}:${li}`)!;
      bt.board.data.lessons.push({ id, ...l.ref });
      entries.push({ id, board: boardId[b]!, ...l.entry });
    });
    boards.push({ id: boardId[b]!, ...bt.board });
  });
  entries.sort((a, b) => b.start - a.start || (a.id < b.id ? 1 : -1));
  return { boards, lessons: entries, warnings };
}
