import type { Point, Rgba, TwbDocument } from "./parse.ts";

const PADDING = 40;

/** Renders a parsed board as a standalone SVG string. Deleted strokes are left out. */
export function toSvg(doc: TwbDocument): string {
  const strokes = doc.strokes.filter((s) => !s.deleted);
  const viewBox = boundsOf(strokes.flatMap((s) => s.points));

  const paths = strokes.map((s) => {
    const opacity = s.color.a < 255 ? ` stroke-opacity="${round(s.color.a / 255, 3)}"` : "";
    return (
      `<path d="${pathData(s.points)}" stroke="${hex(s.color)}" stroke-width="${round(s.width)}"` +
      `${opacity} data-t="${s.createdAt.getTime()}"/>`
    );
  });

  const [x, y, w, h] = viewBox;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}">` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${hex(doc.background)}"/>` +
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${paths.join("")}</g>` +
    `</svg>`
  );
}

function boundsOf(points: Point[]): [number, number, number, number] {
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

function pathData(points: Point[]): string {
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
