import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTwb, type TwbDocument } from "../src/twb/parse.ts";
import { toSvg } from "../src/twb/svg.ts";
import { readSample } from "./helpers.ts";

const sample = (name: string): TwbDocument =>
  parseTwb(readSample(new URL(`../iwbWhiteBoard/twb/${name}.twb`, import.meta.url)));

test("1a: three strokes, no warnings", () => {
  const doc = sample("1a");
  assert.deepEqual(doc.strokes.map((s) => s.points.length), [67, 70, 93]);
  assert.deepEqual(doc.warnings, []);
  assert.deepEqual(doc.shapes, []);
});

test("1b: the cut stroke became pieces of 36 and 30 points, contiguous runs of 1a's stroke 2", () => {
  const original = sample("1a").strokes[1]!;
  const pieces = sample("1b").strokes.slice(1);
  assert.deepEqual(pieces.map((s) => s.points.length), [36, 30]);
  for (const piece of pieces) {
    assert.equal(piece.createdAt.getTime(), original.createdAt.getTime());
    const at = [...original.local].findIndex(
      (_, k) => k % 2 === 0 && original.local[k] === piece.local[0] && original.local[k + 1] === piece.local[1],
    );
    assert.ok(at >= 0);
    assert.deepEqual([...piece.local], [...original.local.subarray(at, at + piece.local.length)]);
  }
  assert.deepEqual(sample("1b").warnings, []);
});

test("2: stroke 0 was moved then rotated; its current matrix is the third history entry", () => {
  const doc = sample("2");
  const s = doc.strokes[0]!;
  assert.equal(s.history.length, 3);
  assert.deepEqual(s.matrix, s.history[2]);
  assert.ok(Math.abs(s.matrix[1]!) > 0.9, "rotated by about 88 degrees");
  assert.deepEqual(doc.warnings, []);
});

test("3: one cylinder with a sane world bounding box", () => {
  const doc = sample("3");
  assert.deepEqual(doc.warnings, []);
  assert.equal(doc.shapes.length, 1);
  const shape = doc.shapes[0]!;
  assert.equal(shape.type, "ShapeCylinder");
  assert.equal(shape.params.length, 5);
  assert.equal(shape.color.r, 0xf6);
  assert.equal(shape.width, 18);
  const pts = shape.outline.flat();
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  // Local x 797.7..1345.0, y 267.4..1114.7 (+ ellipse), moved by scale 0.9697 and (64.9, 246.7).
  assert.ok(Math.min(...xs) > 830 && Math.min(...xs) < 845);
  assert.ok(Math.max(...xs) > 1360 && Math.max(...xs) < 1375);
  assert.ok(Math.min(...ys) > 430 && Math.max(...ys) < 1400);
  assert.match(toSvg(doc), /data-shape="ShapeCylinder"/);
});

test("6b: three pages with one stroke each", () => {
  const doc = sample("6b");
  assert.equal(doc.pages.length, 3);
  assert.deepEqual(doc.strokes.map((s) => s.page), [0, 1, 2]);
  assert.deepEqual(doc.warnings, []);
});

test("6a and 6c parse identically", () => {
  assert.deepEqual(sample("6a"), sample("6c"));
});

test("imgundo: page 0 carries the 200370-byte PNG background", () => {
  const image = sample("imgundo").pages[0]!.backgroundImage!;
  assert.equal(image.length, 200370);
  assert.deepEqual([...image.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const svg = toSvg(sample("imgundo"), { backgroundImageHref: () => "bg-0.png" });
  assert.match(svg, /<image href="bg-0.png"/);
});

test("multipage and the big sample parse without warnings, shapes or images", () => {
  for (const name of ["multipage", "TpvBoard_2026_12_04_10_44_07"]) {
    const doc = sample(name);
    assert.deepEqual(doc.warnings, []);
    assert.deepEqual(doc.shapes, []);
    assert.ok(doc.pages.every((p) => p.backgroundImage === null));
  }
});
