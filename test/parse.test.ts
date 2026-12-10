import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTwb, TwbFormatError } from "../src/twb/parse.ts";
import { buildTwb, MULTIPAGE_PATH, readSample } from "./helpers.ts";

test("sample: reads all strokes and points", () => {
  const doc = parseTwb(readSample());
  assert.equal(doc.strokes.length, 1154);
  const points = doc.strokes.reduce((sum, s) => sum + s.points.length, 0);
  assert.equal(points, 40365);
});

test("sample: first stroke has colour, width, time and world coordinates", () => {
  const first = parseTwb(readSample()).strokes[0]!;
  assert.deepEqual(first.color, { r: 0, g: 0, b: 0, a: 255 });
  assert.equal(first.width, 5);
  assert.equal(first.createdAt.toISOString(), "2026-12-04T09:20:52.549Z");
  assert.deepEqual(first.points[0], [157.1, 1046.5]);
  assert.equal(first.deleted, false);
});

test("sample: background colour and thumbnail", () => {
  const doc = parseTwb(readSample());
  assert.deepEqual(doc.background, { r: 0x53, g: 0x6d, b: 0x79, a: 255 });
  assert.equal(doc.thumbnail.length, 7201);
  assert.deepEqual([...doc.thumbnail.subarray(1, 4)], [0x50, 0x4e, 0x47]); // "PNG"
});

test("sample: no unsupported content", () => {
  assert.deepEqual(parseTwb(readSample()).warnings, []);
});

test("applies the stroke matrix to get world coordinates", () => {
  const bytes = buildTwb([
    { points: [[100, 200]], matrix: [2, 0, 10, 0, 3, -5, 0, 0, 1] },
  ]);
  // x = 2 * 10.0 + 10, y = 3 * 20.0 - 5
  assert.deepEqual(parseTwb(bytes).strokes[0]!.points, [[30, 55]]);
});

test("reads points just past the left or top screen edge as negative", () => {
  const bytes = buildTwb([{ points: [[65535, 65534], [38400, 21600]] }]);
  assert.deepEqual(parseTwb(bytes).strokes[0]!.points, [[-0.1, -0.2], [3840, 2160]]);
});

test("decodes ARGB colour with alpha", () => {
  const bytes = buildTwb([{ points: [[0, 0]], color: 0x80ec5a98 | 0 }]);
  assert.deepEqual(parseTwb(bytes).strokes[0]!.color, { r: 0xec, g: 0x5a, b: 0x98, a: 0x80 });
});

test("keeps the deleted flag", () => {
  const bytes = buildTwb([{ points: [[0, 0]], deleted: true }]);
  assert.equal(parseTwb(bytes).strokes[0]!.deleted, true);
});

test("warns about sections it cannot render yet", () => {
  const bytes = buildTwb([{ points: [[0, 0]] }], { i: [{ any: 1 }, { any: 2 }], p: [{}] });
  assert.deepEqual(parseTwb(bytes).warnings, [
    "2 unsupported item(s) in section 'i'",
    "1 unsupported item(s) in section 'p'",
  ]);
});

test("rejects a truncated file", () => {
  const bytes = readSample().subarray(0, 200_000);
  assert.throws(() => parseTwb(bytes), /truncated/);
});

test("rejects a file that is not a .twb", () => {
  const bytes = new TextEncoder().encode("%PDF-1.4 not a whiteboard file at all");
  assert.throws(() => parseTwb(bytes), TwbFormatError);
});

test("rejects a stroke that points outside the point blob", () => {
  const bytes = buildTwb([{ points: [[0, 0]], declaredLength: 4000 }]);
  assert.throws(() => parseTwb(bytes), /r\[0\] points .* is outside/);
});

