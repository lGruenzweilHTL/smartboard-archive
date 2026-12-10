<script lang="ts">
  import { onMount } from "svelte";
  import type { BoardData, LessonEntry, LessonRef, SaveData } from "$model/data.ts";
  import { buildTimeline, nextChapter, prevChapter, timeToX, xToTime, type Timeline as TimelineData } from "$model/timeline.ts";
  import { boardBase, errorText, fileUrl, loadBoard, loadIndex } from "../lib/api.ts";
  import { clock, clockSeconds, dateTimeLabel, dayLabel, duration, longDate } from "../lib/format.ts";
  import { navigate } from "../lib/router.svelte.ts";
  import { Scene } from "../lib/scene.ts";
  import { getSession } from "../lib/session.ts";
  import Icon from "./Icon.svelte";
  import Stage from "./Stage.svelte";
  import Timeline from "./Timeline.svelte";

  let { cls, lessonId }: { cls: string; lessonId: string } = $props();

  const GAP_MS = 2 * 60 * 1000;
  const COLLAPSED_WIDTH = 40;
  const STROKE_STEP_MS = 140;

  interface Ready {
    entry: LessonEntry;
    lesson: LessonRef;
    board: BoardData;
    scene: Scene;
    tl: TimelineData;
    chapters: number[];
    saves: SaveData[];
    lastSave: SaveData | null;
    /** Draw events (appear times) of the lesson, ascending. */
    drawTimes: number[];
    /** Which page was drawn on when, for following. */
    follow: { appear: number; page: number }[];
    prev: LessonEntry | null;
    next: LessonEntry | null;
  }

  let status = $state<"loading" | "error" | "ready">("loading");
  let error = $state("");
  let r = $state.raw<Ready | null>(null);

  let time = $state(0);
  let page = $state(0);
  let playing = $state(false);
  let speed = $state<"stroke" | 10 | 60>("stroke");
  let dim = $state(true);
  let notice = $state(true);
  let fixedClass = $state<string | null>(null);
  let busy = $state<string | null>(null);
  let downloadError = $state("");
  let stage: Stage | undefined = $state();
  let menu: HTMLDetailsElement | undefined = $state();

  onMount(() => {
    void load();
    void getSession().then((s) => (fixedClass = s.fixedClass));
    return () => stop();
  });

  async function load() {
    status = "loading";
    try {
      const index = await loadIndex(cls);
      const i = index.findIndex((e) => e.id === lessonId);
      if (i < 0) throw new Error("Diese Stunde wurde nicht gefunden.");
      const entry = index[i]!;
      const { board, points } = await loadBoard(cls, entry.board);
      const lesson = board.lessons.find((l) => l.id === lessonId);
      if (!lesson) throw new Error("Diese Stunde fehlt in den Tafeldaten.");
      const scene = new Scene(board, points, boardBase(cls, entry.board));
      const onPages = (o: { page: number }) => lesson.pages.includes(o.page);
      const objs = [...board.strokes, ...board.shapes].filter(onPages).filter((o) => o.appear >= lesson.start && o.appear <= lesson.end);
      const drawTimes = objs.map((o) => o.appear).sort((a, b) => a - b);
      const follow = objs.filter((o) => !o.approx).map((o) => ({ appear: o.appear, page: o.page })).sort((a, b) => a.appear - b.appear);
      const nextStart = board.lessons.filter((l) => l.start > lesson.start).reduce((m, l) => Math.min(m, l.start), Infinity);
      const lessonSaves = board.saves.filter((s) => s.at >= lesson.start && s.at < nextStart);
      const chapters = board.chapters.filter((c) => c > lesson.start && c <= lesson.end);
      const activity = [...drawTimes, ...lessonSaves.map((s) => s.at)].sort((a, b) => a - b);
      r = {
        entry,
        lesson,
        board,
        scene,
        tl: buildTimeline(lesson.start, lesson.end, activity, GAP_MS, COLLAPSED_WIDTH),
        chapters,
        saves: lessonSaves,
        lastSave: lessonSaves[lessonSaves.length - 1] ?? board.saves[board.saves.length - 1] ?? null,
        drawTimes,
        follow,
        prev: index[i + 1] ?? null,
        next: index[i - 1] ?? null,
      };
      time = lesson.end;
      page = pageAt(lesson.end) ?? lesson.pages[0] ?? 0;
      lastFollowed = page;
      status = "ready";
      document.title = `${entry.title ?? dateTimeLabel(entry.start)} · Tafelarchiv`;
    } catch (e) {
      error = errorText(e);
      status = "error";
    }
  }

  function pageAt(t: number): number | null {
    if (!r) return null;
    const f = r.follow;
    let lo = 0;
    let hi = f.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (f[mid]!.appear <= t) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found >= 0 ? f[found]!.page : (r.lesson.pages[0] ?? null);
  }

  let lastFollowed = -1;
  function setTime(t: number) {
    if (!r) return;
    time = Math.min(r.lesson.end, Math.max(r.lesson.start, t));
    const p = pageAt(time);
    // Only jump when the drawing moved to another page, so a tab the user picked stays until then.
    if (p !== null && p !== lastFollowed) {
      lastFollowed = p;
      page = p;
    }
  }

  // Playback.
  let raf = 0;
  let last = 0;
  let acc = 0;
  function tick(now: number) {
    if (!playing || !r) return;
    const dt = Math.min(100, now - last);
    last = now;
    if (speed === "stroke") {
      acc += dt;
      if (acc >= STROKE_STEP_MS) {
        acc = 0;
        const n = r.drawTimes.find((t) => t > time);
        if (n === undefined) return finish();
        setTime(n);
      }
    } else {
      const x = timeToX(r.tl, time) + (dt / 1000) * speed;
      if (x >= r.tl.width) return finish();
      setTime(xToTime(r.tl, x));
    }
    raf = requestAnimationFrame(tick);
  }
  function finish() {
    if (r) setTime(r.lesson.end);
    stop();
  }
  function play() {
    if (!r) return;
    if (time >= r.lesson.end) {
      lastFollowed = -1;
      setTime(r.lesson.start);
    }
    playing = true;
    last = performance.now();
    acc = 0;
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    playing = false;
    cancelAnimationFrame(raf);
  }
  const toggle = () => (playing ? stop() : play());

  function chapterStep(dir: 1 | -1) {
    if (!r) return;
    if (dir > 0) setTime(nextChapter(r.chapters, time) ?? r.lesson.end);
    else setTime(prevChapter(r.chapters, time) ?? r.lesson.start);
  }

  function onwindowkeydown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SUMMARY")) return;
    if (e.key === " ") {
      e.preventDefault();
      toggle();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      chapterStep(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      chapterStep(-1);
    } else if (e.key === "0") stage?.fit();
  }
  function onwindowkeyup(e: KeyboardEvent) {
    if (e.key === " ") e.preventDefault(); // a focused button would otherwise click again
  }

  async function downloadPng(p: number) {
    if (!r) return;
    busy = `png${p}`;
    downloadError = "";
    try {
      const blob = await r.scene.renderPng(p, r.lesson.end, r.lesson.end);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${cls}_${lessonId}_seite-${p + 1}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      if (menu) menu.open = false;
    } catch (e) {
      downloadError = errorText(e);
    } finally {
      busy = null;
    }
  }

  const title = $derived(r ? (r.entry.title ?? dateTimeLabel(r.entry.start)) : "");
  const warnings = $derived(r ? r.entry.warnings : []);
  const showNotice = $derived(!!r && notice && (warnings.length > 0 || r.entry.approx));
