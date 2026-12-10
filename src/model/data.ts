/**
 * Shapes of the data files the builder writes to `site/data/` and the web app reads.
 * Source of truth: "Build pipeline" in docs/archive-spec.md. Types only: no Node or DOM imports.
 *
 * Times are Unix epoch milliseconds. Coordinates are board pixels unless noted.
 */

/** 2D affine part of an Android 3x3 matrix: [scaleX, skewX, transX, skewY, scaleY, transY]. */
export type Affine = [a: number, b: number, c: number, d: number, e: number, f: number];

export type Bbox = [x0: number, y0: number, x1: number, y1: number];

/** A matrix change that showed up in a save after the object's first one. Approximate by nature. */
export interface Move {
  /** Save time of the save where the new matrix first shows. */
  at: number;
  m: Affine;
}

/** Fields every drawn object (stroke or shape) shares. */
export interface ObjectLife {
  /** Index into `BoardData.pages`. */
  page: number;
  /** `#rrggbbaa`. */
  color: string;
  width: number;
  /** When it first shows: its creation time, or for a piece of a split stroke the save time of the split. */
  appear: number;
  /** When it vanished (erased, or replaced by its pieces); null while still on the board. */
  vanish: number | null;
  /** True if `appear` or `vanish` was inferred from save times. */
  approx: boolean;
  /** Matrix from the object's local coordinates to page coordinates, as first seen. */
  m: Affine;
  /** Later matrices, oldest first. The newest one at or before time t applies. */
  moves: Move[];
  /** Page-coordinate bounding box of the newest state. */
  bbox: Bbox;
}

export interface StrokeData extends ObjectLife {
  /** Index of the stroke's first point in `points.bin`. */
  first: number;
  /** Number of points. */
  count: number;
}

export interface ShapeData extends ObjectLife {
  /** App shape type, e.g. `ShapeCylinder`. */
  type: string;
  /** Shape parameters in local coordinates: `[x1, y1, x0, y0]` (file's `d` without its first value). */
  d: number[];
}

export interface PageData {
  /** `#rrggbbaa` page colour. */
  bg: string;
  /** File name of the background image next to `board.json`, e.g. `bg-0.png`; null without one. */
  bgImage: string | null;
  /** Page-coordinate bounds of everything ever drawn on the page. */
  bounds: Bbox;
  /**
   * Where the background image goes, in page coordinates (the area that was on screen when the file was saved).
   * Present with `bgImage`; written by the builder from the file's viewport.
   */
  bgBox?: Bbox;
}

export interface SaveData {
  id: string;
  /** Typed name; null for a default `TpvBoard_…` name. */
  title: string | null;
  at: number;
  /** File name of the `.twb` next to `board.json`. */
  twb: string;
}

export interface LessonRef {
  id: string;
  start: number;
  /** Later of the last stroke and the last save of the lesson (so erasing and moving are included). */
  end: number;
  /** Creation time of the last stroke; the drawing span is start..lastStroke. */
  lastStroke?: number;
  /** Page indices shown for the lesson. */
  pages: number[];
}

/**
 * `site/data/<class>/boards/<boardId>/board.json`.
 * Points live in `points.bin` next to it: per point two little-endian Int32 values (x, y) in 0.1 local pixels,
 * in stroke-table order; a stroke's points are `first .. first + count - 1`. Apply the stroke's matrix to get page coordinates.
 */
export interface BoardData {
  pages: PageData[];
  /** Sorted by `appear`. */
  strokes: StrokeData[];
  shapes: ShapeData[];
  /** Oldest first. */
  saves: SaveData[];
  /** Oldest first. */
  lessons: LessonRef[];
  /** Pause ends (pauses longer than the chapter gap), ascending. */
  chapters: number[];
}

/** One entry of `site/data/<class>/index.json` (an array, newest lesson first). */
export interface LessonEntry {
  id: string;
  board: string;
  title: string | null;
  start: number;
  /** Later of the last stroke and the last save of the lesson (so erasing and moving are included). */
  end: number;
  /** Creation time of the last stroke; the drawing span is start..lastStroke. */
  lastStroke: number;
  /** Strokes and shapes drawn in this lesson. */
  strokes: number;
  pages: number[];
  approx: boolean;
  warnings: string[];
}

/** `site/data/classes.json`. */
export interface ClassEntry {
  id: string;
  /** Newest lesson of the class, for the class picker; null if it has none. */
  newest: { lesson: string; board: string; start: number; title: string | null } | null;
  lessons: number;
}
