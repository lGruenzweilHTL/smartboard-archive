import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSite, BuildSetupError } from "../src/archive/build.ts";
import { memoryLog } from "../src/archive/log.ts";
import { buildTwb, SAMPLE_PATH } from "./helpers.ts";

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);
const SAMPLE = "TpvBoard_2026_12_04_10_44_07.twb";
const ID = "2026-12-04_104407";

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "build-"));
  const dirs = { inbox: join(root, "inbox"), store: join(root, "store"), out: join(root, "site"), hidden: join(root, "hidden.txt") };
  await mkdir(join(dirs.inbox, "r204"), { recursive: true });
  await mkdir(dirs.store);
  await mkdir(dirs.out);
  const log = memoryLog();
  const run = (now = NOW) => buildSite({ ...dirs, tz: "Europe/Vienna", now, log });
  return { ...dirs, log, run };
}

async function upload(inbox: string, rel: string, bytes: Uint8Array) {
  const path = join(inbox, rel);
  await writeFile(path, bytes);
  const t = new Date(NOW - 60_000);
  await utimes(path, t, t);
}

async function uploadSample(inbox: string, board = "r204") {
  await mkdir(join(inbox, board), { recursive: true });
  await upload(inbox, `${board}/${SAMPLE}`, new Uint8Array(await readFile(SAMPLE_PATH)));
}

const STROKE_TIME = Date.UTC(2026, 11, 4, 8, 0, 0);
const strokes = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ points: [[i * 10, i * 10]] as Array<[number, number]>, createdAtMs: STROKE_TIME + i * 1000 }));

test("end to end: the sample becomes a board page, index and status", async () => {
  const { inbox, store, out, run } = await setup();
  await uploadSample(inbox);
  const summary = await run();
  assert.deepEqual(summary.stored, [`r204/${SAMPLE}`]);
  assert.deepEqual(summary.rendered, [`r204/${ID}`]);
  assert.equal(summary.boards, 1);

  const boardDir = join(out, "b", "r204", ID);
  assert.deepEqual((await readdir(boardDir)).sort(), ["board.svg", "board.twb", "index.html", "meta.json", "thumb.svg"]);
  assert.deepEqual((await readdir(join(out, "b", "r204"))), [ID], "no temporary folders left");
  assert.deepEqual((await readdir(out)).sort(), ["_status.json", "assets", "b", "index.html"]);
  assert.deepEqual((await readdir(store)), ["r204"]);

  const meta = JSON.parse(await readFile(join(boardDir, "meta.json"), "utf8"));
  assert.equal(meta.board, "r204");
  assert.equal(meta.id, ID);
  assert.equal(meta.savedAt, "2026-12-04T10:44:07");
  assert.equal(meta.strokes, 1154);
  assert.equal(meta.drawnFrom, Date.parse("2026-12-04T09:20:52.549Z"));
  assert.equal(meta.drawnTo, Date.parse("2026-12-04T10:41:33.134Z"));
  assert.deepEqual(meta.warnings, []);
  assert.deepEqual(meta.versions, []);

  const twb = await stat(join(boardDir, "board.twb"));
  assert.equal(twb.ino, (await stat(join(store, "r204", SAMPLE))).ino, "download is a hard link to the store copy");

  const index = await readFile(join(out, "index.html"), "utf8");
  assert.match(index, /href="b\/r204\/2026-12-04_104407\/"/);
  assert.match(index, /10:20–11:41/);
  assert.match(index, /Freitag, 4\. Dezember 2026/);

  const page = await readFile(join(boardDir, "index.html"), "utf8");
  assert.match(page, /<img src="board.svg"/);
  assert.match(page, /1\.154 Striche/);
  const css = /href="\.\.\/\.\.\/\.\.\/(assets\/style\.[0-9a-f]{8}\.css)"/.exec(page)?.[1];
  const js = /src="\.\.\/\.\.\/\.\.\/(assets\/viewer\.[0-9a-f]{8}\.js)"/.exec(page)?.[1];
  assert.ok(css && js, "page links hashed assets");
  await stat(join(out, css));
  await stat(join(out, js));

  const status = JSON.parse(await readFile(join(out, "_status.json"), "utf8"));
  assert.equal(status.builtAt, new Date(NOW).toISOString());
  assert.equal(status.boards, 1);
  assert.deepEqual(status.failed, []);
});

