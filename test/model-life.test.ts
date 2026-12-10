import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog } from "../src/model/catalog.ts";
import { isContiguousRun } from "../src/model/life.ts";
import { MIN, T0, run, save, settings, shape, stroke } from "./model-helpers.ts";

const S2 = T0 + 10 * MIN;

test("a stroke missing from the next save vanished at that save, approx", () => {
  const keep = run(T0, 3);
  const gone = stroke(T0 + 5 * MIN, { seed: 77 });
  const c = buildCatalog([save("a", T0 + 6 * MIN, [...keep, gone]), save("b", S2, keep)], settings());
  const d = c.boards[0]!.data;
  const g = d.strokes.find((s) => s.appear === gone.createdAt)!;
  assert.equal(g.vanish, S2);
  assert.equal(g.approx, true);
  const k = d.strokes.find((s) => s.appear === T0)!;
  assert.equal(k.vanish, null);
  assert.equal(k.approx, false);
});

test("a split stroke is matched to its original", () => {
  const pts = [10, 10, 20, 20, 30, 30, 40, 40, 50, 50, 60, 60];
  const orig = stroke(T0, { pts });
  const others = run(T0 + MIN, 3);
  const p1 = stroke(T0, { pts: pts.slice(0, 6) });
  const p2 = stroke(T0, { pts: pts.slice(8) });
  const c = buildCatalog([save("a", T0 + 5 * MIN, [orig, ...others]), save("b", S2, [p1, p2, ...others])], settings());
  const d = c.boards[0]!.data;
  const o = d.strokes.find((s) => s.count === 6 && s.appear === T0)!;
  assert.equal(o.vanish, S2);
  assert.equal(o.approx, true);
  const pieces = d.strokes.filter((s) => s.appear === S2);
  assert.deepEqual(pieces.map((p) => p.count).sort(), [2, 3]);
  assert.ok(pieces.every((p) => p.approx && p.vanish === null));
  // sources point at the save that holds the piece's points
  const pieceSrc = c.boards[0]!.strokeSources[d.strokes.indexOf(pieces[0]!)]!;
  assert.deepEqual(pieceSrc.save, 1);
});

test("a piece is not matched if colour, width or points differ", () => {
  const orig = stroke(T0, { pts: [1, 1, 2, 2, 3, 3, 4, 4] });
  const others = run(T0 + MIN, 3);
  const notRun = stroke(T0, { pts: [1, 1, 3, 3] }); // skips a point
  const wide = stroke(T0, { pts: [1, 1, 2, 2], width: 9 });
  const c = buildCatalog([save("a", T0 + 5 * MIN, [orig, ...others]), save("b", S2, [notRun, wide, ...others])], settings());
  const d = c.boards[0]!.data;
  for (const s of d.strokes.filter((x) => x.count === 2)) {
    assert.equal(s.appear, T0, "unmatched pieces appear at their creation time");
    assert.equal(s.approx, false);
  }
});

test("pieces whose original was never seen appear at their creation time", () => {
  const piece = stroke(T0, { pts: [1, 1, 2, 2] });
  const c = buildCatalog([save("a", T0 + 5 * MIN, [piece, ...run(T0 + MIN, 2)])], settings());
  const p = c.boards[0]!.data.strokes.find((s) => s.count === 2)!;
  assert.equal(p.appear, T0);
  assert.equal(p.approx, false);
});

test("a move shows at the save where the matrix changed", () => {
  const moved = (m: number[]) => stroke(T0, { seed: 5, m });
  const others = run(T0 + MIN, 2);
  const m2 = [1, 0, 100, 0, 1, 50, 0, 0, 1];
  const m3 = [2, 0, 100, 0, 2, 50, 0, 0, 1];
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const c = buildCatalog(
    [
      save("a", T0 + 5 * MIN, [moved(id), ...others]),
      save("b", S2, [moved(m2), ...others]),
      save("c", S2 + 5 * MIN, [moved(m2), ...others]),
      save("d", S2 + 10 * MIN, [moved(m3), ...others]),
    ],
    settings(),
  );
  const s = c.boards[0]!.data.strokes.find((x) => x.appear === T0)!;
  assert.deepEqual(s.m, [1, 0, 0, 0, 1, 0]);
  assert.deepEqual(s.moves, [{ at: S2, m: [1, 0, 100, 0, 1, 50] }, { at: S2 + 10 * MIN, m: [2, 0, 100, 0, 2, 50] }]);
  assert.equal(s.vanish, null);
});

test("bbox follows the newest matrix", () => {
  const a = stroke(T0, { pts: [0, 0, 100, 200] }); // (0,0)-(10,20)
  const b = stroke(T0, { pts: [0, 0, 100, 200], m: [1, 0, 100, 0, 1, 50] });
  const others = run(T0 + MIN, 2);
  const c = buildCatalog([save("a", T0 + 5 * MIN, [a, ...others]), save("b", S2, [b, ...others])], settings());
  const s = c.boards[0]!.data.strokes.find((x) => x.appear === T0)!;
  assert.deepEqual(s.bbox, [100, 50, 110, 70]);
});

test("shapes share the life model", () => {
  const sh = shape(T0 + MIN);
  const moved = shape(T0 + MIN, { m: [1, 0, 5, 0, 1, 5] });
  const others = run(T0, 2);
  const c = buildCatalog(
    [save("a", T0 + 5 * MIN, others, { shapes: [sh] }), save("b", S2, others, { shapes: [moved] }), save("c", S2 + MIN, others)],
    settings(),
  );
  const d = c.boards[0]!.data;
  assert.equal(d.shapes.length, 1);
  assert.equal(d.shapes[0]!.type, "ShapeCylinder");
  assert.deepEqual(d.shapes[0]!.d, [10, 10, 50, 50]);
  assert.equal(d.shapes[0]!.appear, T0 + MIN);
  assert.equal(d.shapes[0]!.moves.length, 1);
  assert.equal(d.shapes[0]!.vanish, S2 + MIN);
});

test("isContiguousRun", () => {
  const o = Int32Array.from([1, 1, 2, 2, 3, 3, 4, 4]);
  assert.equal(isContiguousRun(o, Int32Array.from([2, 2, 3, 3])), true);
  assert.equal(isContiguousRun(o, Int32Array.from([3, 3, 4, 4])), true);
  assert.equal(isContiguousRun(o, Int32Array.from([1, 1, 3, 3])), false);
  assert.equal(isContiguousRun(o, Int32Array.from([4, 4, 5, 5])), false);
  assert.equal(isContiguousRun(o, new Int32Array(0)), false);
});