</script>

<svelte:window onkeydown={onwindowkeydown} onkeyup={onwindowkeyup} onclick={(e) => { if (menu?.open && !menu.contains(e.target as Node)) menu.open = false; }} />

<div class="player">
  <header class="bar">
    <a class="icon-btn" href="/c/{encodeURIComponent(cls)}/" aria-label="Zurück zur Übersicht" title="Zur Übersicht">
      <Icon name="back" />
    </a>
    <div class="heading">
      {#if r}
        <h1>{title}</h1>
        <p>{longDate(r.entry.start)} · {clock(r.entry.start)}–{clock(r.entry.lastStroke ?? r.entry.end)} · {duration((r.entry.lastStroke ?? r.entry.end) - r.entry.start)}</p>
      {:else}
        <h1>Stunde</h1>
      {/if}
    </div>
    {#if r}
      <nav class="lesson-nav" aria-label="Andere Stunden">
        {#if r.prev}
          <a class="icon-btn" href="/c/{encodeURIComponent(cls)}/{encodeURIComponent(r.prev.id)}" title="Vorherige Stunde: {r.prev.title ?? dayLabel(r.prev.start)}" aria-label="Vorherige Stunde">
            <Icon name="back" /><span class="hide-narrow">Vorherige</span>
          </a>
        {:else}
          <span class="icon-btn disabled"><Icon name="back" /><span class="hide-narrow">Vorherige</span></span>
        {/if}
        {#if r.next}
          <a class="icon-btn" href="/c/{encodeURIComponent(cls)}/{encodeURIComponent(r.next.id)}" title="Nächste Stunde: {r.next.title ?? dayLabel(r.next.start)}" aria-label="Nächste Stunde">
            <span class="hide-narrow">Nächste</span><Icon name="forward" />
          </a>
        {:else}
          <span class="icon-btn disabled"><span class="hide-narrow">Nächste</span><Icon name="forward" /></span>
        {/if}
      </nav>
      <details class="menu" bind:this={menu}>
        <summary class="icon-btn"><Icon name="download" /><span class="hide-narrow">Herunterladen</span></summary>
        <div class="popover">
          {#each r.lesson.pages as p (p)}
            <button onclick={() => downloadPng(p)} disabled={busy !== null}>{busy === `png${p}` ? "Wird erzeugt …" : `Seite ${p + 1} als PNG`}</button>
          {/each}
          {#if r.lastSave}
            <a href={fileUrl(cls, r.entry.board, r.lastSave.twb)} download={r.lastSave.twb}>Tafeldatei (.twb) vom {dayLabel(r.lastSave.at)}, {clock(r.lastSave.at)}</a>
          {/if}
          {#if downloadError}<p class="err">{downloadError}</p>{/if}
        </div>
      </details>
    {/if}
  </header>

  {#if showNotice && r}
    <div class="notice" role="status">
      <Icon name="warn" />
      <span>
        {#each warnings as w}{w}{" "}{/each}
        {#if r.entry.approx}Gelöschtes und Verschobenes ist nur ungefähr datiert.{/if}
      </span>
      <button class="icon-btn" onclick={() => (notice = false)} aria-label="Hinweis schließen"><Icon name="close" /></button>
    </div>
  {/if}

  {#if status === "loading"}
    <div class="state" role="status"><div class="spinner"></div><p>Stunde wird geladen …</p></div>
  {:else if status === "error"}
    <div class="state">
      <p class="err">{error}</p>
      <div class="row">
        <button class="btn" onclick={load}>Erneut versuchen</button>
        <a class="btn ghost" href="/c/{encodeURIComponent(cls)}/">Zur Übersicht</a>
      </div>
    </div>
  {:else if r}
    <div class="board">
      <Stage bind:this={stage} scene={r.scene} {page} {time} {dim} lessonStart={r.lesson.start} boundsOf={(p) => r!.scene.boundsFor(p, r!.lesson.end)} />
      {#if r.lesson.pages.length > 1}
        <div class="tabs" role="tablist" aria-label="Seiten">
          {#each r.lesson.pages as p (p)}
            <button role="tab" aria-selected={p === page} class:active={p === page} onclick={() => (page = p)}>Seite {p + 1}</button>
          {/each}
        </div>
      {/if}
      <div class="zoom">
        <button class="icon-btn" onclick={() => stage?.zoomBy(1.4)} aria-label="Vergrößern" title="Vergrößern"><Icon name="plus" /></button>
        <button class="icon-btn" onclick={() => stage?.zoomBy(1 / 1.4)} aria-label="Verkleinern" title="Verkleinern"><Icon name="minus" /></button>
        <button class="icon-btn" onclick={() => stage?.fit()} aria-label="Einpassen" title="Einpassen (0)"><Icon name="fit" /></button>
      </div>
      <label class="dim"><input type="checkbox" bind:checked={dim} /> Früheres abblenden</label>
    </div>

    <footer class="controls">
      <Timeline tl={r.tl} {time} chapters={r.chapters} saves={r.saves} onseek={(t) => setTime(t)} />
      <div class="row">
        <div class="transport">
          <button class="icon-btn" onclick={() => chapterStep(-1)} aria-label="Voriges Kapitel" title="Voriges Kapitel (←)"><Icon name="prev" /></button>
          <button class="icon-btn play" onclick={toggle} aria-label={playing ? "Pause" : "Abspielen"} title={playing ? "Pause (Leertaste)" : "Abspielen (Leertaste)"}><Icon name={playing ? "pause" : "play"} size="1.8em" /></button>
          <button class="icon-btn" onclick={() => chapterStep(1)} aria-label="Nächstes Kapitel" title="Nächstes Kapitel (→)"><Icon name="next" /></button>
        </div>
        <div class="speeds" role="group" aria-label="Geschwindigkeit">
          <button class:active={speed === "stroke"} onclick={() => (speed = "stroke")}>Strich für Strich</button>
          <button class:active={speed === 10} onclick={() => (speed = 10)}>10×</button>
          <button class:active={speed === 60} onclick={() => (speed = 60)}>60×</button>
        </div>
        <div class="clock" aria-live="off">{clockSeconds(time)}</div>
      </div>
    </footer>
  {/if}
</div>

<style>
  .player {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
  }
  .heading {
    flex: 1;
    min-width: 0;
  }
  .heading h1 {
    margin: 0;
    font-size: 1.15rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .heading p {
    margin: 0;
    font-size: 0.85rem;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lesson-nav {
    display: flex;
    gap: 0.25rem;
  }
  .menu {
    position: relative;
  }
  .menu summary {
    list-style: none;
  }
  .menu summary::-webkit-details-marker {
    display: none;
  }
  .popover {
    position: absolute;
    right: 0;
    top: calc(100% + 0.4rem);
    z-index: 20;
    min-width: 17rem;
    display: grid;
    gap: 0.25rem;
    padding: 0.5rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 0.9rem;
    box-shadow: var(--shadow-lg);
  }
  .popover button,
  .popover a {
    min-height: var(--touch);
    display: flex;
    align-items: center;
    padding: 0 0.9rem;
    border: 0;
    border-radius: 0.6rem;
    background: none;
    color: var(--ink);
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }
  .popover button:hover,
  .popover a:hover {
    background: var(--hover);
  }
  .notice {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.35rem 0.75rem;
    background: var(--warn-bg);
    color: var(--warn-ink);
    font-size: 0.9rem;
  }
  .notice span {
    flex: 1;
  }
  .board {
    position: relative;
    flex: 1;
    min-height: 0;
    background: #2a2f33;
  }
  .tabs {
    position: absolute;
    left: 0.75rem;
    top: 0.75rem;
    display: flex;
    gap: 0.25rem;
    padding: 0.25rem;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    border-radius: 0.9rem;
    box-shadow: var(--shadow);
    max-width: calc(100% - 7rem);
    overflow-x: auto;
  }
  .tabs button {
    min-height: calc(var(--touch) - 0.5rem);
    padding: 0 1rem;
    border: 0;
    border-radius: 0.65rem;
    background: none;
    font: inherit;
    color: var(--ink);
    cursor: pointer;
    white-space: nowrap;
  }
  .tabs button.active {
    background: var(--accent);
    color: white;
  }
  .zoom {
    position: absolute;
    right: 0.75rem;
    top: 0.75rem;
    display: grid;
    gap: 0.25rem;
    padding: 0.25rem;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    border-radius: 0.9rem;
    box-shadow: var(--shadow);
  }
  .dim {
    position: absolute;
    left: 0.75rem;
    bottom: 0.75rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: var(--touch);
    padding: 0 1rem;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    border-radius: 0.9rem;
    box-shadow: var(--shadow);
    cursor: pointer;
  }
  .dim input {
    width: 1.3rem;
    height: 1.3rem;
    accent-color: var(--accent);
  }
  .controls {
    padding: 0.5rem 0.75rem calc(0.6rem + env(safe-area-inset-bottom));
    background: var(--surface);
    border-top: 1px solid var(--line);
  }
  .row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    justify-content: space-between;
  }
  .transport {
    display: flex;
    gap: 0.25rem;
    align-items: center;
  }
  .play {
    background: var(--accent);
    color: white;
    width: 3.6rem;
    height: 3.6rem;
    border-radius: 50%;
  }
  .play:hover {
    background: var(--accent-strong);
  }
  .speeds {
    display: flex;
    background: var(--track);
    border-radius: 0.9rem;
    padding: 0.2rem;
  }
  .speeds button {
    min-height: calc(var(--touch) - 0.4rem);
    padding: 0 1rem;
    border: 0;
    border-radius: 0.7rem;
    background: none;
    font: inherit;
    color: var(--ink);
    cursor: pointer;
  }
  .speeds button.active {
    background: var(--surface);
    box-shadow: var(--shadow);
    font-weight: 600;
  }
  .clock {
    font-size: 1.6rem;
    font-variant-numeric: tabular-nums;
    min-width: 5.5rem;
    text-align: right;
  }
  .state {
    flex: 1;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 1rem;
    color: var(--muted);
  }
  .state .row {
    justify-content: center;
  }
  .disabled {
    opacity: 0.35;
    pointer-events: none;
  }
  @media (max-width: 640px) {
    .hide-narrow {
      display: none;
    }
    .clock {
      font-size: 1.3rem;
    }
  }
</style>
