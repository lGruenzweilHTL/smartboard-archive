import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BuildSetupError } from "../src/archive/build.ts";
import type { Settings } from "../src/model/settings.ts";
import type { BoardData, ClassEntry, LessonEntry } from "../src/model/data.ts";
import { buildTwb } from "./helpers.ts";
import { NOW, RECEIVED, setup, snapshot, upload, uploadSamples } from "./archive-helpers.ts";

const readJson = async <T>(path: string) => JSON.parse(await readFile(path, "utf8")) as T;
const boardsOf = async (out: string, cls = "demo") => {
  const dir = join(out, "data", cls, "boards");
  const result: Array<{ id: string; dir: string; data: BoardData }> = [];
  for (const id of (await readdir(dir)).sort()) result.push({ id, dir: join(dir, id), data: await readJson<BoardData>(join(dir, id, "board.json")) });
  return result;
};

const STROKE_TIME = Date.UTC(2026, 11, 4, 8, 0, 0);
const strokes = (n: number, seed = 0) =>
  Array.from({ length: n }, (_, i) => ({ points: [[seed + i * 10, seed + i * 10], [seed + i * 10 + 5, seed + i * 10 + 9]] as Array<[number, number]>, createdAtMs: STROKE_TIME + i * 1000 }));

test("end to end on the samples: files, points.bin and lineage", async () => {
  const { out, inbox, store, run } = await setup();
  await uploadSamples(inbox);
  const summary = await run();
  assert.equal(summary.stored.length, 10);
  assert.deepEqual(summary.rebuilt, ["demo"]);
  assert.equal(summary.changed, true);

  assert.deepEqual((await readdir(out)).sort(), ["_status.json", "data"]);
  assert.deepEqual((await readdir(join(out, "data"))).sort(), ["_build.json", "classes.json", "demo"]);
  assert.deepEqual((await readdir(join(out, "data", "demo"))).sort(), ["boards", "index.json"]);
  // no temporary files anywhere, and every store file has its meta
  for (const file of await readdir(join(out, "data", "demo", "boards"), { recursive: true })) assert.ok(!file.includes(".tmp-"), file);
  assert.equal((await readdir(join(store, "demo"))).filter((f) => f.endsWith(".meta.json")).length, 10);

  const boards = await boardsOf(out);
  assert.ok(boards.length >= 4);
  for (const { dir, data } of boards) {
    const bin = await readFile(join(dir, "points.bin"));
    assert.equal(bin.length, data.strokes.reduce((n, s) => n + s.count, 0) * 8);
    let first = 0;
    for (const s of data.strokes) {
      assert.equal(s.first, first);
      first += s.count;
    }
    for (const lesson of data.lessons) assert.match(await readFile(join(dir, `${lesson.id}.svg`), "utf8"), /^<svg [^>]*viewBox="0 0 [\d.]+ [\d.]+">/);
    for (const save of data.saves) {
      const link = await stat(join(dir, save.twb));
      assert.equal(link.ino, (await stat(join(store, "demo", save.twb))).ino, "the download is a hard link to the store copy");
    }
  }

  // 1a -> 1b -> 2 -> 3 is one board
  const lineage = boards.find((b) => b.data.saves.some((s) => s.id === "3"))!;
  assert.deepEqual(lineage.data.saves.map((s) => s.id), ["1a", "1b", "2", "3"]);
  const vanished = lineage.data.strokes.filter((s) => s.vanish !== null);
  assert.ok(vanished.length >= 1 && vanished.every((s) => s.approx), "a vanished stroke, with approx");
  const pieces = lineage.data.strokes.filter((s) => s.approx && s.vanish === null);
  assert.deepEqual(pieces.map((s) => s.count).sort(), [30, 36], "the split pieces");
  assert.ok(lineage.data.strokes.some((s) => s.moves.length > 0), "a move");
  assert.equal(lineage.data.shapes.length, 1);
  assert.equal(lineage.data.shapes[0]!.type, "ShapeCylinder");
  const lastLesson = lineage.data.lessons.at(-1)!;
  assert.match(await readFile(join(lineage.dir, `${lastLesson.id}.svg`), "utf8"), /<path d="M[^"]*" stroke="#f69e3d" stroke-width="18"/, "the cylinder is in the SVG");

  // index and classes
  const index = await readJson<LessonEntry[]>(join(out, "data", "demo", "index.json"));
  assert.deepEqual([...index].sort((a, b) => b.start - a.start), index, "newest first");
  const classes = await readJson<ClassEntry[]>(join(out, "data", "classes.json"));
  assert.equal(classes.length, 1);
  assert.equal(classes[0]!.id, "demo");
  assert.equal(classes[0]!.newest!.lesson, index[0]!.id);
  assert.equal(classes[0]!.lessons, index.length);

  // status: settings and the imgundo warning (a background without drawing is not a lesson)
  const status = await readJson<{ settings: { continueShare: number }; warnings: Array<{ class: string; message: string }>; broken: unknown[] }>(join(out, "_status.json"));
  assert.equal(status.settings.continueShare, 0.5);
  assert.ok(status.warnings.some((w) => w.class === "demo" && /imgundo/.test(w.message)));
  assert.deepEqual(status.broken, []);

  // the 1154-stroke sample: default name, save time from the name on the board's UTC clock
  const big = boards.find((b) => b.data.saves[0]!.id === "TpvBoard_2026_12_04_10_44_07")!;
  assert.equal(big.data.saves[0]!.title, null);
  assert.equal(big.data.saves[0]!.at, Date.UTC(2026, 11, 4, 10, 44, 7));
  assert.equal(big.data.strokes.length, 1154);
});

