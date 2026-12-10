import type { Matrix, Point, Rgba, TwbDocument, TwbShape, TwbStroke } from "./parse.ts";

const PADDING = 40;
/** Space between stacked pages, in board pixels. */
const PAGE_GAP = 80;
/** Size of the board's screen in pixels; a viewport matrix maps world to this screen. */
const SCREEN_WIDTH = 3840;
const SCREEN_HEIGHT = 2160;

/** x, y, width, height. */
export type Box = [number, number, number, number];

export interface PageLayout {
  background: Rgba;
  /** Where the page sits in the stacked drawing. */
  rect: Box;
  /** The page's visible strokes, in drawing order, in the page's own coordinates. */
  strokes: TwbStroke[];
  /** The page's shapes, in the page's own coordinates. */
  shapes: TwbShape[];
  /** Where the page's background image goes (its visible screen area, page coordinates), when one is placed. */
  image?: { box: Box; href: string };
  /** Add to a stroke's points to place them in the stacked drawing. */
  offset: Point;
}

export interface RenderOptions {
  /** Link to the background image of a page (0-based); undefined draws the page colour only. */
  backgroundImageHref?: (page: number) => string | undefined;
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
export function layoutPages(doc: TwbDocument, options: RenderOptions = {}): Layout {
  const byPage = doc.pages.map(() => [] as TwbStroke[]);
  for (const stroke of doc.strokes) {
    if (!stroke.deleted) byPage[stroke.page]!.push(stroke);
  }
  const shapesByPage = doc.pages.map(() => [] as TwbShape[]);
  for (const shape of doc.shapes ?? []) shapesByPage[shape.page]!.push(shape);

  const shown = doc.pages
    .map((page, n) => {
      const href = options.backgroundImageHref?.(n);
      const box = href === undefined ? undefined : screenArea(page.viewport);
      return {
        background: page.background,
        strokes: byPage[n]!,
        shapes: shapesByPage[n]!,
        ...(box === undefined || href === undefined ? {} : { image: { box, href } }),
      };
    })
    .filter((page) => page.strokes.length > 0 || page.shapes.length > 0 || page.image !== undefined);
  if (shown.length === 0) {
    const viewBox: Box = [0, 0, 1, 1];
    return {
      viewBox,
      pages: [{ background: doc.background, rect: viewBox, strokes: [], shapes: [], offset: [0, 0] }],
    };
  }

  const bounds = shown.map((page) =>
    boundsOf([
      ...page.strokes.flatMap((s) => s.points),
      ...page.shapes.flatMap((s) => s.outline.flat()),
      ...(page.image ? boxCorners(page.image.box) : []),
    ]),
  );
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

/** The part of the page's canvas that was on screen: the viewport's inverse applied to the screen rectangle. */
export function screenArea(m: Matrix): Box {
  const det = m[0]! * m[4]! - m[1]! * m[3]!;
  const corners: Point[] =
    det === 0
      ? boxCorners([0, 0, SCREEN_WIDTH, SCREEN_HEIGHT])
      : ([[0, 0], [SCREEN_WIDTH, 0], [0, SCREEN_HEIGHT], [SCREEN_WIDTH, SCREEN_HEIGHT]] as const).map(([sx, sy]) => {
          const dx = sx - m[2]!;
          const dy = sy - m[5]!;
          return [(m[4]! * dx - m[1]! * dy) / det, (m[0]! * dy - m[3]! * dx) / det] as Point;
        });
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return [round(x), round(y), round(Math.max(...xs) - x), round(Math.max(...ys) - y)];
}

function boxCorners([x, y, w, h]: Box): Point[] {
  return [[x, y], [x + w, y], [x, y + h], [x + w, y + h]];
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
export function toSvg(doc: TwbDocument, options: RenderOptions = {}): string {
  const layout = layoutPages(doc, options);
  const images = layout.pages.flatMap((page) => {
    if (!page.image) return [];
    const [bx, by, bw, bh] = page.image.box;
    const x = round(bx + page.offset[0]);
    const y = round(by + page.offset[1]);
    return [`<image href="${escapeAttr(page.image.href)}" x="${x}" y="${y}" width="${bw}" height="${bh}" preserveAspectRatio="none"/>`];
  });
  const paths = layout.pages.flatMap((page) => {
    // Shapes and strokes in creation order; a shape comes before a stroke drawn at the same moment or later.
    const shapes = [...page.shapes].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const out: string[] = [];
    const flushShapes = (until: number) => {
      while (shapes.length > 0 && shapes[0]!.createdAt.getTime() < until) {
        out.push(shapePath(shapes.shift()!, page.offset));
      }
    };
    for (const s of page.strokes) {
      flushShapes(s.createdAt.getTime());
      const opacity = s.color.a < 255 ? ` stroke-opacity="${round(s.color.a / 255, 3)}"` : "";
      out.push(
        `<path d="${pathData(placePoints(s.points, page.offset))}" stroke="${hex(s.color)}" stroke-width="${round(s.width)}"` +
          `${opacity} data-t="${s.createdAt.getTime()}"/>`,
      );
    }
    flushShapes(Infinity);
    return out;
  });

  return (
    svgHead(layout) +
    images.join("") +
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${paths.join("")}</g>` +
    `</svg>`
  );
}

function shapePath(shape: TwbShape, offset: Point): string {
  const d = shape.outline.map((line) => pathData(placePoints(line, offset))).join("");
  const opacity = shape.color.a < 255 ? ` stroke-opacity="${round(shape.color.a / 255, 3)}"` : "";
  return (
    `<path d="${d}" stroke="${hex(shape.color)}" stroke-width="${round(shape.width)}"` +
    `${opacity} data-t="${shape.createdAt.getTime()}" data-shape="${escapeAttr(shape.type)}"/>`
  );
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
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
