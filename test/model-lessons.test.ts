import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog } from "../src/model/catalog.ts";
import { matrixAt, visibleAt } from "../src/model/timeline.ts";
import { MIN, T0, run, save, settings, stroke } from "./model-helpers.ts";

const lessonsOf = (saves: ReturnType<typeof save>[], s = settings()) => {
  const c = buildCatalog(saves, s);
  return [...c.lessons].reverse(); // oldest first
};

test("a gap over 30 minutes starts a new lesson", () => {
  const strokes = [...run(T0, 5), ...run(T0 + 60 * MIN, 5)];
  const l = lessonsOf([save("a", T0 + 70 * MIN, strokes)]);
  assert.equal(l.length, 2);
  assert.deepEqual(l.map((x) => x.id), ["2026-12-04_1000", "2026-12-04_1100"]);
  assert.equal(l[0]!.strokes, 5);
  assert.equal(l[0]!.end, T0 + 40_000);
});

test("the gap is configurable", () => {
  const strokes = [...run(T0, 3), ...run(T0 + 12 * MIN, 3)];
  assert.equal(lessonsOf([save("a", T0 + 20 * MIN, strokes)]).length, 1);
  assert.equal(lessonsOf([save("a", T0 + 20 * MIN, strokes)], settings({ lessonGapMin: 10 })).length, 2);
});

test("a date change starts a new lesson, unless switched off", () => {
  const late = Date.UTC(2026, 11, 4, 22, 50, 0); // 23:50 Vienna
  const strokes = [...run(late, 3), ...run(late + 20 * MIN, 3)];
  const saves = [save("a", late + 30 * MIN, strokes)];
  assert.equal(lessonsOf(saves).length, 2);
  assert.equal(lessonsOf(saves, settings({ splitOnDate: false })).length, 1);
  assert.equal(lessonsOf(saves, settings({ tz: "UTC" })).length, 1);
});

test("a 10 minute break stays one lesson and creates a chapter", () => {
  const strokes = [...run(T0, 5), ...run(T0 + 10 * MIN, 5)];
  const c = buildCatalog([save("a", T0 + 15 * MIN, strokes)], settings());
  assert.equal(c.lessons.length, 1);
  assert.deepEqual(c.boards[0]!.data.chapters, [T0 + 10 * MIN]);
  assert.deepEqual(c.boards[0]!.data.lessons.map((l) => l.id), [c.lessons[0]!.id]);
});

test("pauses of 2 minutes or less are no chapter", () => {
  const strokes = [...run(T0, 3, 2 * MIN)];
  const c = buildCatalog([save("a", T0 + 15 * MIN, strokes)], settings());
  assert.deepEqual(c.boards[0]!.data.chapters, []);
});

function twoTeachers(titleA: string | null, titleB: string | null, o: { afterSave?: boolean } = {}) {
  const p01 = [...run(T0, 6, 10_000, 0), ...run(T0 + 3 * MIN, 3, 10_000, 1)]; // last stroke T0+3min+20s
  const aAt = T0 + 4 * MIN;
  const extra = o.afterSave ? run(aAt + 20_000, 6, 10_000, 1) : []; // teacher 1 keeps drawing after saving, until aAt+70s
  const p2 = run(aAt + 6 * MIN, 5, 10_000, 2); // 5 minute break
  return [
    save("a", aAt, p01, { title: titleA, pages: 2 }),
    save("b", aAt + 12 * MIN, [...p01, ...extra, ...p2], { title: titleB, pages: 3 }),
  ];
}

test("a name change splits back-to-back lessons; each lesson shows only its pages", () => {
  const l = lessonsOf(twoTeachers("Integrale", "Vektoren"));
  assert.equal(l.length, 2);
  assert.deepEqual(l.map((x) => x.title), ["Integrale", "Vektoren"]);
  assert.deepEqual(l.map((x) => x.pages), [[0, 1], [2]]);
});

test("name split puts the boundary at the break even if the first teacher drew after saving", () => {
  const c = buildCatalog(twoTeachers("Integrale", "Vektoren", { afterSave: true }), settings());
  const l = [...c.lessons].reverse();
  assert.equal(l.length, 2);
  // the strokes drawn after the first save (page 1) belong to lesson 1
  assert.deepEqual(l[0]!.pages, [0, 1]);
  assert.equal(l[0]!.strokes, 6 + 3 + 6);
  assert.equal(l[1]!.strokes, 5);
  assert.deepEqual(l[1]!.pages, [2]);
});

test("default names never split", () => {
  assert.equal(lessonsOf(twoTeachers(null, null)).length, 1);
  assert.equal(lessonsOf(twoTeachers("Integrale", null)).length, 1);
  assert.equal(lessonsOf(twoTeachers(null, "Vektoren")).length, 1);
});

test("names compare ignoring case and spacing", () => {
  assert.equal(lessonsOf(twoTeachers("Mathe 4A", "mathe4a")).length, 1);
});

test("splitOnName off restores the gap-only result", () => {
  assert.equal(lessonsOf(twoTeachers("Integrale", "Vektoren"), settings({ splitOnName: false })).length, 1);
  // the gap rule still works
  const far = [...run(T0, 3), ...run(T0 + 60 * MIN, 3)];
  assert.equal(lessonsOf([save("a", T0 + 70 * MIN, far)], settings({ splitOnName: false })).length, 2);
});