test("a second run renders nothing and leaves board files untouched", async () => {
  const { inbox, out, run } = await setup();
  await uploadSample(inbox);
  await run();
  const svg = join(out, "b", "r204", ID, "board.svg");
  const page = join(out, "b", "r204", ID, "index.html");
  const before = [(await stat(svg)).mtimeMs, (await stat(page)).mtimeMs];
  const summary = await run(NOW + 60_000);
  assert.deepEqual(summary.stored, []);
  assert.deepEqual(summary.rendered, []);
  assert.deepEqual([(await stat(svg)).mtimeMs, (await stat(page)).mtimeMs], before);
});

test("a board rendered by an older renderer is rendered again", async () => {
  const { inbox, out, run } = await setup();
  await uploadSample(inbox);
  await run();
  const metaPath = join(out, "b", "r204", ID, "meta.json");
  const meta = JSON.parse(await readFile(metaPath, "utf8"));
  await writeFile(metaPath, JSON.stringify({ ...meta, renderer: 0 }));
  assert.deepEqual((await run()).rendered, [`r204/${ID}`]);
  assert.equal(JSON.parse(await readFile(metaPath, "utf8")).renderer, meta.renderer);
});

test("the site is rebuilt from store alone", async () => {
  const { inbox, store, out, run, log } = await setup();
  await uploadSample(inbox);
  await run();
  await rm(out, { recursive: true });
  await mkdir(out);
  const summary = await buildSite({ store, out, tz: "Europe/Vienna", now: NOW, log });
  assert.deepEqual(summary.rendered, [`r204/${ID}`]);
  await stat(join(out, "b", "r204", ID, "index.html"));
});

