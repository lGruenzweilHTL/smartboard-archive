import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog, parseHidden, RENDERER_VERSION, type BoardMeta } from "../src/archive/catalog.ts";
import { boardPage, esc, indexPage, type PageContext } from "../src/site/pages.ts";

const assets = { css: "assets/style.11111111.css", js: "assets/viewer.22222222.js" };
const T = Date.UTC(2026, 11, 4, 9, 20, 0);

function meta(over: Partial<BoardMeta> = {}): BoardMeta {
  return {
    board: "r204",
    id: "2026-12-04_104407",
    file: "TpvBoard_2026_12_04_10_44_07.twb",
    savedAt: "2026-12-04T10:44:07",
    drawnFrom: T,
    drawnTo: T + 81 * 60_000,
    width: 3712,
    height: 8675,
    strokes: 1154,
    sha256: "0",
    renderer: RENDERER_VERSION,
    warnings: [],
    versions: [],
    ...over,
  };
}

function ctx(metas: BoardMeta[]): PageContext {
  return { catalog: buildCatalog(metas, parseHidden("")), assets, tz: "Europe/Vienna" };
}

test("escapes HTML special characters", () => {
  assert.equal(esc(`<a href="x">'&'</a>`), "&#60;a href=&#34;x&#34;&#62;&#39;&#38;&#39;&#60;/a&#62;");
});

test("escapes warnings on the index and the board page", () => {
  const m = meta({ warnings: ['2 unsupported item(s) in section \'i\' <img src=x onerror="alert(1)">'] });
  const c = ctx([m]);
  for (const html of [indexPage(c), boardPage(c.catalog.boards[0]!, c)]) {
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&#60;img src=x/);
  }
});

test("index groups by day with German dates, newest first, and shows the drawn time", () => {
  const html = indexPage(
    ctx([
      meta(),
      meta({ id: "2026-12-03_080000", savedAt: "2026-12-03T08:00:00", drawnFrom: T - 86_400_000, drawnTo: T - 86_400_000 }),
    ]),
  );
  assert.match(html, /<html lang="de">/);
  const today = html.indexOf("Freitag, 4. Dezember 2026");
  const yesterday = html.indexOf("Donnerstag, 3. Dezember 2026");
  assert.ok(today > 0 && yesterday > today, "newest day first");
  assert.match(html, /10:20–11:41/);
  assert.match(html, /<img src="b\/r204\/2026-12-04_104407\/thumb.svg" alt="" loading="lazy" width="3712" height="8675">/);
  assert.match(html, /2 Tafelbilder/);
});

test("index shows a warning badge only for boards with warnings", () => {
  assert.doesNotMatch(indexPage(ctx([meta()])), /class="badge"/);
  assert.match(indexPage(ctx([meta({ warnings: ["x"] })])), /class="badge"[^>]*>unvollständig/);
});

test("empty archive shows a message", () => {
  const html = indexPage(ctx([]));
  assert.match(html, /Noch keine Tafelbilder/);
  assert.match(html, /0 Tafelbilder/);
});

test("board page links assets, downloads and the index relative to its folder", () => {
  const c = ctx([meta()]);
  const html = boardPage(c.catalog.boards[0]!, c);
  assert.match(html, /<link rel="stylesheet" href="\.\.\/\.\.\/\.\.\/assets\/style\.11111111\.css">/);
  assert.match(html, /<script src="\.\.\/\.\.\/\.\.\/assets\/viewer\.22222222\.js" defer>/);
  assert.match(html, /<a class="back" href="\.\.\/\.\.\/\.\.\/">/);
  assert.match(html, /href="board.twb" download="r204_2026-12-04_104407.twb"/);
  assert.match(html, /href="board.svg" download="r204_2026-12-04_104407.svg"/);
  assert.match(html, /<img src="board.svg"[^>]* width="3712" height="8675"/);
  assert.match(html, /10:20–11:41 · 1\.154 Striche/);
});

test("pages are not indexed by search engines", () => {
  assert.match(indexPage(ctx([])), /<meta name="robots" content="noindex, nofollow">/);
});

test("board without strokes shows its save time", () => {
  const c = ctx([meta({ drawnFrom: null, drawnTo: null, strokes: 0 })]);
  assert.match(boardPage(c.catalog.boards[0]!, c), /gespeichert 10:44 · 0 Striche/);
});
