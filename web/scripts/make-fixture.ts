// Generates a small synthetic data set under web/fixtures/data/ for the dev server.
// Run: node scripts/make-fixture.ts   (plain Node, no dependencies)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Affine, BoardData, Bbox, ClassEntry, LessonEntry, LessonRef, SaveData, ShapeData, StrokeData } from "../../src/model/data.ts";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "data");
rmSync(out, { recursive: true, force: true });

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(4711);
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** Vienna wall-clock time in winter (UTC+1) as epoch ms. */
const vienna = (y: number, m: number, d: number, h: number, mi: number) => Date.UTC(y, m - 1, d, h - 1, mi);

const pageBg = ["#ffffffff", "#536d79ff", "#f7f1dcff"];
const palette: string[][] = [
  ["#000000ff", "#1e63d6ff", "#d03030ff"],
  ["#ffffffff", "#ffe066ff", "#9be7ffff"],
  ["#000000ff", "#2b7a3dff", "#d03030ff"],
];

const strokes: StrokeData[] = [];
const shapes: ShapeData[] = [];
const points: number[] = [];
const chapters: number[] = [];

const apply = (m: Affine, x: number, y: number): [number, number] => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];

function bboxOf(pts: [number, number][], pad: number): Bbox {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
}

/** A handwriting-like squiggle in page coordinates, `n` points from (x, y) with extent about w x h. */
function squiggle(x: number, y: number, w: number, h: number): [number, number][] {
  const n = Math.floor(between(18, 60));
  const loops = between(0.6, 2.4);
  const kind = rand();
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    if (kind < 0.25) pts.push([x + u * w, y + h / 2 + between(-1.5, 1.5)]); // underline
    else if (kind < 0.45) pts.push([x + w / 2 + Math.sin(u * Math.PI * 2 * loops) * (w / 2), y + u * h]); // loop down
    else pts.push([x + u * w, y + h / 2 + Math.sin(u * Math.PI * 2 * loops) * (h / 2) + between(-1, 1)]); // wave
  }
  return pts;
}

interface Pen {
  page: number;
  at: number;
}

/** Adds one stroke and returns the time its drawing finished. */
function addStroke(page: number, at: number, extra: Partial<StrokeData> = {}): StrokeData {
  const col = rand() < 0.08 ? 3 : Math.floor(rand() * 3);
  const highlighter = col === 3;
  const x = between(80, 1700);
  const y = between(90, 980);
  const pagePts = squiggle(x, y, between(30, 150), between(20, 80));
  const offset: [number, number] = [Math.round(between(-30, 30) * 100) / 100, Math.round(between(-900, 900) * 100) / 100];
  const m: Affine = [1, 0, offset[0], 0, 1, offset[1]];
  const first = points.length / 2;
  for (const [px, py] of pagePts) points.push(Math.round((px - offset[0]) * 10), Math.round((py - offset[1]) * 10));
  const width = highlighter ? 18 : 5;
  const stroke: StrokeData = {
    page,
    color: highlighter ? "#f69e3d80" : palette[page]![col]!,
    width,
    appear: at,
    vanish: null,
    approx: false,
    m,
    moves: [],
    bbox: bboxOf(pagePts, width / 2),
    first,
    count: pagePts.length,
    ...extra,
  };
  strokes.push(stroke);
  return stroke;
}

interface LessonPlan {
  id: string;
  start: number;
  title: string | null;
  /** Strokes to draw per page. */
  pages: [number, number][];
  warnings: string[];
}

const plans: LessonPlan[] = [
  { id: "2026-11-30_1020", start: vienna(2026, 11, 30, 10, 20), title: "Integrale", pages: [[0, 140], [1, 110]], warnings: [] },
  { id: "2026-12-03_0805", start: vienna(2026, 12, 3, 8, 5), title: null, pages: [[1, 120], [2, 100]], warnings: [] },
  { id: "2026-12-10_1020", start: vienna(2026, 12, 10, 10, 20), title: "Vektoren", pages: [[2, 130]], warnings: ["Ein Bild wurde nicht dargestellt."] },
];

const saves: SaveData[] = [];
const lessons: LessonRef[] = [];
const entries: LessonEntry[] = [];
const boardId = "2026-11-30_1020";

