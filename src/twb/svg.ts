import type { Point, Rgba, TwbDocument, TwbStroke } from "./parse.ts";

const PADDING = 40;
/** Space between stacked pages, in board pixels. */
const PAGE_GAP = 80;

/** x, y, width, height. */
export type Box = [number, number, number, number];

export interface PageLayout {
  background: Rgba;
  /** Where the page sits in the stacked drawing. */
  rect: Box;
  /** The page's visible strokes, in drawing order, in the page's own coordinates. */
  strokes: TwbStroke[];
  /** Add to a stroke's points to place them in the stacked drawing. */
  offset: Point;
}

export interface Layout {
  viewBox: Box;
  pages: PageLayout[];
}

/**
 * Places the pages that have visible strokes top to bottom, left-aligned, with a gap between them.
 * Every page has its own coordinate space, so each is moved below the one before.
 * A single page keeps its own coordinates. A board with no visible strokes is one empty page.
 */
export function layoutPages(doc: TwbDocument): Layout {
  const byPage = doc.pages.map(() => [] as TwbStroke[]);
  for (const stroke of doc.strokes) {
    if (!stroke.deleted) byPage[stroke.page]!.push(stroke);
  }
  const shown = doc.pages
    .map((page, n) => ({ background: page.background, strokes: byPage[n]! }))
    .filter((page) => page.strokes.length > 0);
  if (shown.length === 0) {
    const viewBox: Box = [0, 0, 1, 1];
    return { viewBox, pages: [{ background: doc.background, rect: viewBox, strokes: [], offset: [0, 0] }] };
  }

  const bounds = shown.map((page) => boundsOf(page.strokes.flatMap((s) => s.points)));
  const [left, top] = bounds[0]!;
  const width = Math.max(...bounds.map((b) => b[2]));
  let y = top;
  const pages = shown.map((page, n) => {
    const [bx, by, , bh] = bounds[n]!;
    const placed: PageLayout = {
      ...page,
      rect: [left, y, width, bh],
      offset: [round(left - bx), round(y - by)],
    };
    y = round(y + bh + PAGE_GAP);
    return placed;
  });
  return { viewBox: [left, top, width, round(y - PAGE_GAP - top)], pages };
}

/** `<svg>` start tag plus one background `<rect>` per page, shared by the full render and the thumbnail. */
export function svgHead({ viewBox, pages }: Layout): string {
  const rects = pages.map(({ rect: [x, y, w, h], background }) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${hex(background)}"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.join(" ")}">${rects.join("")}`;
}

/** Moves points by a page's offset; returns the same array when there is nothing to move. */
export function placePoints(points: readonly Point[], [dx, dy]: Point): readonly Point[] {
  if (dx === 0 && dy === 0) return points;
  return points.map(([x, y]) => [x + dx, y + dy] as const);
}

/**
 * Renders a parsed board as a standalone SVG string. Deleted strokes are left out.
 * Several pages are stacked top to bottom, each on its own background.
 */
export function toSvg(doc: TwbDocument): string {
  const layout = layoutPages(doc);
  const paths = layout.pages.flatMap((page) =>
    page.strokes.map((s) => {
      const opacity = s.color.a < 255 ? ` stroke-opacity="${round(s.color.a / 255, 3)}"` : "";
      return (
        `<path d="${pathData(placePoints(s.points, page.offset))}" stroke="${hex(s.color)}" stroke-width="${round(s.width)}"` +
        `${opacity} data-t="${s.createdAt.getTime()}"/>`
      );
    }),
  );

  return (
    svgHead(layout) +
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${paths.join("")}</g>` +
    `</svg>`
  );
}

function boundsOf(points: readonly Point[]): Box {
  if (points.length === 0) return [0, 0, 1, 1];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [
    round(minX - PADDING),
    round(minY - PADDING),
    round(maxX - minX + 2 * PADDING),
    round(maxY - minY + 2 * PADDING),
  ];
}

function pathData(points: readonly Point[]): string {
  const [first, ...rest] = points;
  if (first === undefined) return "";
  const start = `M${round(first[0])} ${round(first[1])}`;
  // A zero-length segment with a round cap renders as a dot.
  if (rest.length === 0) return `${start}l0 0`;
  return start + rest.map(([x, y]) => `L${round(x)} ${round(y)}`).join("");
}

function hex({ r, g, b }: Rgba): string {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function round(n: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}
