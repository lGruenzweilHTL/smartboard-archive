import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTwb } from "../src/twb/parse.ts";
import { toSvg } from "../src/twb/svg.ts";
import { simplify, toThumbSvg } from "../src/site/thumb.ts";
import { buildTwb, MULTIPAGE_PATH, readSample } from "./helpers.ts";

const viewBoxOf = (svg: string) => /viewBox="([^"]+)"/.exec(svg)?.[1];

test("sample thumbnail stays under 100 KB", () => {
  const svg = toThumbSvg(parseTwb(readSample()));
  assert.ok(svg.length < 100_000, `${svg.length} bytes`);
});

test("thumbnail keeps the board's bounds", () => {
  const doc = parseTwb(readSample());
  assert.equal(viewBoxOf(toThumbSvg(doc)), viewBoxOf(toSvg(doc)));
});

test("multi-page thumbnail keeps the stacked bounds and both backgrounds", () => {
  const doc = parseTwb(readSample(MULTIPAGE_PATH));
  const svg = toThumbSvg(doc);
  assert.equal(viewBoxOf(svg), viewBoxOf(toSvg(doc)));
  assert.equal(svg.match(/<rect /g)?.length, 2);
});

test("thumbnail keeps background, colours and widths, without replay times", () => {
  const svg = toThumbSvg(parseTwb(buildTwb([{ points: [[0, 0], [1000, 0]], color: 0xffec5a98 | 0, width: 18 }])));
  assert.match(svg, /<rect [^>]*fill="#536d79"/);
  assert.match(svg, /stroke="#ec5a98" stroke-width="18"/);
  assert.doesNotMatch(svg, /data-t/);
});

test("thumbnail merges strokes of the same style into one path", () => {
  const svg = toThumbSvg(parseTwb(buildTwb([{ points: [[0, 0], [100, 0]] }, { points: [[0, 500], [100, 500]] }])));
  assert.equal(svg.match(/<path /g)?.length, 1);
});

test("thumbnail leaves out deleted strokes and draws single points as dots", () => {
  const svg = toThumbSvg(parseTwb(buildTwb([{ points: [[100, 100]] }, { points: [[0, 0], [9000, 0]], deleted: true }])));
  assert.match(svg, /d="M10 10l0 0"/);
});

test("simplify drops points close to a straight line and keeps corners", () => {
  const line: Array<[number, number]> = [[0, 0], [5, 0.1], [10, 0], [10, 10]];
  assert.deepEqual(simplify(line, 1), [[0, 0], [10, 0], [10, 10]]);
});