test("with the default share the sample 1a continues into 1b (an erased stroke and a split one: 2 of 3 present)", async () => {
  const { out, inbox, run } = await setup();
  await uploadSamples(inbox, "demo", ["1a", "1b"]);
  await run();
  const boards = await boardsOf(out);
  assert.deepEqual(boards.map((b) => b.data.saves.map((s) => s.id)), [["1a", "1b"]]);
});

test("a background image gives bg-0.png, referenced in board.json and the lesson SVG", async () => {
  const { out, inbox, run } = await setup();
  await upload(inbox, "demo", "Bild.twb", buildTwb([{ points: [[100, 100], [900, 700]], createdAtMs: STROKE_TIME }], { j: [{ b: -1, q: 3, w: { bitIndex: 12, bitSize: 8 }, v: [] }] }));
  await run();
  const [board] = await boardsOf(out);
  assert.equal(board!.data.pages[0]!.bgImage, "bg-0.png");
  assert.equal(board!.data.pages[0]!.bgBox!.length, 4);
  const png = await readFile(join(board!.dir, "bg-0.png"));
  assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
  assert.match(await readFile(join(board!.dir, `${board!.data.lessons[0]!.id}.svg`), "utf8"), /<image href="bg-0\.png"/);
});

test("the real imgundo sample (background only) is stored but makes no board", async () => {
  const { out, store, inbox, run } = await setup();
  await uploadSamples(inbox, "demo", ["imgundo"]);
  const summary = await run();
  assert.equal(summary.stored.length, 1);
  assert.deepEqual(await readJson(join(out, "data", "demo", "index.json")), []);
  assert.deepEqual(await readdir(join(out, "data", "demo", "boards")), []);
  assert.equal((await readdir(join(store, "demo"))).length, 2);
});

