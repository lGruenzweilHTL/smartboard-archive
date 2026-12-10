import { test } from "node:test";
import assert from "node:assert/strict";
import type { ObjectLife } from "../src/model/data.ts";
import { buildTimeline, matrixAt, nextChapter, prevChapter, timeToX, visibleAt, xToTime } from "../src/model/timeline.ts";

const life = (o: Partial<ObjectLife> = {}): ObjectLife => ({
  page: 0, color: "#000000ff", width: 1, appear: 0, vanish: null, approx: false,
  m: [1, 0, 0, 0, 1, 0], moves: [], bbox: [0, 0, 1, 1], ...o,
});

test("gaps longer than gapMs collapse, other time is one unit per second", () => {
  const t = buildTimeline(0, 700_000, [10_000, 20_000, 620_000, 640_000], 120_000, 30);
  assert.deepEqual(t.segments.map((s) => [s.from, s.to, s.collapsed]), [[0, 20_000, false], [20_000, 620_000, true], [620_000, 700_000, false]]);
  assert.equal(t.segments[0]!.x1, 20);
  assert.equal(t.segments[1]!.x1 - t.segments[1]!.x0, 30);
  assert.equal(t.width, 20 + 30 + 80);
});

test("x and time round trip, also inside a collapsed gap", () => {
  const t = buildTimeline(0, 700_000, [10_000, 20_000, 620_000], 120_000, 30);
  for (const time of [0, 5_000, 20_000, 320_000, 620_000, 650_000, 700_000]) {
    assert.ok(Math.abs(xToTime(t, timeToX(t, time)) - time) < 1e-6, String(time));
  }
  assert.equal(timeToX(t, -5), 0);
  assert.equal(timeToX(t, 1e9), t.width);
  assert.equal(xToTime(t, -1), 0);
  assert.equal(xToTime(t, 1e9), 700_000);
  assert.equal(timeToX(t, 320_000), 20 + 15);
});

test("empty range", () => {
  const t = buildTimeline(5, 5, [], 1000, 10);
  assert.equal(t.width, 0);
  assert.equal(timeToX(t, 5), 0);
});

test("state at time t", () => {
  const objs = [life({ appear: 10, vanish: 50 }), life({ appear: 20 }), life({ appear: 30, vanish: null })];
  assert.equal(visibleAt(objs, 5).length, 0);
  assert.equal(visibleAt(objs, 10).length, 1);
  assert.equal(visibleAt(objs, 40).length, 3);
  assert.equal(visibleAt(objs, 50).length, 2);
  const o = life({ moves: [{ at: 100, m: [2, 0, 0, 0, 2, 0] }, { at: 200, m: [3, 0, 0, 0, 3, 0] }] });
  assert.deepEqual(matrixAt(o, 99), [1, 0, 0, 0, 1, 0]);
  assert.deepEqual(matrixAt(o, 100), [2, 0, 0, 0, 2, 0]);
  assert.deepEqual(matrixAt(o, 500), [3, 0, 0, 0, 3, 0]);
});

test("chapter navigation", () => {
  const ch = [10_000, 50_000, 90_000];
  assert.equal(nextChapter(ch, 0), 10_000);
  assert.equal(nextChapter(ch, 10_000), 50_000);
  assert.equal(nextChapter(ch, 90_000), null);
  assert.equal(prevChapter(ch, 90_000), 50_000);
  assert.equal(prevChapter(ch, 90_500), 50_000); // just after a chapter start: step back to the one before
  assert.equal(prevChapter(ch, 91_001), 90_000);
  assert.equal(prevChapter(ch, 10_000), null);
});
