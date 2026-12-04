/** HTML for the index page and the board pages. German UI text. All links are relative. */
import type { BoardMeta, Catalog } from "../archive/catalog.ts";
import { formatLocal } from "../archive/names.ts";

export interface Assets {
  /** Paths relative to the site root, e.g. `assets/style.1a2b3c4d.css`. */
  css: string;
  js: string;
}

export interface PageContext {
  catalog: Catalog;
  assets: Assets;
  /** Time zone for stroke times. */
  tz: string;
}

const SITE_TITLE = "Tafelarchiv";

export function indexPage({ catalog, assets, tz }: PageContext): string {
  const days = new Map<string, BoardMeta[]>();
  for (const meta of catalog.index) {
    const day = meta.savedAt.slice(0, 10);
    const list = days.get(day) ?? [];
    list.push(meta);
    days.set(day, list);
  }
  const count = catalog.index.length;
  const sections = [...days].map(
    ([day, list]) => `
<section class="day">
<h2><time datetime="${day}">${esc(longDate(day))}</time></h2>
<ul class="grid">${list.map((m) => card(m, tz)).join("")}
</ul>
</section>`,
  );
  const body =
    count === 0
      ? `<p class="empty">Noch keine Tafelbilder. Sobald eine Tafel gespeichert wird, erscheint sie hier.</p>`
      : sections.join("");
  return layout({
    title: SITE_TITLE,
    root: "",
    assets,
    bodyClass: "index",
    body: `
<header class="top">
<h1>${SITE_TITLE}</h1>
<p class="count">${count === 1 ? "1 Tafelbild" : `${count} Tafelbilder`}</p>
</header>
<main>${body}
</main>`,
  });
}

function card(m: BoardMeta, tz: string): string {
  const href = `b/${enc(m.board)}/${enc(m.id)}/`;
  const badge = m.warnings.length > 0 ? `<span class="badge" title="${esc(m.warnings.join("\n"))}">unvollständig</span>` : "";
  const versions = m.versions.length > 0 ? `<span class="versions">${m.versions.length + 1} Speicherstände</span>` : "";
  return `
<li><a class="card" href="${href}">
<span class="thumb"><img src="${href}thumb.svg" alt="" loading="lazy" width="${m.width}" height="${m.height}"></span>
<span class="info"><span class="name">${esc(m.board)}</span> <span class="time">${esc(drawnRange(m, tz))}</span>${badge}${versions}</span>
</a></li>`;
}

export function boardPage(meta: BoardMeta, { catalog, assets, tz }: PageContext): string {
  const root = "../../../";
  const { prev, next } = catalog.neighbours(meta);
  const link = (m: BoardMeta) => `../${enc(m.id)}/`;
  const day = meta.savedAt.slice(0, 10);
  const facts = [
    drawnRange(meta, tz),
    meta.strokes === 1 ? "1 Strich" : `${meta.strokes.toLocaleString("de-DE")} Striche`,
  ];

  const notices: string[] = [];
  if (meta.latest !== undefined) {
    notices.push(
      `<p class="notice">Ältere Speicherung dieser Tafel. <a href="../${enc(meta.latest)}/">Zur neuesten Fassung</a></p>`,
    );
  }
  if (meta.warnings.length > 0) {
    notices.push(
      `<div class="notice warn"><p>Diese Tafel enthält Inhalte, die noch nicht dargestellt werden können:</p><ul>${meta.warnings
        .map((w) => `<li>${esc(w)}</li>`)
        .join("")}</ul></div>`,
    );
  }
  if (meta.versions.length > 0) {
    notices.push(
      `<details class="notice"><summary>${meta.versions.length === 1 ? "1 ältere Speicherung" : `${meta.versions.length} ältere Speicherungen`}</summary><ul>${meta.versions
        .map((id) => `<li><a href="../${enc(id)}/">${esc(savedTime(id))}</a></li>`)
        .join("")}</ul></details>`,
    );
  }

  const title = `${meta.board} · ${shortDate(day)}`;
  return layout({
    title: `${title} – ${SITE_TITLE}`,
    root,
    assets,
    bodyClass: "board",
    script: true,
    body: `
<header class="bar">
<a class="back" href="${root}">← Alle Tafeln</a>
<div class="what">
<h1>${esc(meta.board)} <span class="date"><time datetime="${esc(meta.savedAt)}">${esc(longDate(day))}</time></span></h1>
<p class="facts">${facts.map(esc).join(" · ")}</p>
</div>
<nav class="actions" aria-label="Tafel">
${prev ? `<a href="${link(prev)}" rel="prev" title="Vorherige Tafel von ${esc(meta.board)}">← Vorherige</a>` : `<span class="disabled">← Vorherige</span>`}
${next ? `<a href="${link(next)}" rel="next" title="Nächste Tafel von ${esc(meta.board)}">Nächste →</a>` : `<span class="disabled">Nächste →</span>`}
<a href="board.svg" download="${esc(`${meta.board}_${meta.id}.svg`)}">SVG</a>
<a href="board.twb" download="${esc(`${meta.board}_${meta.id}.twb`)}">Original</a>
</nav>
</header>
${notices.join("\n")}
<main class="viewer" tabindex="0" aria-label="Tafelbild. Mausrad oder Plus/Minus zum Zoomen, ziehen zum Verschieben, 0 zum Einpassen.">
<img src="board.svg" alt="Tafelbild ${esc(meta.board)} vom ${esc(longDate(day))}" width="${meta.width}" height="${meta.height}" draggable="false">
<div class="zoom" aria-hidden="true"><button type="button" data-zoom="in" title="Vergrößern (+)">+</button><button type="button" data-zoom="out" title="Verkleinern (−)">−</button><button type="button" data-zoom="fit" title="Einpassen (0)">⤢</button></div>
</main>`,
  });
}

function layout(p: { title: string; root: string; assets: Assets; bodyClass: string; body: string; script?: boolean }): string {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(p.title)}</title>
<link rel="stylesheet" href="${p.root}${p.assets.css}">
${p.script ? `<script src="${p.root}${p.assets.js}" defer></script>\n` : ""}</head>
<body class="${p.bodyClass}">${p.body}
</body>
</html>
`;
}

/** `10:20–11:41` in `tz`, or the save time for a board without strokes. */
function drawnRange(m: BoardMeta, tz: string): string {
  if (m.drawnFrom === null || m.drawnTo === null) return `gespeichert ${m.savedAt.slice(11, 16)}`;
  const from = formatLocal(m.drawnFrom, tz);
  const to = formatLocal(m.drawnTo, tz);
  if (from.time === to.time) return from.time;
  return `${from.time}–${to.time}`;
}

/** `2026-12-04_101502` → `4.12.2026, 10:15:02`. */
function savedTime(id: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})/.exec(id);
  if (m === null) return id;
  return `${+m[3]!}.${+m[2]!}.${m[1]}, ${m[4]}:${m[5]}:${m[6]}`;
}

const longFmt = new Intl.DateTimeFormat("de-AT", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortFmt = new Intl.DateTimeFormat("de-AT", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });

function longDate(day: string): string {
  return longFmt.format(utcDay(day));
}

function shortDate(day: string): string {
  return shortFmt.format(utcDay(day));
}

function utcDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function enc(segment: string): string {
  return encodeURIComponent(segment);
}
