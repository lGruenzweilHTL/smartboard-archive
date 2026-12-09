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
  const bytes = buildTwb([{ points: [[0, 0]] }], { i: [{ any: 1 }, { any: 2 }], s: [{}] });
  assert.deepEqual(parseTwb(bytes).warnings, [
    "2 unsupported item(s) in section 'i'",
    "1 unsupported item(s) in section 's'",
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

test("uses the last transform when a stroke has several", () => {
  const bytes = buildTwb([
    {
      points: [[0, 0]],
      transforms: [
        { d: false, m: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
        { d: false, m: [1, 0, 7, 0, 1, 9, 0, 0, 1] },
      ],
    },
  ]);
  const doc = parseTwb(bytes);
  assert.deepEqual(doc.strokes[0]!.points, [[7, 9]]);
  assert.deepEqual(doc.warnings, ["r[0] has 2 transform entries; using the last one"]);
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
