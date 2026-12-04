import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTwb } from "../src/twb/parse.ts";
import { toSvg } from "../src/twb/svg.ts";
import { buildTwb, readSample } from "./helpers.ts";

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
