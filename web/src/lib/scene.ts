// Canvas rendering of one board: strokes, shapes, page background. Pure drawing, no UI state.
import type { Affine, BoardData, Bbox, ObjectLife, ShapeData, StrokeData } from "$model/data.ts";
import { matrixAt, visibleAt } from "$model/timeline.ts";

export interface View {
  /** Screen px per page px. */
  k: number;
  /** Screen position of page origin, CSS px. */
  x: number;
  y: number;
}

export interface DrawOptions {
  /** Objects with `appear` before this are drawn faded (if `fade` > 0 means alpha factor applied). */
  lessonStart: number;
  dim: boolean;
}

const DIM_ALPHA = 0.28;

export class Scene {
  readonly board: BoardData;
  private points: Int32Array;
  private strokesByPage: StrokeData[][] = [];
  private shapesByPage: ShapeData[][] = [];
  private paths = new WeakMap<StrokeData, Path2D>();
  private images = new Map<string, HTMLImageElement>();
  private imageBase: string;
  onImage: () => void = () => {};

  constructor(board: BoardData, points: Int32Array, imageBase: string) {
    this.board = board;
    this.points = points;
    this.imageBase = imageBase;
    for (let i = 0; i < board.pages.length; i++) {
      this.strokesByPage.push([]);
      this.shapesByPage.push([]);
    }
    for (const s of board.strokes) this.strokesByPage[s.page]?.push(s);
    for (const s of board.shapes) this.shapesByPage[s.page]?.push(s);
  }

  /** Page-coordinate bounds of what the lesson shows on a page: objects drawn up to `end`, else the page's own bounds. */
  boundsFor(page: number, end: number): Bbox {
    let b: Bbox | null = null;
    for (const o of [...(this.strokesByPage[page] ?? []), ...(this.shapesByPage[page] ?? [])]) {
      if (o.appear > end) continue;
      b = b ? [Math.min(b[0], o.bbox[0]), Math.min(b[1], o.bbox[1]), Math.max(b[2], o.bbox[2]), Math.max(b[3], o.bbox[3])] : [...o.bbox];
    }
    const own = this.board.pages[page]?.bounds;
    const ok = (x: Bbox | null | undefined): x is Bbox => !!x && x[2] - x[0] > 1 && x[3] - x[1] > 1;
    return ok(b) ? b : ok(own) ? own : [0, 0, 1920, 1080];
  }

  private strokePath(s: StrokeData): Path2D {
    let path = this.paths.get(s);
    if (path) return path;
    path = new Path2D();
    const p = this.points;
    const i0 = s.first * 2;
    const n = s.count;
    if (n > 0) {
      let px = p[i0]! / 10;
      let py = p[i0 + 1]! / 10;
      path.moveTo(px, py);
      if (n === 1) path.lineTo(px + 0.01, py);
      for (let i = 1; i < n; i++) {
        const x = p[i0 + i * 2]! / 10;
        const y = p[i0 + i * 2 + 1]! / 10;
        if (i === n - 1) path.lineTo(x, y);
        else {
          // Quadratic through midpoints: smooths the polyline without moving it far.
          path.quadraticCurveTo(x, y, (x + p[i0 + i * 2 + 2]! / 10) / 2, (y + p[i0 + i * 2 + 3]! / 10) / 2);
        }
        px = x;
        py = y;
      }
    }
    this.paths.set(s, path);
    return path;
  }

