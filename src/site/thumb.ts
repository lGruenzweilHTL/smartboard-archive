/** Small SVG for the index page: simplified strokes, rounded coordinates, one path per style. */
import type { Point, Rgba, TwbDocument } from "../twb/parse.ts";
import { layoutPages, placePoints, svgHead } from "../twb/svg.ts";

/** Width in CSS pixels the thumbnail is designed for; detail below about half a pixel is dropped. */
const THUMB_WIDTH = 400;

export function toThumbSvg(doc: TwbDocument): string {
  // The full renderer's layout, so the bounds and page positions always match.
  const layout = layoutPages(doc);
  const boardWidth = layout.viewBox[2];

  const tolerance = Math.max(boardWidth, 1) / THUMB_WIDTH / 2;
  const styles = new Map<string, string[]>();
  for (const page of layout.pages) {
    for (const stroke of page.strokes) {
      if (stroke.points.length === 0) continue;
      const key = styleOf(stroke.color, stroke.width);
      const list = styles.get(key) ?? [];
      list.push(pathData(simplify(placePoints(stroke.points, page.offset), tolerance)));
      styles.set(key, list);
    }
  }
  const paths = [...styles].map(([style, d]) => `<path d="${d.join("")}" ${style}/>`);
  return `${svgHead(layout)}<g fill="none" stroke-linecap="round" stroke-linejoin="round">${paths.join("")}</g></svg>`;
}

/** Ramer–Douglas–Peucker: keeps the points that deviate more than `tolerance` from the simplified line. */
export function simplify(points: readonly Point[], tolerance: number): Point[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  const tol2 = tolerance * tolerance;
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxDist = -1;
    let index = first;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistance2(points[i]!, points[first]!, points[last]!);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > tol2) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

function segmentDistance2([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const ex = ax + t * dx - px;
  const ey = ay + t * dy - py;
  return ex * ex + ey * ey;
}

/** Integer coordinates, relative moves after the first point; zero-length moves are dropped. */
function pathData(points: Point[]): string {
  const [first, ...rest] = points;
  if (first === undefined) return "";
  let x = Math.round(first[0]);
  let y = Math.round(first[1]);
  let d = `M${x} ${y}`;
  let segments = 0;
  for (const [px, py] of rest) {
    const nx = Math.round(px);
    const ny = Math.round(py);
    if (nx === x && ny === y) continue;
    d += `${segments === 0 ? "l" : " "}${nx - x} ${ny - y}`;
    segments++;
    x = nx;
    y = ny;
  }
  // A stroke that collapses to one point renders as a dot through the round cap.
  return segments === 0 ? `${d}l0 0` : d;
}

function styleOf(color: Rgba, width: number): string {
  const hex = "#" + [color.r, color.g, color.b].map((v) => v.toString(16).padStart(2, "0")).join("");
  const opacity = color.a < 255 ? ` stroke-opacity="${Math.round((color.a / 255) * 1000) / 1000}"` : "";
  return `stroke="${hex}" stroke-width="${Math.round(width * 100) / 100}"${opacity}`;
}