for (const plan of plans) {
  let t = plan.start;
  const first = strokes.length;
  const firstShape = shapes.length;
  const total = plan.pages.reduce((s, p) => s + p[1], 0);
  let drawn = 0;
  const pauseAt = new Set([Math.floor(total * 0.3), Math.floor(total * 0.62), Math.floor(total * 0.85)]);
  for (const [page, count] of plan.pages) {
    for (let i = 0; i < count; i++, drawn++) {
      if (pauseAt.has(drawn)) {
        t += between(3, 6) * 60000;
        chapters.push(t);
      }
      addStroke(page, Math.round(t));
      t += between(1500, 9000);
    }
    t += 20000;
  }
  const end = Math.round(t - 15000);
  const mine = strokes.slice(first);
  const midSave = Math.round(plan.start + (end - plan.start) * 0.6);
  const lastSave = end + 20000;
  // One drawn shape per lesson on its last page, in the middle of the lesson.
  const shapePage = plan.pages[plan.pages.length - 1]![0];
  const isLast = plan === plans[2];
  if (!isLast) {
    shapes.push({
      page: shapePage,
      type: plan === plans[0] ? "ShapeCylinder" : "ShapeStar",
      d: plan === plans[0] ? [1400, 760, 1000, 380] : [900, 520, 700, 300],
      color: "#f69e3dff",
      width: 6,
      appear: Math.round(plan.start + (end - plan.start) * 0.5),
      vanish: null,
      approx: false,
      m: [1, 0, 0, 0, 1, 0],
      moves: [],
      bbox: plan === plans[0] ? [990, 300, 1410, 770] : [690, 290, 910, 530],
    });
  }
  if (plan === plans[0]) {
    // A moved stroke on page 0 and an erased stroke on page 1.
    const moved = mine.find((s) => s.page === 0 && s.appear < midSave - 600000)!;
    const m: Affine = [1, 0, moved.m[2] + 260, 0, 1, moved.m[5] + 120];
    moved.moves.push({ at: midSave, m });
    moved.approx = false;
    moved.bbox = [moved.bbox[0] + 260, moved.bbox[1] + 120, moved.bbox[2] + 260, moved.bbox[3] + 120];
    const erased = mine.filter((s) => s.page === 1)[10]!;
    erased.vanish = midSave;
    erased.approx = true;
    saves.push({ id: "s1", title: plan.title, at: midSave, twb: "s1.twb" });
  }
  if (plan === plans[1]) saves.push({ id: "s3", title: null, at: lastSave, twb: "s3.twb" });
  else saves.push({ id: `s${saves.length + 1}`, title: plan.title, at: lastSave, twb: `s${saves.length + 1}.twb` });
  const pagesUsed = plan.pages.map((p) => p[0]);
  lessons.push({ id: plan.id, start: plan.start, end, pages: pagesUsed });
  const lessonStrokes = mine.length + (shapes.length - firstShape);
  entries.push({
    id: plan.id,
    board: boardId,
    title: plan.title,
    start: plan.start,
    end,
    strokes: lessonStrokes,
    pages: pagesUsed,
    approx: mine.some((s) => s.approx),
    warnings: plan.warnings,
  });
}
saves.sort((a, b) => a.at - b.at);
strokes.sort((a, b) => a.appear - b.appear);
// points.bin order follows the stroke table: rewrite in sorted order.
const sortedPoints: number[] = [];
for (const s of strokes) {
  const src = points.slice(s.first * 2, (s.first + s.count) * 2);
  s.first = sortedPoints.length / 2;
  sortedPoints.push(...src);
}

/** Small RGB PNG (gradient with a grid), no dependencies. */
function makePng(w: number, h: number): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) {
      const grid = x % 40 === 0 || y % 40 === 0;
      raw[row + 1 + x * 3] = grid ? 90 : 150 + Math.round((x / w) * 90);
      raw[row + 2 + x * 3] = grid ? 110 : 200 - Math.round((y / h) * 60);
      raw[row + 3 + x * 3] = grid ? 140 : 230;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const board: BoardData = {
  pages: pageBg.map((bg, i) =>
    i === 2
      ? { bg, bgImage: "bg-2.png", bgBox: [160, 90, 1760, 990] as Bbox, bounds: [0, 0, 1920, 1080] as Bbox }
      : { bg, bgImage: null, bounds: [0, 0, 1920, 1080] as Bbox },
  ),
  strokes,
  shapes,
  saves,
  lessons,
  chapters,
};

const bin = Buffer.alloc(sortedPoints.length * 4);
sortedPoints.forEach((v, i) => bin.writeInt32LE(v, i * 4));

const boardDir = join(out, "demo", "boards", boardId);
mkdirSync(boardDir, { recursive: true });
writeFileSync(join(boardDir, "board.json"), JSON.stringify(board));
writeFileSync(join(boardDir, "points.bin"), bin);
writeFileSync(join(boardDir, "bg-2.png"), makePng(320, 180));
for (const s of saves) writeFileSync(join(boardDir, s.twb), `fixture save ${s.id}\n`);

// Thumbnails: the lesson's first page at its end.
for (const l of lessons) {
  const page = l.pages[0]!;
  const parts: string[] = [`<rect width="1920" height="1080" fill="${pageBg[page]!.slice(0, 7)}"/>`];
  for (const s of strokes) {
    if (s.page !== page || s.appear > l.end || (s.vanish !== null && s.vanish <= l.end)) continue;
    const m = s.moves.length ? s.moves[s.moves.length - 1]!.m : s.m;
    const d = [];
    for (let i = 0; i < s.count; i += 2) {
      const [x, y] = apply(m, sortedPoints[(s.first + i) * 2]! / 10, sortedPoints[(s.first + i) * 2 + 1]! / 10);
      d.push(`${i === 0 ? "M" : "L"}${x.toFixed(0)} ${y.toFixed(0)}`);
    }
    parts.push(`<path d="${d.join("")}" stroke="${s.color.slice(0, 7)}" stroke-width="${s.width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  writeFileSync(join(boardDir, `${l.id}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">${parts.join("")}</svg>`);
}

writeFileSync(join(out, "demo", "index.json"), JSON.stringify([...entries].reverse()));
mkdirSync(join(out, "leer"), { recursive: true });
writeFileSync(join(out, "leer", "index.json"), "[]");
const newest = entries[entries.length - 1]!;
const classes: ClassEntry[] = [
  { id: "demo", newest: { lesson: newest.id, board: boardId, start: newest.start, title: newest.title }, lessons: entries.length },
  { id: "leer", newest: null, lessons: 0 },
];
writeFileSync(join(out, "classes.json"), JSON.stringify(classes));
console.log(`fixture: ${strokes.length} strokes, ${shapes.length} shapes, ${sortedPoints.length / 2} points -> ${out}`);
