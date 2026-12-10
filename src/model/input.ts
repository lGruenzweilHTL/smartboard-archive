/**
 * Input of the model: what the parser's output is adapted to. Plain data, no Node or DOM types.
 * Times are Unix epoch milliseconds.
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface InStroke {
  page: number;
  color: Rgba;
  width: number;
  createdAt: number;
  /** Interleaved x, y in 0.1 local pixels. */
  local: Int32Array;
  /** Current matrix, Android order (9 numbers); the affine part is the first 6. */
  matrix: ArrayLike<number>;
}

export interface InShape {
  type: string;
  /** The file's `d` array (its first value included). */
  params: number[];
  color: Rgba;
  width: number;
  page: number;
  createdAt: number;
  matrix: ArrayLike<number>;
  /** World (page) bounding box: x0, y0, x1, y1. */
  bbox: [number, number, number, number];
}

export interface InPage {
  color: Rgba;
  hasBackgroundImage: boolean;
}

export interface InSave {
  id: string;
  /** Typed name; null for a default `TpvBoard_…` name. */
  title: string | null;
  /** Save time. */
  at: number;
  pages: InPage[];
  strokes: InStroke[];
  shapes: InShape[];
  /** Parser warnings; they are copied to the lessons made during this save. */
  warnings?: string[];
}
