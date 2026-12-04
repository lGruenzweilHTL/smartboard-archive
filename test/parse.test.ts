import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTwb, TwbFormatError } from "../src/twb/parse.ts";
import { buildTwb, readSample } from "./helpers.ts";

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

test("warns when the file holds more than one page", () => {
  const doc = parseTwb(
    buildTwb([{ points: [[0, 0]] }], {
      j: [{ b: -1 }, { b: -1 }],
      m: [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, 1, 0, 0, 0, 1]],
    }),
  );
  assert.deepEqual(doc.warnings, ["2 pages in 'j'; only page 1 is rendered", "2 viewports in 'm'; only page 1 is rendered"]);
});
