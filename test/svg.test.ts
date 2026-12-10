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

const CYLINDER = {
  t: "ShapeCylinder",
  d: [56, 200, 300, 100, 100],
  c: -614851,
  k: 18,
  i: 0,
  level: "1152923301492904881",
  s: [{ d: false, m: [1, 0, 0, 0, 1, 0, 0, 0, 1] }],
};
const CYLINDER_LIST = { j: [{ b: -11309703, v: [{ k: false, a: [{ v: 0, i: 3 }] }] }] };

test("draws a shape as an unfilled polyline in its colour, in creation order with strokes", () => {
  const time = Number(1152923301492904881n & ((1n << 60n) - 1n));
  const svg = svgOf([{ points: [[0, 0]], createdAtMs: time - 5 }, { points: [[0, 0]], createdAtMs: time + 5 }], {
    s: [CYLINDER],
    ...CYLINDER_LIST,
  });
  const order = [...svg.matchAll(/<path [^>]*data-t="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(order, [time - 5, time, time + 5]);
  assert.match(svg, /<path d="M[^"]*" stroke="#f6[0-9a-f]{4}" stroke-width="18" data-t="\d+" data-shape="ShapeCylinder"\/>/);
});

test("a page with only a shape is shown and the viewBox covers the shape", () => {
  const svg = svgOf([], { s: [CYLINDER], ...CYLINDER_LIST });
  assert.match(svg, /^<svg [^>]*viewBox="60 47.5 /);
  assert.match(svg, /<path /);
});

test("places a background image over the page's visible screen area when asked", () => {
  const doc = parseTwb(buildTwb([{ points: [[100, 100]] }], { m: [[2, 0, -10, 0, 2, -20, 0, 0, 1]] }));
  const svg = toSvg(doc, { backgroundImageHref: (page) => (page === 0 ? "bg-0.png" : undefined) });
  // Screen 0..3840 x 0..2160 maps back through the inverse of scale 2, shift (-10,-20).
  assert.match(svg, /<image href="bg-0.png" x="[-\d.]+" y="[-\d.]+" width="1920" height="1080" preserveAspectRatio="none"\/>/);
  assert.ok(svg.indexOf("<image") < svg.indexOf("<path"));
  assert.ok(svg.indexOf("<rect") < svg.indexOf("<image"));
  assert.doesNotMatch(toSvg(doc), /<image/);
});

test("a page that only has a background image is drawn when an image href is given", () => {
  const doc = parseTwb(buildTwb([]));
  assert.match(toSvg(doc, { backgroundImageHref: () => "x.png" }), /<image /);
  assert.match(toSvg(doc), /viewBox="0 0 1 1"/);
});
