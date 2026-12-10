/** Static SVG of a lesson's pages at its end: feed thumbnail and first paint. Pure; no Node imports. */
import type { Affine, BoardData, Bbox, LessonRef, ObjectLife } from "../model/data.ts";
import { matrixAt, visibleAt } from "../model/timeline.ts";
import { cylinderOutline } from "../twb/parse.ts";

const PADDING = 40;
const PAGE_GAP = 80;

type Pt = readonly [number, number];

const round = (n: number) => Math.round(n * 100) / 100;

function apply(m: Affine, x: number, y: number): Pt {
  return [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
}

function pathData(points: Iterable<Pt>): string {
  let d = "";
  let n = 0;
  for (const [x, y] of points) {
    d += `${n === 0 ? "M" : "L"}${round(x)} ${round(y)}`;
    n++;
  }
  return n === 1 ? `${d}l0 0` : d; // a round cap on a zero-length segment is a dot
}

function paint(o: ObjectLife): string {
  const rgb = o.color.slice(0, 7);
  const a = o.color.length >= 9 ? parseInt(o.color.slice(7, 9), 16) : 255;
  return `stroke="${rgb}" stroke-width="${round(o.width)}"${a < 255 ? ` stroke-opacity="${round(a / 255)}"` : ""}`;
}

/** Polylines of a shape in its local coordinates; `dashed` for a type we cannot draw properly. */
export function shapeLines(type: string, d: number[]): { lines: Pt[][]; dashed: boolean } {
  const [x1 = 0, y1 = 0, x0 = 0, y0 = 0] = d;
  if (type === "ShapeCylinder") return { lines: cylinderOutline(x1, y1, x0, y0) as Pt[][], dashed: false };
  return { lines: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]], dashed: true };
}

function pageBox(data: BoardData, page: number): Bbox {
  const p = data.pages[page];
  const parts = [p?.bounds, p?.bgBox].filter((b): b is Bbox => b !== undefined && !(b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0));
  if (parts.length === 0) return [0, 0, 1, 1];
  return [
    Math.min(...parts.map((b) => b[0])) - PADDING,
    Math.min(...parts.map((b) => b[1])) - PADDING,
    Math.max(...parts.map((b) => b[2])) + PADDING,
    Math.max(...parts.map((b) => b[3])) + PADDING,
  ];
}

/**
 * The lesson's pages stacked top to bottom (left-aligned, 80 px apart): every stroke and shape that is
 * visible at the lesson's end on these pages, earlier lessons' content included, with the matrix it has then.
 * `points` is the board's points.bin content as Int32 pairs.
 */
export function renderLessonSvg(data: BoardData, points: Int32Array, lesson: LessonRef): string {
  const end = lesson.end;
  const boxes = lesson.pages.map((p) => pageBox(data, p));
  const width = Math.max(...boxes.map((b) => b[2] - b[0]), 1);
  let y = 0;
  const body: string[] = [];
  lesson.pages.forEach((pageIndex, n) => {
    const page = data.pages[pageIndex];
    const [bx, by, bx1, by1] = boxes[n]!;
    const h = by1 - by;
    const dx = -bx;
    const dy = y - by;
    if (page !== undefined) {
      const items: Array<{ appear: number; svg: string; order: number }> = [];
      for (const s of visibleAt(data.strokes.filter((o) => o.page === pageIndex), end)) {
        const m = matrixAt(s, end);
        const pts: Pt[] = [];
        for (let i = s.first; i < s.first + s.count; i++) pts.push(apply(m, points[2 * i]! / 10, points[2 * i + 1]! / 10));
        items.push({ appear: s.appear, order: 1, svg: `<path d="${pathData(pts)}" ${paint(s)}/>` });
      }
      for (const s of visibleAt(data.shapes.filter((o) => o.page === pageIndex), end)) {
        const m = matrixAt(s, end);
        const { lines, dashed } = shapeLines(s.type, s.d);
        const d = lines.map((line) => pathData(line.map(([x, yy]) => apply(m, x, yy)))).join("");
        items.push({
          appear: s.appear,
          order: 0,
          svg: `<path d="${d}" ${paint(s)}${dashed ? ' stroke-dasharray="12 8"' : ""}/>`,
        });
      }
      items.sort((a, b) => a.appear - b.appear || a.order - b.order);
      const bg = page.bg.slice(0, 7);
      let g = `<rect x="0" y="${round(y)}" width="${round(width)}" height="${round(h)}" fill="${bg}"/>`;
      if (page.bgImage !== null && page.bgBox !== undefined) {
        const [ix0, iy0, ix1, iy1] = page.bgBox;
        g += `<image href="${page.bgImage}" x="${round(ix0 + dx)}" y="${round(iy0 + dy)}" width="${round(ix1 - ix0)}" height="${round(iy1 - iy0)}" preserveAspectRatio="none"/>`;
      }
      g += `<g transform="translate(${round(dx)} ${round(dy)})" fill="none" stroke-linecap="round" stroke-linejoin="round">${items.map((i) => i.svg).join("")}</g>`;
      body.push(g);
    }
    y += h + PAGE_GAP;
  });
  const total = Math.max(y - PAGE_GAP, 1);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(width)} ${round(total)}">${body.join("")}</svg>\n`;
}
