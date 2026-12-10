import type { InSave, InStroke, InPage, InShape } from "../src/model/input.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/model/settings.ts";

export const MIN = 60_000;
/** 2026-12-04 09:00 UTC = 10:00 Vienna. */
export const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
export const ID_MATRIX = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const BLACK = { r: 0, g: 0, b: 0, a: 255 };

export const settings = (o: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...o });

/** Stroke created at `t` ms; `seed` makes its points unique. */
export function stroke(t: number, o: { page?: number; seed?: number; pts?: number[]; m?: number[]; width?: number } = {}): InStroke {
  const seed = o.seed ?? t % 100_000;
  return {
    page: o.page ?? 0,
    color: BLACK,
    width: o.width ?? 5,
    createdAt: t,
    local: Int32Array.from(o.pts ?? [seed, seed * 2, seed + 10, seed * 2 + 10, seed + 20, seed * 2 + 5]),
    matrix: o.m ?? ID_MATRIX,
  };
}

export function shape(t: number, o: { page?: number; m?: number[] } = {}): InShape {
  return {
    type: "ShapeCylinder",
    params: [1, 10, 10, 50, 50],
    color: BLACK,
    width: 3,
    page: o.page ?? 0,
    createdAt: t,
    matrix: o.m ?? ID_MATRIX,
    bbox: [10, 10, 50, 50],
  };
}

export const page = (hasBackgroundImage = false): InPage => ({ color: { r: 50, g: 58, b: 61, a: 255 }, hasBackgroundImage });

export function save(id: string, at: number, strokes: InStroke[], o: { title?: string | null; pages?: number; shapes?: InShape[] } = {}): InSave {
  return {
    id,
    title: o.title ?? null,
    at,
    pages: Array.from({ length: o.pages ?? 1 }, () => page()),
    strokes,
    shapes: o.shapes ?? [],
  };
}

/** n strokes at start, start+step, … on `page`. */
export function run(start: number, n: number, step = 10_000, page = 0): InStroke[] {
  return Array.from({ length: n }, (_, i) => stroke(start + i * step, { page }));
}