test("hidden list: class, lesson and save", async () => {
  const { out, inbox, hidden, run } = await setup();
  await uploadSamples(inbox);
  await run();
  const index = await readJson<LessonEntry[]>(join(out, "data", "demo", "index.json"));
  const lesson = index.find((l) => l.title === "3")!;
  const board = (await boardsOf(out)).find((b) => b.id === lesson.board)!;

  // a lesson: out of index.json and its SVG is gone; the rest stays
  await writeFile(hidden, `# comment\ndemo/${lesson.id}\n`);
  await run();
  const after = await readJson<LessonEntry[]>(join(out, "data", "demo", "index.json"));
  assert.deepEqual(after.map((l) => l.id), index.filter((l) => l.id !== lesson.id).map((l) => l.id));
  assert.deepEqual((await readdir(board.dir)).filter((f) => f === `${lesson.id}.svg`), []);
  assert.ok(!(await readJson<BoardData>(join(board.dir, "board.json"))).lessons.some((l) => l.id === lesson.id));

  // a save: excluded before the catalog, so the shape and its link are gone
  await writeFile(hidden, "demo/save:3\n");
  await run();
  const [lineage] = (await boardsOf(out)).filter((b) => b.data.saves.some((s) => s.id === "2"));
  assert.equal(lineage!.data.shapes.length, 0);
  assert.ok(!(await readdir(lineage!.dir)).includes("3.twb"));
  assert.equal((await readdir(join(out, "data", "demo", "boards"))).length > 0, true);

  // a class: its data is gone and it leaves classes.json
  await writeFile(hidden, "demo\n");
  const summary = await run();
  assert.deepEqual(summary.removed, ["demo"]);
  assert.deepEqual(await readdir(join(out, "data")).then((l) => l.sort()), ["_build.json", "classes.json"]);
  assert.deepEqual(await readJson(join(out, "data", "classes.json")), []);

  // un-hiding brings it back from the store
  await writeFile(hidden, "");
  await run();
  assert.equal((await readJson<ClassEntry[]>(join(out, "data", "classes.json"))).length, 1);
});

test("an unchanged inbox: the second run writes nothing", async () => {
  const { root, inbox, run } = await setup();
  await uploadSamples(inbox);
  await run();
  const before = await snapshot(root);
  const second = await run();
  assert.equal(second.changed, false);
  assert.deepEqual(second.rebuilt, []);
  assert.deepEqual(second.stored, []);
  assert.deepEqual(await snapshot(root), before);
});

test("only a class with a new save is rebuilt", async () => {
  const { out, inbox, run } = await setup();
  await upload(inbox, "4bhif", "Vektoren.twb", buildTwb(strokes(3)));
  await upload(inbox, "3ahif", "Integrale.twb", buildTwb(strokes(3, 500)));
  assert.deepEqual((await run()).rebuilt, ["3ahif", "4bhif"]);
  const untouched = await snapshot(join(out, "data", "3ahif"));
  await upload(inbox, "4bhif", "Vektoren.twb", buildTwb(strokes(5)), RECEIVED + 3_600_000);
  const summary = await run();
  assert.deepEqual(summary.rebuilt, ["4bhif"]);
  assert.deepEqual(await snapshot(join(out, "data", "3ahif")), untouched);
  assert.deepEqual((await readJson<ClassEntry[]>(join(out, "data", "classes.json"))).map((c) => c.id), ["3ahif", "4bhif"]);
});

test("a renderer bump or a changed output setting rebuilds every class; ingest-only settings do not", async () => {
  const { out, inbox, run, log } = await setup();
  await upload(inbox, "4bhif", "Vektoren.twb", buildTwb(strokes(3)));
  await upload(inbox, "3ahif", "Integrale.twb", buildTwb(strokes(3, 500)));
  await run();

  // a build file from an older renderer
  const buildPath = join(out, "data", "_build.json");
  const build = await readJson<{ renderer: number }>(buildPath);
  await writeFile(buildPath, JSON.stringify({ ...build, renderer: build.renderer - 1 }));
  assert.deepEqual((await run()).rebuilt, ["3ahif", "4bhif"]);
  assert.deepEqual((await run()).rebuilt, []);

  // a setting that changes the output
  log.lines.length = 0;
  const changed = await run({ settings: { ...(await readJson<{ settings: Settings }>(join(out, "_status.json"))).settings, lessonGapMin: 45 } });
  assert.deepEqual(changed.rebuilt, ["3ahif", "4bhif"]);
  assert.equal(log.lines.filter((l) => l.startsWith("settings: ")).length, 1, "effective settings logged once");
  assert.match(log.lines.find((l) => l.startsWith("settings: "))!, /lessonGapMin=45/);
  assert.equal((await readJson<{ settings: { lessonGapMin: number } }>(join(out, "_status.json"))).settings.lessonGapMin, 45);

  // settleSec and parseGiveupMin only steer ingest
  const same = await run({ settings: { ...(await readJson<{ settings: Settings }>(join(out, "_status.json"))).settings, lessonGapMin: 45, settleSec: 99 } });
  assert.deepEqual(same.rebuilt, []);
});