test("title: the newest save during the lesson, default name gives null", () => {
  const strokes = run(T0, 6);
  const c = buildCatalog(
    [save("a", T0 + 2 * MIN, strokes.slice(0, 3), { title: "Mathe" }), save("b", T0 + 5 * MIN, strokes, { title: "mathe " })],
    settings(),
  );
  assert.equal(c.lessons.length, 1);
  assert.equal(c.lessons[0]!.title, "mathe ");
  const d = buildCatalog([save("a", T0 + 5 * MIN, strokes, { title: null })], settings());
  assert.equal(d.lessons[0]!.title, null);
});

test("lesson and board ids get -2, -3 on collision within the class", () => {
  // two unrelated boards whose first stroke is in the same minute
  const a = run(T0, 3);
  const b = run(T0 + 5_000, 3).map((s, i) => ({ ...s, local: Int32Array.from([900 + i, 1, 2, 3, 4, 5]) }));
  const c = buildCatalog([save("a", T0 + 5 * MIN, a), save("b", T0 + 6 * MIN, b)], settings());
  assert.equal(c.boards.length, 2);
  assert.deepEqual(c.boards.map((x) => x.id).sort(), ["2026-12-04_1000", "2026-12-04_1000-2"]);
  assert.deepEqual(c.lessons.map((x) => x.id).sort(), ["2026-12-04_1000", "2026-12-04_1000-2"]);
  assert.equal(c.lessons[0]!.board === c.boards[0]!.id || c.lessons[0]!.board === c.boards[1]!.id, true);
});

test("erasing alone never starts a lesson", () => {
  const strokes = run(T0, 6);
  const c = buildCatalog([save("a", T0 + 2 * MIN, strokes), save("b", T0 + 120 * MIN, strokes.slice(0, 4))], settings());
  assert.equal(c.lessons.length, 1);
  assert.equal(c.lessons[0]!.lastStroke, T0 + 50_000);
  assert.equal(c.lessons[0]!.end, T0 + 120 * MIN); // the erase is only known at the later save
  assert.equal(c.lessons[0]!.approx, true);
});

test("lesson entry flags inferred erasing", () => {
  const strokes = run(T0, 6);
  const c = buildCatalog([save("a", T0 + 2 * MIN, strokes), save("b", T0 + 5 * MIN, strokes.slice(0, 4))], settings());
  assert.equal(c.lessons[0]!.approx, true);
});

test("pieces and originals count once", () => {
  const orig = stroke0();
  const c = buildCatalog(
    [save("a", T0 + 2 * MIN, [orig, ...run(T0 + MIN, 2)]), save("b", T0 + 5 * MIN, [{ ...orig, local: orig.local.subarray(0, 4) }, ...run(T0 + MIN, 2)])],
    settings(),
  );
  assert.equal(c.lessons[0]!.strokes, 3);
});

function stroke0() {
  return { page: 0, color: { r: 0, g: 0, b: 0, a: 255 }, width: 5, createdAt: T0, local: Int32Array.from([1, 1, 2, 2, 3, 3]), matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
}

test("parser warnings of saves in a lesson are reported on it", () => {
  const s = save("a", T0 + 5 * MIN, run(T0, 3));
  s.warnings = ["unknown shape type Foo"];
  const c = buildCatalog([s], settings());
  assert.deepEqual(c.lessons[0]!.warnings, ["unknown shape type Foo"]);
});

test("catalog is pure: input is not modified", () => {
  const saves = twoTeachers("A", "B");
  const copy = JSON.stringify(saves, (_, v) => (v instanceof Int32Array ? Array.from(v) : v));
  buildCatalog(saves, settings());
  assert.equal(JSON.stringify(saves, (_, v) => (v instanceof Int32Array ? Array.from(v) : v)), copy);
});

test("a lesson ends at its last save, so erasing and moving at save time are in the end view", () => {
  const keep = run(T0, 3);
  const gone = stroke(T0 + 40_000, { seed: 77 });
  const moved = stroke(T0 + 50_000, { seed: 88 });
  const last = T0 + 50_000;
  const a = save("a", T0 + 2 * MIN, [...keep, gone, moved]);
  const b = save("b", last + 3 * MIN, [...keep, stroke(moved.createdAt, { seed: 88, m: [1, 0, 100, 0, 1, 50, 0, 0, 1] })]);
  const c = buildCatalog([a, b], settings());
  assert.equal(c.lessons.length, 1);
  const e = c.lessons[0]!;
  assert.equal(e.start, T0);
  assert.equal(e.lastStroke, last);
  assert.equal(e.end, last + 3 * MIN);
  const d = c.boards[0]!.data;
  assert.equal(d.lessons[0]!.end, e.end);
  const g = d.strokes.find((s) => s.appear === gone.createdAt)!;
  const m = d.strokes.find((s) => s.appear === moved.createdAt)!;
  assert.equal(visibleAt([g], e.end).length, 0);
  assert.equal(visibleAt([g], last).length, 1);
  assert.deepEqual(matrixAt(m, e.end), [1, 0, 100, 0, 1, 50]);
  assert.deepEqual(matrixAt(m, last), [1, 0, 0, 0, 1, 0]);
});

test("a save after the last stroke does not move the next lesson's start", () => {
  const strokes = [...run(T0, 3), ...run(T0 + 60 * MIN, 3)];
  const c = buildCatalog([save("a", T0 + 10 * MIN, strokes.slice(0, 3)), save("b", T0 + 70 * MIN, strokes)], settings());
  const [l2, l1] = c.lessons;
  assert.equal(l1!.start, T0);
  assert.equal(l1!.end, T0 + 10 * MIN);
  assert.equal(l2!.start, T0 + 60 * MIN);
  assert.equal(l2!.end, T0 + 70 * MIN);
  assert.equal(l2!.lastStroke, T0 + 60 * MIN + 20_000);
});