const MOVED = [
  { d: false, m: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
  { d: false, m: [1, 0, 7, 0, 1, 9, 0, 0, 1] },
];

test("uses the transform the object list names, without a warning for a history", () => {
  const doc = parseTwb(buildTwb([{ points: [[0, 0]], transforms: MOVED, current: 0 }]));
  assert.deepEqual(doc.strokes[0]!.points, [[0, 0]]);
  assert.deepEqual(doc.strokes[0]!.matrix, MOVED[0]!.m);
  assert.deepEqual(doc.strokes[0]!.history, [MOVED[0]!.m, MOVED[1]!.m]);
  assert.deepEqual(doc.warnings, []);
  const last = parseTwb(buildTwb([{ points: [[0, 0]], transforms: MOVED }]));
  assert.deepEqual(last.strokes[0]!.points, [[7, 9]]);
});

test("falls back to the last transform with a warning when the object list has no entry or a bad index", () => {
  const missing = parseTwb(buildTwb([{ points: [[0, 0]], transforms: MOVED, current: -1 }]));
  assert.deepEqual(missing.strokes[0]!.points, [[7, 9]]);
  assert.equal(missing.warnings.length, 1);
  assert.match(missing.warnings[0]!, /r\[0\] is not in its page's object list/);
  const range = parseTwb(buildTwb([{ points: [[0, 0]], transforms: MOVED, current: 5 }]));
  assert.deepEqual(range.strokes[0]!.points, [[7, 9]]);
  assert.match(range.warnings[0]!, /r\[0\] current transform 5 is out of range/);
});

test("keeps local points with the negative wrap, the matrix, the history and the index", () => {
  const doc = parseTwb(
    buildTwb([
      { points: [[1, 2]] },
      { points: [[65535, 100], [3, 4]], matrix: [2, 0, 1, 0, 2, 1, 0, 0, 1] },
    ]),
  );
  const s = doc.strokes[1]!;
  assert.deepEqual([...s.local], [-1, 100, 3, 4]);
  assert.deepEqual(s.matrix, [2, 0, 1, 0, 2, 1, 0, 0, 1]);
  assert.equal(s.history.length, 1);
  assert.deepEqual([doc.strokes[0]!.index, s.index], [0, 1]);
});

test("applies a rotation in the current matrix", () => {
  const doc = parseTwb(buildTwb([{ points: [[100, 0]], matrix: [0, -1, 0, 1, 0, 0, 0, 0, 1] }]));
  assert.deepEqual(doc.strokes[0]!.points, [[0, 10]]);
});

const CYLINDER = {
  t: "ShapeCylinder",
  d: [56, 200, 300, 100, 100],
  c: -614851,
  k: 18,
  i: 0,
  level: "1152923301492904881",
  s: [{ d: false, m: [1, 0, 10, 0, 1, 0, 0, 0, 1] }],
};

test("reads a shape without an unsupported-item warning", () => {
  const doc = parseTwb(buildTwb([], { s: [CYLINDER], j: [{ b: -1, v: [{ k: false, a: [{ v: 0, i: 3 }] }] }] }));
  assert.equal(doc.shapes.length, 1);
  const shape = doc.shapes[0]!;
  assert.equal(shape.type, "ShapeCylinder");
  assert.deepEqual(shape.params, [56, 200, 300, 100, 100]);
  assert.equal(shape.width, 18);
  assert.equal(shape.index, 0);
  assert.equal(shape.createdAt.getTime(), Number(1152923301492904881n & ((1n << 60n) - 1n)));
  // sides x 100..200 (+10), top ellipse y 100 +- 12.5, bottom front half down to 312.5
  const pts = shape.outline.flat();
  assert.equal(Math.min(...pts.map((p) => p[0])), 110);
  assert.equal(Math.max(...pts.map((p) => p[0])), 210);
  assert.equal(Math.min(...pts.map((p) => p[1])), 87.5);
  assert.equal(Math.max(...pts.map((p) => p[1])), 312.5);
  assert.deepEqual(doc.warnings, []);
});

test("an unknown shape type is a rectangle through the two corners, with a warning", () => {
  const doc = parseTwb(
    buildTwb([], { s: [{ ...CYLINDER, t: "ShapeStar" }], j: [{ b: -1, v: [{ k: false, a: [{ v: 0, i: 3 }] }] }] }),
  );
  assert.deepEqual(doc.warnings, ["unknown shape type 'ShapeStar'"]);
  assert.deepEqual(doc.shapes[0]!.outline, [[[110, 100], [210, 100], [210, 300], [110, 300], [110, 100]]]);
});

test("rejects a malformed shape with its path", () => {
  assert.throws(() => parseTwb(buildTwb([], { s: [{ ...CYLINDER, d: [1, 2] }] })), /s\[0\]\.d has 2 values/);
  assert.throws(() => parseTwb(buildTwb([], { s: [{ ...CYLINDER, k: "x" }] })), /s\[0\]\.k is not a number/);
  assert.throws(() => parseTwb(buildTwb([], { s: [{ ...CYLINDER, i: 4 }] })), /s\[0\]\.i is 4/);
});

test("reads a background image, and warns about one outside the file", () => {
  const ok = parseTwb(
    buildTwb([{ points: [[0, 0]] }], { j: [{ b: -1, q: 3, w: { bitIndex: 12, bitSize: 8 }, v: [] }] }),
  );
  assert.deepEqual([...ok.pages[0]!.backgroundImage!.subarray(1, 4)], [0x50, 0x4e, 0x47]);
  const bad = parseTwb(
    buildTwb([{ points: [[0, 0]] }], { j: [{ b: -1, q: 3, w: { bitIndex: 12, bitSize: 99999 }, v: [] }] }),
  );
  assert.equal(bad.pages[0]!.backgroundImage, null);
  assert.match(bad.warnings[0]!, /j\[0\]\.w background image .* is outside the file/);
  assert.equal(parseTwb(buildTwb([])).pages[0]!.backgroundImage, null);
});

const TWO_PAGES = {
  j: [{ b: -11309703 }, { b: -1 }],
  m: [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 5, 0, 1, 6, 0, 0, 1]],
};

test("reads every page's background and viewport, without warnings", () => {
  const doc = parseTwb(buildTwb([{ points: [[0, 0]] }], TWO_PAGES));
  assert.equal(doc.pages.length, 2);
  assert.deepEqual(doc.pages[1]!.background, { r: 255, g: 255, b: 255, a: 255 });
  assert.deepEqual(doc.pages[1]!.viewport, [1, 0, 5, 0, 1, 6, 0, 0, 1]);
  assert.deepEqual(doc.warnings, []);
});

test("page 1 stays the document's background, viewport and thumbnail", () => {
  const doc = parseTwb(buildTwb([{ points: [[0, 0]] }], TWO_PAGES));
  assert.deepEqual(doc.background, doc.pages[0]!.background);
  assert.deepEqual(doc.viewport, doc.pages[0]!.viewport);
  assert.deepEqual(doc.thumbnail, doc.pages[0]!.thumbnail);
});

test("assigns each stroke to the page in its 'i'", () => {
  const doc = parseTwb(buildTwb([{ points: [[0, 0]] }, { points: [[0, 0]], page: 1 }], TWO_PAGES));
  assert.deepEqual(doc.strokes.map((s) => s.page), [0, 1]);
});

test("rejects a stroke on a page that does not exist", () => {
  const bytes = buildTwb([{ points: [[0, 0]], page: 2 }], TWO_PAGES);
  assert.throws(() => parseTwb(bytes), /r\[0\]\.i is 2, but the file has 2 page\(s\)/);
});

test("warns when pages and viewports do not match", () => {
  const doc = parseTwb(buildTwb([{ points: [[0, 0]] }], { j: TWO_PAGES.j }));
  assert.deepEqual(doc.warnings, ["2 pages in 'j' but 1 viewport(s) in 'm'"]);
});

test("multi-page sample: two pages, strokes split 4 + 1, one thumbnail each", () => {
  const doc = parseTwb(readSample(MULTIPAGE_PATH));
  assert.equal(doc.pages.length, 2);
  assert.deepEqual(doc.strokes.map((s) => s.page), [0, 0, 0, 0, 1]);
  for (const page of doc.pages) assert.deepEqual([...page.thumbnail.subarray(1, 4)], [0x50, 0x4e, 0x47]);
  assert.deepEqual(doc.warnings, []);
});