test("ingest follows the settle time and parse give-up from the settings", async () => {
  const { inbox, store, run } = await setup();
  await upload(inbox, "4bhif", "Neu.twb", buildTwb(strokes(2)), NOW - 30_000);
  await upload(inbox, "4bhif", "Kaputt.twb", new Uint8Array([1, 2, 3]), NOW - 5 * 60_000);
  const s = { tz: "Europe/Vienna", deviceTz: "UTC", continueShare: 0.5, lessonGapMin: 30, splitOnName: true, splitOnDate: true, chapterGapMin: 2, settleSec: 60, parseGiveupMin: 3 };
  const first = await run({ settings: s });
  assert.deepEqual(first.pending, ["4bhif/Neu.twb"]);
  assert.equal(first.failed.length, 1);
  assert.match(first.failed[0]!.file, /Kaputt/);
  assert.deepEqual(await readdir(join(store, "4bhif")).catch(() => []), []);
  const second = await run({ settings: { ...s, settleSec: 10 } });
  assert.deepEqual(second.stored, ["4bhif/Neu.twb"]);
});

test("a bad twb never stops the run; a store file that stops parsing is reported", async () => {
  const { out, store, inbox, run } = await setup();
  await upload(inbox, "4bhif", "Gut.twb", buildTwb(strokes(3)));
  await upload(inbox, "4bhif", "Schlecht.twb", new Uint8Array(40).fill(7), RECEIVED - 3_600_000);
  const first = await run();
  assert.equal(first.failed.length, 1);
  assert.equal(first.lessons, 1);
  // the stored copy of a good file is damaged afterwards (a parser bug in real life)
  await writeFile(join(store, "4bhif", "Gut.twb"), new Uint8Array(40).fill(7));
  await rm(join(inbox, "4bhif", "Gut.twb"));
  await upload(inbox, "4bhif", "Zwei.twb", buildTwb(strokes(2, 900)), RECEIVED + 3_600_000);
  const second = await run();
  assert.deepEqual(second.stored, ["4bhif/Zwei.twb"]);
  const status = await readJson<{ broken: Array<{ class: string; file: string }> }>(join(out, "_status.json"));
  assert.deepEqual(status.broken.map((b) => b.file), ["store/4bhif/Gut.twb"]);
  assert.equal(second.lessons, 1);
});

test("a missing or unwritable store or site stops the run", async () => {
  const a = await setup();
  await rm(a.store, { recursive: true });
  await assert.rejects(a.run(), BuildSetupError);
  const b = await setup();
  await rm(b.out, { recursive: true });
  await assert.rejects(b.run(), BuildSetupError);
  if (process.getuid?.() !== 0) {
    const c = await setup();
    await chmod(c.out, 0o555);
    await assert.rejects(c.run(), BuildSetupError);
    await chmod(c.out, 0o755);
  }
});

