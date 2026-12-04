import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog, parseHidden, RENDERER_VERSION, type BoardMeta } from "../src/archive/catalog.ts";

function meta(board: string, id: string, drawnFrom: number | null, strokes = 3): BoardMeta {
  const [date, hms] = id.split("_") as [string, string];
  return {
    board,
    id,
    file: `${id}.twb`,
    savedAt: `${date}T${hms.slice(0, 2)}:${hms.slice(2, 4)}:${hms.slice(4, 6)}`,
    drawnFrom,
    drawnTo: drawnFrom,
    width: 100,
    height: 50,
    strokes,
    sha256: "0",
    renderer: RENDERER_VERSION,
    warnings: [],
    versions: [],
  };
}

const none = parseHidden("");
const ids = (list: BoardMeta[]) => list.map((m) => `${m.board}/${m.id}`);

test("saves with the same first stroke are versions of one session; the index shows the newest", () => {
  const cat = buildCatalog(
    [meta("r204", "2026-12-04_101502", 100), meta("r204", "2026-12-04_104407", 100), meta("r204", "2026-12-04_090000", 50)],
    none,
  );
  assert.deepEqual(ids(cat.index), ["r204/2026-12-04_104407", "r204/2026-12-04_090000"]);
  const head = cat.boards.find((m) => m.id === "2026-12-04_104407")!;
  assert.deepEqual(head.versions, ["2026-12-04_101502"]);
  const older = cat.boards.find((m) => m.id === "2026-12-04_101502")!;
  assert.equal(older.latest, "2026-12-04_104407");
  assert.deepEqual(older.versions, []);
});

test("the same first-stroke time on different boards is not one session", () => {
  const cat = buildCatalog([meta("r204", "2026-12-04_101502", 100), meta("r105", "2026-12-04_101502", 100)], none);
  assert.equal(cat.index.length, 2);
});

test("boards without strokes are left out of the index but keep a page", () => {
  const cat = buildCatalog([meta("r204", "2026-12-04_101502", null, 0), meta("r204", "2026-12-04_111502", null, 0)], none);
  assert.deepEqual(cat.index, []);
  assert.equal(cat.boards.length, 2);
});

test("hidden list removes a save, a bare ID, or a whole board", () => {
  const all = [meta("r204", "2026-12-04_101502", 1), meta("r204", "2026-12-04_111502", 2), meta("r105", "2026-12-04_121502", 3)];
  const only = (text: string) => ids(buildCatalog(all, parseHidden(text)).boards);
  assert.deepEqual(only("r204/2026-12-04_101502\n"), ["r105/2026-12-04_121502", "r204/2026-12-04_111502"]);
  assert.deepEqual(only("  2026-12-04_111502  # Schülername\n\n"), ["r105/2026-12-04_121502", "r204/2026-12-04_101502"]);
  assert.deepEqual(only("r204"), ["r105/2026-12-04_121502"]);
  assert.deepEqual(only("# r204"), ids(buildCatalog(all, none).boards));
});

test("hiding the newest save makes the previous one the index entry", () => {
  const all = [meta("r204", "2026-12-04_101502", 100), meta("r204", "2026-12-04_104407", 100)];
  const cat = buildCatalog(all, parseHidden("r204/2026-12-04_104407"));
  assert.deepEqual(ids(cat.index), ["r204/2026-12-04_101502"]);
});

test("neighbours are the previous and next session of the same board name", () => {
  const all = [
    meta("r204", "2026-12-01_080000", 1),
    meta("r204", "2026-12-02_080000", 2),
    meta("r204", "2026-12-02_090000", 2), // newer save of the 12-02 session
    meta("r105", "2026-12-03_080000", 3),
    meta("r204", "2026-12-04_080000", 4),
  ];
  const cat = buildCatalog(all, none);
  const find = (id: string) => cat.boards.find((m) => m.id === id)!;
  const n = cat.neighbours(find("2026-12-02_090000"));
  assert.equal(n.prev?.id, "2026-12-01_080000");
  assert.equal(n.next?.id, "2026-12-04_080000");
  assert.equal(cat.neighbours(find("2026-12-02_080000")).next?.id, "2026-12-04_080000", "older version uses its session");
  assert.equal(cat.neighbours(find("2026-12-01_080000")).prev, undefined);
});
