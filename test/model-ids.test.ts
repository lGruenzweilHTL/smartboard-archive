import { test } from "node:test";
import assert from "node:assert/strict";
import { localDate, localId, shapeId, strokeId, uniqueId } from "../src/model/ids.ts";

test("stroke id is stable and has the form <ms>-<8 hex>", () => {
  const a = strokeId(1796376052000, Int32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  const b = strokeId(1796376052000, Int32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  assert.equal(a, b);
  assert.match(a, /^1796376052000-[0-9a-f]{8}$/);
});

test("two-finger strokes with equal time get distinct ids", () => {
  const a = strokeId(1000, Int32Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
  const b = strokeId(1000, Int32Array.from([9, 2, 3, 4, 5, 6, 7, 8]));
  assert.notEqual(a, b);
});

test("point count and only the first 4 points matter", () => {
  const base = [1, 2, 3, 4, 5, 6, 7, 8];
  const longer = strokeId(1, Int32Array.from([...base, 9, 10]));
  assert.notEqual(strokeId(1, Int32Array.from(base)), longer);
  assert.equal(strokeId(1, Int32Array.from([...base, 9, 10])), strokeId(1, Int32Array.from([...base, 11, 12])));
});

test("pieces of a split stroke differ from the original", () => {
  const orig = Int32Array.from([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  assert.notEqual(strokeId(5, orig), strokeId(5, orig.subarray(0, 8)));
});

test("shape id depends on type and params", () => {
  assert.notEqual(shapeId(1, "A", [1, 2]), shapeId(1, "B", [1, 2]));
  assert.notEqual(shapeId(1, "A", [1, 2]), shapeId(1, "A", [1, 3]));
  assert.equal(shapeId(1, "A", [1, 2]), shapeId(1, "A", [1, 2]));
});

test("local time ids use the zone", () => {
  const t = Date.UTC(2026, 11, 4, 9, 20, 52); // 10:20 Vienna
  assert.equal(localId(t, "Europe/Vienna"), "2026-12-04_1020");
  assert.equal(localId(t, "UTC"), "2026-12-04_0920");
  const late = Date.UTC(2026, 11, 4, 23, 30, 0);
  assert.equal(localDate(late, "Europe/Vienna"), "2026-12-05");
  assert.equal(localId(Date.UTC(2026, 6, 1, 22, 5, 0), "Europe/Vienna"), "2026-07-02_0005");
});

test("unique ids get -2, -3", () => {
  const taken = new Set<string>();
  assert.deepEqual([uniqueId("a", taken), uniqueId("a", taken), uniqueId("a", taken), uniqueId("b", taken)], ["a", "a-2", "a-3", "b"]);
});
