import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog } from "../src/model/catalog.ts";
import { mapPages } from "../src/model/boards.ts";
import { prepareSave } from "../src/model/prepare.ts";
import { MIN, T0, run, save, settings, stroke } from "./model-helpers.ts";

test("a save with at least half of the earlier save's strokes continues its board", () => {
  const s1 = run(T0, 10);
  const s2 = [...s1.slice(0, 5), ...run(T0 + 5 * MIN, 3)];
  const c = buildCatalog([save("a", T0 + 3 * MIN, s1), save("b", T0 + 10 * MIN, s2)], settings());
  assert.equal(c.boards.length, 1);
  assert.deepEqual(c.boards[0]!.data.saves.map((s) => s.id), ["a", "b"]);
});

test("below the threshold starts a new board", () => {
  const s1 = run(T0, 10);
  const s2 = [...s1.slice(0, 4), ...run(T0 + 5 * MIN, 3)];
  const c = buildCatalog([save("a", T0 + 3 * MIN, s1), save("b", T0 + 10 * MIN, s2)], settings());
  assert.equal(c.boards.length, 2);
});

test("threshold follows the setting", () => {
  const s1 = run(T0, 10);
  const s2 = [...s1.slice(0, 5), ...run(T0 + 5 * MIN, 3)];
  const c = buildCatalog([save("a", T0 + 3 * MIN, s1), save("b", T0 + 10 * MIN, s2)], settings({ continueShare: 0.6 }));
  assert.equal(c.boards.length, 2);
});

test("a stroke replaced by its pieces counts as present: split + erased stroke keep the board at the default share", () => {
  const long = stroke(T0, { pts: [10, 10, 20, 20, 30, 30, 40, 40, 50, 50, 60, 60] });
  const erased = stroke(T0 + 10_000, { seed: 7 });
  const other = stroke(T0 + 20_000, { seed: 9 });
  // the eraser cuts `long` in two (new IDs: new points, same createdAt) and removes `erased` completely
  const pieceA = stroke(T0, { pts: [10, 10, 20, 20, 30, 30] });
  const pieceB = stroke(T0, { pts: [40, 40, 50, 50, 60, 60] });
  const c = buildCatalog(
    [save("a", T0 + 3 * MIN, [long, erased, other]), save("b", T0 + 10 * MIN, [pieceA, pieceB, other])],
    settings(),
  );
  assert.equal(c.boards.length, 1);
  assert.deepEqual(c.boards[0]!.data.saves.map((s) => s.id), ["a", "b"]);
});

test("a stroke that only looks like another one (other colour or points) is no piece of it", () => {
  const long = stroke(T0, { pts: [10, 10, 20, 20, 30, 30, 40, 40] });
  const alien = stroke(T0, { pts: [11, 10, 21, 20] });
  const c = buildCatalog([save("a", T0 + 3 * MIN, [long]), save("b", T0 + 10 * MIN, [alien])], settings());
  assert.equal(c.boards.length, 2);
});

test("a cleared board starts a new board", () => {
  const c = buildCatalog([save("a", T0 + 3 * MIN, run(T0, 10)), save("b", T0 + 60 * MIN, run(T0 + 50 * MIN, 4, 10_000))], settings());
  assert.equal(c.boards.length, 2);
});

test("most recent continued save wins", () => {
  const x = run(T0, 6);
  const y = run(T0 + 2 * MIN, 6);
  // c continues a (via x) and b (via y)? b is a new board (shares nothing with a); c holds half of b only.
  const a = save("a", T0 + 5 * MIN, x);
  const b = save("b", T0 + 6 * MIN, y);
  const c = save("c", T0 + 7 * MIN, [...y.slice(0, 3), ...x.slice(0, 2)]);
  const cat = buildCatalog([a, b, c], settings());
  assert.equal(cat.boards.length, 2);
  const withC = cat.boards.find((bd) => bd.data.saves.some((s) => s.id === "c"))!;
  assert.deepEqual(withC.data.saves.map((s) => s.id), ["b", "c"]);
});

test("input order does not matter; saves are ordered by time", () => {
  const s1 = run(T0, 4);
  const c = buildCatalog([save("b", T0 + 20 * MIN, s1), save("a", T0 + 10 * MIN, s1)], settings());
  assert.deepEqual(c.boards[0]!.data.saves.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(c.boards[0]!.saveIndexes, [1, 0]);
});

test("pages: shifted pages are matched by their strokes", () => {
  const p0 = run(T0, 3, 10_000, 0);
  const p1 = run(T0 + 5 * MIN, 3, 10_000, 1);
  const p2 = run(T0 + 10 * MIN, 3, 10_000, 2);
  const before = prepareSave(save("a", T0 + 20 * MIN, [...p0, ...p1, ...p2], { pages: 3 }), 0);
  // page 1 deleted: old page 2 is now page 1
  const after = prepareSave(save("b", T0 + 30 * MIN, [...p0, ...p2.map((s) => ({ ...s, page: 1 }))], { pages: 2 }), 1);
  const { map, source } = mapPages([before, after]);
  assert.deepEqual(map[1], [0, 1]);
  assert.deepEqual(map[0], [0, 2, 1]);
  assert.equal(source.length, 3);
});

test("pages: adding and deleting the last page keeps indices", () => {
  const p0 = run(T0, 3, 10_000, 0);
  const p1 = run(T0 + 5 * MIN, 3, 10_000, 1);
  const c = buildCatalog(
    [
      save("a", T0 + 3 * MIN, p0, { pages: 1 }),
      save("b", T0 + 10 * MIN, [...p0, ...p1], { pages: 2 }),
      save("c", T0 + 20 * MIN, p0, { pages: 1 }),
    ],
    settings(),
  );
  assert.equal(c.boards.length, 1);
  const d = c.boards[0]!.data;
  assert.equal(d.pages.length, 2);
  assert.deepEqual(d.strokes.map((s) => s.page), [0, 0, 0, 1, 1, 1]);
  const gone = d.strokes.filter((s) => s.page === 1);
  assert.ok(gone.every((s) => s.vanish === T0 + 20 * MIN && s.approx));
});

test("page backgrounds come from the newest save that has the page", () => {
  const a = save("a", T0 + MIN, run(T0, 2));
  a.pages[0]!.hasBackgroundImage = false;
  const b = save("b", T0 + 5 * MIN, run(T0, 2));
  b.pages[0]!.hasBackgroundImage = true;
  const c = buildCatalog([a, b], settings());
  assert.equal(c.boards[0]!.data.pages[0]!.bgImage, "bg-0.png");
  assert.deepEqual(c.boards[0]!.pageSources[0], { save: 1, page: 0 });
  assert.equal(c.boards[0]!.data.pages[0]!.bg, "#323a3dff");
});

test("stroke table is sorted by appear, points are laid out in that order", () => {
  const c = buildCatalog([save("a", T0 + 9 * MIN, [stroke(T0 + 5000, { seed: 1 }), stroke(T0, { seed: 2 })])], settings());
  const d = c.boards[0]!.data;
  assert.deepEqual(d.strokes.map((s) => s.appear), [T0, T0 + 5000]);
  assert.deepEqual(d.strokes.map((s) => s.first), [0, 3]);
  assert.deepEqual(c.boards[0]!.strokeSources, [{ save: 0, stroke: 1 }, { save: 0, stroke: 0 }]);
});