  private image(name: string): HTMLImageElement | null {
    let img = this.images.get(name);
    if (!img) {
      img = new Image();
      img.onload = () => this.onImage();
      img.src = this.imageBase + encodeURIComponent(name);
      this.images.set(name, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** Draws the state of `page` at `time` into a context whose transform maps CSS px (dpr already applied). */
  draw(ctx: CanvasRenderingContext2D, width: number, height: number, view: View, page: number, time: number, opt: DrawOptions) {
    const pg = this.board.pages[page];
    ctx.save();
    ctx.fillStyle = pg?.bg ?? "#ffffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.translate(view.x, view.y);
    ctx.scale(view.k, view.k);
    if (pg?.bgImage) {
      const img = this.image(pg.bgImage);
      if (img) {
        const b = pg.bgBox;
        if (b) ctx.drawImage(img, b[0], b[1], b[2] - b[0], b[3] - b[1]);
        else ctx.drawImage(img, 0, 0);
      }
    }
    // Visible page rectangle for culling.
    const vx0 = -view.x / view.k;
    const vy0 = -view.y / view.k;
    const vx1 = (width - view.x) / view.k;
    const vy1 = (height - view.y) / view.k;
    const outside = (o: ObjectLife) => {
      if (o.moves.length > 0) return false;
      const pad = o.width;
      return o.bbox[2] + pad < vx0 || o.bbox[0] - pad > vx1 || o.bbox[3] + pad < vy0 || o.bbox[1] - pad > vy1;
    };
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Strokes and shapes interleave by appear time, as they were drawn.
    const strokes = visibleAt(this.strokesByPage[page] ?? [], time);
    const shapes = visibleAt(this.shapesByPage[page] ?? [], time);
    let si = 0;
    for (const stroke of strokes) {
      while (si < shapes.length && shapes[si]!.appear <= stroke.appear) this.drawShape(ctx, shapes[si++]!, time, opt, outside);
      if (outside(stroke)) continue;
      const m = matrixAt(stroke, time);
      ctx.save();
      ctx.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
      ctx.globalAlpha = opt.dim && stroke.appear < opt.lessonStart ? DIM_ALPHA : 1;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width / scaleOf(m);
      ctx.stroke(this.strokePath(stroke));
      ctx.restore();
    }
    while (si < shapes.length) this.drawShape(ctx, shapes[si++]!, time, opt, outside);
    ctx.restore();
  }

  private drawShape(ctx: CanvasRenderingContext2D, s: ShapeData, time: number, opt: DrawOptions, outside: (o: ObjectLife) => boolean) {
    if (outside(s)) return;
    const m = matrixAt(s, time);
    ctx.save();
    ctx.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
    ctx.globalAlpha = opt.dim && s.appear < opt.lessonStart ? DIM_ALPHA : 1;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width / scaleOf(m);
    const [x1 = 0, y1 = 0, x0 = 0, y0 = 0] = s.d;
    if (s.type === "ShapeCylinder") {
      const rx = Math.abs(x1 - x0) / 2;
      const ry = Math.abs(x1 - x0) / 8;
      const cx = (x0 + x1) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, y0, rx, ry, 0, 0, Math.PI * 2);
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0, y1);
      ctx.moveTo(x1, y0);
      ctx.lineTo(x1, y1);
      ctx.moveTo(x1, y1);
      ctx.ellipse(cx, y1, rx, ry, 0, 0, Math.PI);
      ctx.stroke();
    } else {
      // Unknown type: dashed bounding rectangle of its corner points.
      ctx.setLineDash([12 / scaleOf(m), 8 / scaleOf(m)]);
      ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    ctx.restore();
  }

  /** End state of one page as a PNG, scaled down to at most `maxSide` px on the long side. */
  async renderPng(page: number, time: number, end: number, maxSide = 4096): Promise<Blob> {
    const pad = 40;
    const b = this.boundsFor(page, end);
    const w = b[2] - b[0] + pad * 2;
    const h = b[3] - b[1] + pad * 2;
    const k = Math.min(1, maxSide / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    const ctx = canvas.getContext("2d")!;
    const pg = this.board.pages[page];
    if (pg?.bgImage) await this.waitForImage(pg.bgImage);
    this.draw(ctx, canvas.width, canvas.height, { k, x: (pad - b[0]) * k, y: (pad - b[1]) * k }, page, time, { lessonStart: 0, dim: false });
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG konnte nicht erzeugt werden."))), "image/png"));
  }

  private waitForImage(name: string): Promise<void> {
    if (this.image(name)) return Promise.resolve();
    return new Promise((resolve) => {
      const img = this.images.get(name)!;
      img.addEventListener("load", () => resolve(), { once: true });
      img.addEventListener("error", () => resolve(), { once: true });
    });
  }
}

function scaleOf(m: Affine): number {
  const s = Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3]));
  return s > 1e-6 ? s : 1;
}
