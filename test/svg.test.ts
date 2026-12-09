import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTwb } from "../src/twb/parse.ts";
import { toSvg } from "../src/twb/svg.ts";
import { buildTwb, MULTIPAGE_PATH, readSample } from "./helpers.ts";

const svgOf = (...args: Parameters<typeof buildTwb>) => toSvg(parseTwb(buildTwb(...args)));

test("viewBox covers all points plus padding", () => {
  const svg = svgOf([{ points: [[1000, 2000], [3000, 5000]] }]);
  // points (100,200) and (300,500), padding 40
  assert.match(svg, /viewBox="60 160 280 380"/);
});

test("fills the board background colour", () => {
  assert.match(svgOf([{ points: [[0, 0]] }]), /<rect [^>]*fill="#536d79"/);
});

test("draws each stroke as a round-capped path in its colour and width", () => {
  const svg = svgOf([{ points: [[0, 0], [100, 50]], color: 0xffec5a98 | 0, width: 18 }]);
  assert.match(svg, /<path d="M0 0L10 5" stroke="#ec5a98" stroke-width="18"/);
  assert.match(svg, /stroke-linecap="round"/);
});

test("draws a single-point stroke as a dot", () => {
  assert.match(svgOf([{ points: [[100, 100]] }]), /d="M10 10l0 0"/);
});

test("leaves out deleted strokes", () => {
  const svg = svgOf([{ points: [[0, 0]] }, { points: [[50, 50]], deleted: true }]);
  assert.equal(svg.match(/<path /g)?.length, 1);
});

test("keeps stroke alpha as stroke-opacity", () => {
  assert.match(svgOf([{ points: [[0, 0]], color: 0x80000000 | 0 }]), /stroke-opacity="0.502"/);
});

test("tags each stroke with its creation time for replay", () => {
  assert.match(svgOf([{ points: [[0, 0]], createdAtMs: 1796376052549 }]), /data-t="1796376052549"/);
});

test("renders an empty board", () => {
  assert.match(svgOf([]), /^<svg [^>]*viewBox="0 0 1 1"/);
});

test("sample renders every stroke", () => {
  const svg = toSvg(parseTwb(readSample()));
  assert.equal(svg.match(/<path /g)?.length, 1154);
});

const TWO_PAGES = { j: [{ b: -11309703 }, { b: -1 }], m: [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, 1, 0, 0, 0, 1]] };

test("stacks pages top to bottom with a gap, each on its own background", () => {
  const svg = svgOf(
    [
      { points: [[1000, 2000], [3000, 5000]] }, // page 1: bounds 60 160 280 380
      { points: [[0, 0], [1000, 1000]], page: 1 }, // page 2: bounds -40 -40 180 180
    ],
    TWO_PAGES,
  );
  // Page 2 starts 80 below page 1 and is moved to page 1's left edge.
  assert.match(svg, /viewBox="60 160 280 640"/);
  assert.match(svg, /<rect x="60" y="160" width="280" height="380" fill="#536d79"\/>/);
  assert.match(svg, /<rect x="60" y="620" width="280" height="180" fill="#ffffff"\/>/);
  assert.match(svg, /d="M100 660L200 760"/);
});

test("leaves out pages without visible strokes", () => {
  const svg = svgOf([{ points: [[0, 0]], page: 1 }], TWO_PAGES);
  assert.equal(svg.match(/<rect /g)?.length, 1);
  assert.match(svg, /fill="#ffffff"/);
});

test("multi-page sample draws page 2 below page 1, not on top of it", () => {
  const svg = toSvg(parseTwb(readSample(MULTIPAGE_PATH)));
  assert.equal(svg.match(/<rect /g)?.length, 2);
  assert.equal(svg.match(/<path /g)?.length, 5);
  // A point at x = -0.1 once wrapped to 6553.5 and doubled the width.
  const width = Number(/viewBox="\S+ \S+ (\S+)/.exec(svg)?.[1]);
  assert.ok(width < 3840 + 80, `width ${width}`);
});
