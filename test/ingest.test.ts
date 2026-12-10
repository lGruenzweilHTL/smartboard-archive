import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingest } from "../src/archive/ingest.ts";
import { memoryLog } from "../src/archive/log.ts";
import { buildTwb } from "./helpers.ts";

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);
const NAME = "TpvBoard_2026_12_04_10_44_07.twb";

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "ingest-"));
  const inbox = join(root, "inbox");
  const store = join(root, "store");
  await mkdir(join(inbox, "r204"), { recursive: true });
  await mkdir(store);
  const log = memoryLog();
  const run = (now = NOW) => ingest({ inbox, store, now, log });
  return { inbox, store, log, run };
}

async function upload(inbox: string, rel: string, bytes: Uint8Array, ageMs = 60_000) {
  const path = join(inbox, rel);
  await writeFile(path, bytes);
  const t = new Date(NOW - ageMs);
  await utimes(path, t, t);
}

const board = (n = 1) => buildTwb(Array.from({ length: n }, (_, i) => ({ points: [[i, i]] as Array<[number, number]> })));

test("copies a new upload into store", async () => {
  const { inbox, store, run } = await setup();
  await upload(inbox, `r204/${NAME}`, board());
  const result = await run();
  assert.deepEqual(result.stored, [`r204/${NAME}`]);
  assert.deepEqual(await readFile(join(store, "r204", NAME)), Buffer.from(board()));
  assert.deepEqual(await readdir(join(store, "r204")), [NAME.replace(".twb", ".meta.json"), NAME], "only the save and its meta, no temporary files");
});

test("an identical re-upload is not stored again", async () => {
  const { inbox, run } = await setup();
  await upload(inbox, `r204/${NAME}`, board());
  await run();
  assert.deepEqual((await run()).stored, []);
  // same content, new mtime: recognised by hash
  await upload(inbox, `r204/${NAME}`, board(), 30_000);
  assert.deepEqual((await run()).stored, []);
});

test("same name with different content keeps both, the new one with a hash suffix", async () => {
  const { inbox, store, run } = await setup();
  await upload(inbox, `r204/${NAME}`, board(1));
  await run();
  await upload(inbox, `r204/${NAME}`, board(2), 30_000);
  const result = await run();
  assert.equal(result.stored.length, 1);
  assert.match(result.stored[0]!, /^r204\/TpvBoard_2026_12_04_10_44_07_[0-9a-f]{8}\.twb$/);
  assert.equal((await readdir(join(store, "r204"))).filter((f) => f.endsWith(".twb")).length, 2);
  assert.deepEqual(await readFile(join(store, "r204", NAME)), Buffer.from(board(1)), "original untouched");
  assert.deepEqual((await run()).stored, [], "suffixed copy is recognised next run");
});

test("a file modified less than 10 seconds ago waits for the next run", async () => {
  const { inbox, store, run } = await setup();
  await upload(inbox, `r204/${NAME}`, board(), 5_000);
  const result = await run();
  assert.deepEqual(result.pending, [`r204/${NAME}`]);
  assert.deepEqual(await readdir(store), []);
});

test("a truncated file within 10 minutes is pending, not failed", async () => {
  const { inbox, run } = await setup();
  await upload(inbox, `r204/${NAME}`, board(3).slice(0, 30), 60_000);
  const result = await run();
  assert.deepEqual(result.pending, [`r204/${NAME}`]);
  assert.deepEqual(result.failed, []);
});

test("a truncated file older than 10 minutes is reported as failed", async () => {
  const { inbox, store, run } = await setup();
  await upload(inbox, `r204/${NAME}`, board(3).slice(0, 30), 11 * 60_000);
  const result = await run();
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0]!.file, `r204/${NAME}`);
  assert.match(result.failed[0]!.error, /truncated/);
  assert.deepEqual(await readdir(store), []);
});

test("ignores other files, dot files and invalid board folders", async () => {
  const { inbox, store, log, run } = await setup();
  await upload(inbox, "r204/notes.pdf", board());
  await upload(inbox, `r204/.${NAME}.part`, board());
  await mkdir(join(inbox, "Bad Name"));
  await upload(inbox, `Bad Name/${NAME}`, board());
  const result = await run();
  assert.deepEqual(result.stored, []);
  assert.deepEqual(await readdir(store), []);
  assert.ok(log.lines.some((l) => l.includes("Bad Name")));
});

test("fails loudly when store is missing", async () => {
  const { inbox, store, run } = await setup();
  await upload(inbox, `r204/${NAME}`, board());
  await import("node:fs/promises").then((fs) => fs.rm(store, { recursive: true }));
  await assert.rejects(run(), /ENOENT/);
});

test("writes <stem>.meta.json once, with the mtime as received", async () => {
  const { inbox, store, run } = await setup();
  const received = Date.UTC(2026, 11, 4, 9, 30, 0);
  await upload(inbox, "r204/Vektoren.twb", board(1), NOW - received);
  await run();
  const metaPath = join(store, "r204", "Vektoren.meta.json");
  assert.deepEqual(JSON.parse(await readFile(metaPath, "utf8")), { mtimeMs: received });
  // same name, new content, later mtime: its own meta; the first one is never rewritten
  await upload(inbox, "r204/Vektoren.twb", board(2), 30_000);
  const second = await run();
  assert.equal(second.stored.length, 1);
  assert.deepEqual(JSON.parse(await readFile(metaPath, "utf8")), { mtimeMs: received });
  const copy = second.stored[0]!.replace(/^r204\//, "").replace(/\.twb$/, ".meta.json");
  assert.deepEqual(JSON.parse(await readFile(join(store, "r204", copy), "utf8")), { mtimeMs: NOW - 30_000 });
});

test("settle time and parse give-up come from the settings", async () => {
  const { inbox, store } = await setup();
  const log = memoryLog();
  await upload(inbox, "r204/Neu.twb", board(1), 30_000);
  await upload(inbox, "r204/Kaputt.twb", new Uint8Array([1, 2, 3]), 4 * 60_000);
  const settings = { settleSec: 60, parseGiveupMin: 3 };
  const first = await ingest({ inbox, store, now: NOW, log, settings });
  assert.deepEqual(first.pending, ["r204/Neu.twb"]);
  assert.equal(first.failed.length, 1);
  const second = await ingest({ inbox, store, now: NOW, log, settings: { ...settings, settleSec: 10 } });
  assert.deepEqual(second.stored, ["r204/Neu.twb"]);
});