test("a newer save of the same session replaces the index entry and lists the older one", async () => {
  const { inbox, out, run } = await setup();
  await upload(inbox, "r204/TpvBoard_2026_12_04_09_10_00.twb", buildTwb(strokes(2)));
  await upload(inbox, "r204/TpvBoard_2026_12_04_09_30_00.twb", buildTwb(strokes(4)));
  await run();
  const index = await readFile(join(out, "index.html"), "utf8");
  assert.match(index, /b\/r204\/2026-12-04_093000\//);
  assert.doesNotMatch(index, /b\/r204\/2026-12-04_091000\//);
  const head = await readFile(join(out, "b", "r204", "2026-12-04_093000", "index.html"), "utf8");
  assert.match(head, /href="\.\.\/2026-12-04_091000\/"/);
  const older = await readFile(join(out, "b", "r204", "2026-12-04_091000", "index.html"), "utf8");
  assert.match(older, /Zur neuesten Fassung/);
});

test("pages of existing boards update when a neighbour arrives", async () => {
  const { inbox, out, run } = await setup();
  await upload(inbox, "r204/TpvBoard_2026_12_04_09_10_00.twb", buildTwb(strokes(2)));
  await run();
  const first = join(out, "b", "r204", "2026-12-04_091000", "index.html");
  assert.match(await readFile(first, "utf8"), /<span class="disabled">Nächste →/);
  await upload(
    inbox,
    "r204/TpvBoard_2026_12_05_09_10_00.twb",
    buildTwb([{ points: [[0, 0]], createdAtMs: STROKE_TIME + 86_400_000 }]),
  );
  await run();
  assert.match(await readFile(first, "utf8"), /href="\.\.\/2026-12-05_091000\/" rel="next"/);
});

test("hidden boards get no page and disappear when hidden later", async () => {
  const { inbox, out, hidden, run } = await setup();
  await uploadSample(inbox);
  await run();
  await writeFile(hidden, `# Schülernamen sichtbar\nr204/${ID}\n`);
  const summary = await run();
  assert.deepEqual(summary.removed, [`r204/${ID}`]);
  assert.deepEqual(await readdir(join(out, "b")), []);
  assert.doesNotMatch(await readFile(join(out, "index.html"), "utf8"), /r204/);
  assert.deepEqual((await run()).rendered, [], "stays hidden without re-rendering");
});

test("a board without strokes gets a page but no index entry", async () => {
  const { inbox, out, run } = await setup();
  await upload(inbox, "r204/TpvBoard_2026_12_04_09_10_00.twb", buildTwb([]));
  const summary = await run();
  assert.equal(summary.boards, 0);
  await stat(join(out, "b", "r204", "2026-12-04_091000", "index.html"));
  assert.match(await readFile(join(out, "index.html"), "utf8"), /Noch keine Tafelbilder/);
});

test("a filename without the board's pattern falls back to the last stroke time", async () => {
  const { inbox, out, log, run } = await setup();
  await upload(inbox, "r204/kopie.twb", buildTwb(strokes(3)));
  await run();
  // last stroke 08:00:02 UTC = 09:00:02 Vienna
  await stat(join(out, "b", "r204", "2026-12-04_090002", "index.html"));
  assert.ok(log.lines.some((l) => l.includes("kopie.twb") && l.includes("last stroke time")));
  assert.deepEqual((await run()).rendered, [], "fallback name is not re-rendered every run");
});

test("a broken upload is reported in _status.json and does not stop the run", async () => {
  const { inbox, out, run } = await setup();
  await uploadSample(inbox);
  const broken = join(inbox, "r204", "TpvBoard_2026_12_04_08_00_00.twb");
  await writeFile(broken, buildTwb(strokes(3)).slice(0, 20));
  const old = new Date(NOW - 20 * 60_000);
  await utimes(broken, old, old);
  const summary = await run();
  assert.equal(summary.boards, 1);
  const status = JSON.parse(await readFile(join(out, "_status.json"), "utf8"));
  assert.equal(status.failed.length, 1);
  assert.equal(status.failed[0].file, "r204/TpvBoard_2026_12_04_08_00_00.twb");
});

test("a missing or unwritable store or site stops the run", async () => {
  const { store, out, run } = await setup();
  await rm(store, { recursive: true });
  await assert.rejects(run(), BuildSetupError);
  await mkdir(store);
  await chmod(out, 0o555);
  try {
    // root ignores permissions; only check where they apply
    if (process.getuid?.() !== 0) await assert.rejects(run(), BuildSetupError);
  } finally {
    await chmod(out, 0o755);
  }
});

test("old asset versions are removed", async () => {
  const { out, run } = await setup();
  await mkdir(join(out, "assets"));
  await writeFile(join(out, "assets", "style.00000000.css"), "old");
  await run();
  const assets = await readdir(join(out, "assets"));
  assert.equal(assets.length, 2);
  assert.ok(!assets.includes("style.00000000.css"));
});

test("leftover temporary folders from a killed run are cleaned up", async () => {
  const { inbox, out, run } = await setup();
  await uploadSample(inbox);
  await mkdir(join(out, "b", "r204", `.tmp-${ID}-deadbeef`), { recursive: true });
  await run();
  assert.deepEqual(await readdir(join(out, "b", "r204")), [ID]);
});

test("boards from several board names share the index", async () => {
  const { inbox, out, run } = await setup();
  await uploadSample(inbox, "r204");
  await mkdir(join(inbox, "r105"));
  await copyFile(SAMPLE_PATH, join(inbox, "r105", SAMPLE));
  const t = new Date(NOW - 60_000);
  await utimes(join(inbox, "r105", SAMPLE), t, t);
  const summary = await run();
  assert.equal(summary.boards, 2);
  const index = await readFile(join(out, "index.html"), "utf8");
  assert.match(index, /b\/r105\//);
  assert.match(index, /b\/r204\//);
});