test("the web app is copied when it changed and never touches data or _status.json", async () => {
  const { root, out, inbox, run } = await setup();
  const app = join(root, "dist");
  await mkdir(join(app, "assets"), { recursive: true });
  await mkdir(join(app, "data"), { recursive: true });
  await writeFile(join(app, "index.html"), "<html>v1</html>");
  await writeFile(join(app, "assets", "app.aaaa.js"), "a");
  await writeFile(join(app, "data", "evil.json"), "x");
  await writeFile(join(app, "_status.json"), "{}");
  await upload(inbox, "4bhif", "Vektoren.twb", buildTwb(strokes(3)));
  const first = await run({ app });
  assert.equal(first.appChanged > 0, true);
  assert.equal(await readFile(join(out, "index.html"), "utf8"), "<html>v1</html>");
  assert.deepEqual(await readdir(join(out, "data", "4bhif")).then((l) => l.sort()), ["boards", "index.json"], "no file from the app's data folder");
  assert.notEqual(await readFile(join(out, "_status.json"), "utf8"), "{}");

  const before = await snapshot(out);
  assert.equal((await run({ app })).changed, false);
  assert.deepEqual(await snapshot(out), before);

  await writeFile(join(app, "index.html"), "<html>v2</html>");
  await rm(join(app, "assets", "app.aaaa.js"));
  await writeFile(join(app, "assets", "app.bbbb.js"), "b");
  assert.equal((await run({ app })).changed, true);
  assert.equal(await readFile(join(out, "index.html"), "utf8"), "<html>v2</html>");
  assert.deepEqual(await readdir(join(out, "assets")), ["app.bbbb.js"], "the old hashed asset is removed");

  // a missing app folder is a warning; the site keeps its app
  const gone = await run({ app: join(root, "nope") });
  assert.equal(gone.changed, false);
  assert.equal(await readFile(join(out, "index.html"), "utf8"), "<html>v2</html>");
});

// --- the command line ---

const CLI = new URL("../scripts/build-site.ts", import.meta.url).pathname;
const cli = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...env } });

test("cli: an invalid BOARD_* value exits non-zero before anything is written, naming the variable", async () => {
  const { inbox, store, out } = await setup();
  await upload(inbox, "4bhif", "Vektoren.twb", buildTwb(strokes(3)));
  const r = cli(["--inbox", inbox, "--store", store, "--out", out], { BOARD_LESSON_GAP_MIN: "abc" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /BOARD_LESSON_GAP_MIN/);
  assert.match(r.stderr, /abc/);
  assert.deepEqual(await readdir(store), []);
  assert.deepEqual(await readdir(out), []);
  // an invalid flag value names the same variable
  const f = cli(["--inbox", inbox, "--store", store, "--out", out, "--split-on-name", "maybe"]);
  assert.notEqual(f.status, 0);
  assert.match(f.stderr, /BOARD_SPLIT_ON_NAME/);
  assert.deepEqual(await readdir(out), []);
});

test("cli: environment and flags set the settings; flags win; a missing store exits 1", async () => {
  const { inbox, store, out, root } = await setup();
  await upload(inbox, "4bhif", "Vektoren.twb", buildTwb(strokes(3)));
  const r = cli(["--inbox", inbox, "--store", store, "--out", out, "--tz", "UTC", "--chapter-gap-min", "5", "--settle-sec", "1"], { BOARD_TZ: "America/New_York", BOARD_LESSON_GAP_MIN: "20" });
  assert.equal(r.status, 0, r.stderr);
  const status = await readJson<{ settings: { tz: string; lessonGapMin: number; chapterGapMin: number; settleSec: number } }>(join(out, "_status.json"));
  assert.deepEqual([status.settings.tz, status.settings.lessonGapMin, status.settings.chapterGapMin, status.settings.settleSec], ["UTC", 20, 5, 1]);
  const again = cli(["--inbox", inbox, "--store", store, "--out", out, "--tz", "UTC"], { BOARD_LESSON_GAP_MIN: "20", BOARD_CHAPTER_GAP_MIN: "5", BOARD_SETTLE_SEC: "1" });
  assert.equal(again.status, 0);
  assert.equal(again.stdout.trim(), "", "quiet when nothing changed");
  const missing = cli(["--store", join(root, "nope"), "--out", out]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /store folder/);
  assert.equal(cli(["--out", out]).status, 2);
});
