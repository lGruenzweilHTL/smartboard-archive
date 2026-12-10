import { test } from "node:test";
import assert from "node:assert/strict";
import { adaptTwb } from "../src/archive/adapt.ts";
import { parseHidden } from "../src/archive/hidden.ts";
import { renderLessonSvg } from "../src/archive/lesson-svg.ts";
import type { BoardData, StrokeData } from "../src/model/data.ts";
import { parseTwb } from "../src/twb/parse.ts";
import { buildTwb, readSample } from "./helpers.ts";
import { DEFAULT_SETTINGS } from "../src/model/settings.ts";

const doc = () => parseTwb(buildTwb([{ points: [[10, 20], [30, 40]], createdAtMs: 1_000, width: 7, page: 0 }]));
const RECEIVED = Date.UTC(2026, 11, 1, 12, 0, 0);

test("a typed name is the title and the time is the received mtime", () => {
  const s = adaptTwb(doc(), { stem: "Vektoren", receivedMs: RECEIVED, deviceTz: "UTC" });
  assert.equal(s.id, "Vektoren");
  assert.equal(s.title, "Vektoren");
  assert.equal(s.at, RECEIVED);
  assert.equal(s.strokes.length, 1);
  assert.equal(s.strokes[0]!.createdAt, 1_000);
  assert.deepEqual([...s.strokes[0]!.local], [10, 20, 30, 40]);
  assert.deepEqual(s.pages, [{ color: { r: 0x53, g: 0x6d, b: 0x79, a: 255 }, hasBackgroundImage: false }]);
});

test("ingest's hash suffix stays in the id but not in the title", () => {
  const s = adaptTwb(doc(), { stem: "Vektoren_0a1b2c3d", receivedMs: RECEIVED, deviceTz: "UTC" });
  assert.equal(s.id, "Vektoren_0a1b2c3d");
  assert.equal(s.title, "Vektoren");
});

test("a default name gives no title; its time is the board clock's (UTC by default) and wins over the mtime", () => {
  const s = adaptTwb(doc(), { stem: "TpvBoard_2026_12_04_10_44_07", receivedMs: RECEIVED, deviceTz: "UTC" });
  assert.equal(s.title, null);
  assert.equal(s.at, Date.UTC(2026, 11, 4, 10, 44, 7));
  const vienna = adaptTwb(doc(), { stem: "TpvBoard_2026_12_04_10_44_07", receivedMs: RECEIVED, deviceTz: "Europe/Vienna" });
  assert.equal(vienna.at, Date.UTC(2026, 11, 4, 9, 44, 7));
});

test("sample: the default name's time with the default device zone falls just after the last stroke", () => {
  const stem = "TpvBoard_2026_12_04_10_44_07";
  const sample = parseTwb(readSample());
  const s = adaptTwb(sample, { stem, receivedMs: RECEIVED, deviceTz: DEFAULT_SETTINGS.deviceTz });
  const last = Math.max(...s.strokes.map((x) => x.createdAt));
  assert.ok(s.at > last && s.at - last < 5 * 60_000, `save ${new Date(s.at).toISOString()} vs last stroke ${new Date(last).toISOString()}`);
});

test("hidden list entries", () => {
  const h = parseHidden("# c\n4bhif\n3ahif/2026-12-04_1020  # lesson\n3ahif/save:Vektoren\n\n");
  assert.equal(h.class("4bhif"), true);
  assert.equal(h.class("3ahif"), false);
  assert.equal(h.lesson("3ahif", "2026-12-04_1020"), true);
  assert.equal(h.lesson("3ahif", "2026-12-04_1021"), false);
  assert.equal(h.save("3ahif", "Vektoren"), true);
  assert.equal(h.save("4bhif", "Vektoren"), false);
  assert.deepEqual(h.entriesFor("3ahif"), ["3ahif/2026-12-04_1020", "3ahif/save:Vektoren"]);
});

const ID = [1, 0, 0, 0, 1, 0] as const;
const life = (o: Partial<StrokeData>): StrokeData => ({
  page: 0, color: "#ff0000ff", width: 4, appear: 100, vanish: null, approx: false,
  m: [...ID], moves: [], bbox: [0, 0, 100, 100], first: 0, count: 2, ...o,
});

test("lesson SVG: what is visible at the lesson's end, with the matrix of that time, on the lesson's pages only", () => {
  const data: BoardData = {
    pages: [
      { bg: "#112233ff", bgImage: null, bounds: [0, 0, 100, 100] },
      { bg: "#445566ff", bgImage: null, bounds: [0, 0, 50, 50] },
    ],
    strokes: [
      life({ first: 0, count: 2, moves: [{ at: 150, m: [1, 0, 1000, 0, 1, 0] }, { at: 900, m: [1, 0, 5000, 0, 1, 0] }] }),
      life({ first: 2, count: 2, appear: 100, vanish: 180 }), // gone before the end
      life({ first: 4, count: 2, appear: 500 }), // after the end
      life({ first: 6, count: 2, page: 1 }), // other page
    ],
    shapes: [],
    saves: [],
    lessons: [],
    chapters: [],
  };
  const points = Int32Array.from([0, 0, 100, 100, 7000, 7000, 7100, 7100, 8000, 8000, 8100, 8100, 9000, 9000, 9100, 9100]);
  const svg = renderLessonSvg(data, points, { id: "x", start: 100, end: 200, pages: [0] });
  assert.equal((svg.match(/<path /g) ?? []).length, 1);
  assert.match(svg, /d="M1000 0L1010 10"/);
  assert.match(svg, /stroke="#ff0000" stroke-width="4"/);
  assert.match(svg, /fill="#112233"/);
  assert.doesNotMatch(svg, /#445566/);
  const both = renderLessonSvg(data, points, { id: "x", start: 100, end: 200, pages: [0, 1] });
  assert.match(both, /fill="#445566"/);
});
