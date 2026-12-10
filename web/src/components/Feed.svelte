<script lang="ts">
  import { onMount } from "svelte";
  import { errorText, loadIndex, thumbUrl } from "../lib/api.ts";
  import { filterItems, groupByWeek, prepare, type FeedItem } from "../lib/feed.ts";
  import { clock, dateTimeLabel, dayLabel, duration, parts } from "../lib/format.ts";
  import { location_, setQuery } from "../lib/router.svelte.ts";
  import { getSession } from "../lib/session.ts";
  import Calendar from "./Calendar.svelte";
  import Icon from "./Icon.svelte";

  let { cls }: { cls: string } = $props();

  const initial = new URLSearchParams(location_.search);
  let status = $state<"loading" | "error" | "ready">("loading");
  let error = $state("");
  let items = $state.raw<FeedItem[]>([]);
  let query = $state(initial.get("q") ?? "");
  let day = $state<string | null>(initial.get("tag"));
  let view = $state<"list" | "calendar">(initial.get("ansicht") === "kalender" ? "calendar" : "list");
  let cal = $state({ year: 0, month: 0 });
  let canGoUp = $state(true);

  async function load() {
    status = "loading";
    try {
      items = prepare(await loadIndex(cls));
      const anchor = day ? items.find((i) => i.day === day) : items[0];
      const p = anchor?.p ?? parts(Date.now());
      cal = { year: p.y, month: p.m };
      status = "ready";
    } catch (e) {
      error = errorText(e);
      status = "error";
    }
  }

  onMount(() => {
    document.title = `${cls.toUpperCase()} · Tafelarchiv`;
    void load();
    void getSession().then((s) => (canGoUp = !s.fixedClass));
  });

  const shown = $derived(filterItems(items, query, day));
  const groups = $derived(groupByWeek(shown));

  function sync() {
    setQuery({ q: query.trim() || null, tag: day, ansicht: view === "calendar" ? "kalender" : null });
  }
  function pickDay(key: string) {
    day = key;
    view = "list";
    sync();
  }
  function clearDay() {
    day = null;
    sync();
  }
  const dayText = $derived(day ? (items.find((i) => i.day === day)?.entry.start ?? Date.parse(day)) : 0);
</script>

<main>
  <header>
    {#if canGoUp}
      <a class="icon-btn" href="/" aria-label="Zur Klassenauswahl" title="Klassen"><Icon name="back" /></a>
    {/if}
    <h1>{cls.toUpperCase()}</h1>
  </header>

  {#if status === "loading"}
    <div class="state" role="status"><div class="spinner"></div><p>Stunden werden geladen …</p></div>
  {:else if status === "error"}
    <div class="state">
      <p class="err">{error}</p>
      <button class="btn" onclick={load}>Erneut versuchen</button>
    </div>
  {:else if items.length === 0}
    <div class="state">
      <p><strong>Noch keine Stunden vorhanden.</strong></p>
      <p>Sobald an der Tafel auf „Speichern“ getippt wird, erscheint die Stunde hier innerhalb einer Minute.</p>
    </div>
  {:else}
    <div class="tools">
      <label class="search">
        <Icon name="search" />
        <input type="search" placeholder="Suchen: Titel, Datum, KW …" bind:value={query} oninput={sync} aria-label="Suchen" />
      </label>
      <div class="toggle" role="group" aria-label="Ansicht">
        <button class:active={view === "list"} onclick={() => ((view = "list"), sync())}><Icon name="list" /> Liste</button>
        <button class:active={view === "calendar"} onclick={() => ((view = "calendar"), sync())}><Icon name="calendar" /> Kalender</button>
      </div>
    </div>

    {#if day}
      <p class="chip">
        Tag: {dayLabel(dayText)}
        <button class="icon-btn" onclick={clearDay} aria-label="Tagesfilter entfernen"><Icon name="close" size="1.1em" /></button>
      </p>
    {/if}

    {#if view === "calendar"}
      <Calendar {cls} {items} year={cal.year} month={cal.month} onmonth={(y, m) => (cal = { year: y, month: m })} onday={pickDay} />
    {:else if shown.length === 0}
      <div class="state"><p>Keine Stunden gefunden{query.trim() ? ` für „${query.trim()}“` : ""}.</p></div>
    {:else}
      {#each groups as g (g.key)}
        <section>
          <h2>{g.label}</h2>
          <ul>
            {#each g.items as item (item.entry.id)}
              {@const e = item.entry}
              <li>
                <a href="/c/{encodeURIComponent(cls)}/{encodeURIComponent(e.id)}">
                  <div class="thumb">
                    <img src={thumbUrl(cls, e.board, e.id)} alt="" loading="lazy" />
                    {#if e.warnings.length > 0 || e.approx}
                      <span class="badge" title={[...e.warnings, e.approx ? "Löschen und Verschieben nur ungefähr datiert." : ""].filter(Boolean).join(" ")}><Icon name="warn" size="1.1em" /> Hinweis</span>
                    {/if}
                  </div>
                  <div class="info">
                    <strong>{e.title ?? dateTimeLabel(e.start)}</strong>
                    <span>{dayLabel(e.start)} · {clock(e.start)}–{clock(e.lastStroke ?? e.end)}</span>
                    <span class="muted">{duration((e.lastStroke ?? e.end) - e.start)} · {e.pages.length === 1 ? "1 Seite" : `${e.pages.length} Seiten`}</span>
                  </div>
                </a>
              </li>
            {/each}
          </ul>
        </section>
      {/each}
    {/if}
  {/if}
</main>

<style>
  main {
    max-width: 72rem;
    margin: 0 auto;
    padding: 1rem 1rem 4rem;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  h1 {
    margin: 0;
    font-size: 1.6rem;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-bottom: 1rem;
  }
  .search {
    flex: 1 1 16rem;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: var(--touch);
    padding: 0 1rem;
    background: var(--surface);
    border-radius: 0.9rem;
    box-shadow: var(--shadow);
    color: var(--muted);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--ink);
    height: var(--touch);
  }
  .toggle {
    display: flex;
    padding: 0.2rem;
    background: var(--track);
    border-radius: 0.9rem;
  }
  .toggle button {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-height: calc(var(--touch) - 0.4rem);
    padding: 0 1rem;
    border: 0;
    border-radius: 0.7rem;
    background: none;
    color: var(--ink);
    cursor: pointer;
  }
  .toggle button.active {
    background: var(--surface);
    box-shadow: var(--shadow);
    font-weight: 600;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin: 0 0 1rem;
    padding: 0 0 0 1rem;
    background: color-mix(in srgb, var(--accent) 14%, var(--surface));
    border-radius: 1.5rem;
  }
  section {
    margin-bottom: 1.5rem;
  }
  h2 {
    margin: 1.25rem 0 0.6rem;
    font-size: 1rem;
    color: var(--muted);
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
    gap: 1.1rem;
  }
  li a {
    display: block;
    color: inherit;
    text-decoration: none;
    background: var(--surface);
    border-radius: 1rem;
    overflow: hidden;
    box-shadow: var(--shadow);
    transition: box-shadow 0.15s;
  }
  li a:hover {
    box-shadow: var(--shadow-lg);
  }
  .thumb {
    position: relative;
    aspect-ratio: 16 / 9;
    background: var(--track);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .badge {
    position: absolute;
    right: 0.5rem;
    top: 0.5rem;
    display: flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.15rem 0.6rem;
    border-radius: 1rem;
    background: var(--warn-bg);
    color: var(--warn-ink);
    font-size: 0.85rem;
  }
  .info {
    display: grid;
    gap: 0.1rem;
    padding: 0.8rem 1rem 0.95rem;
  }
  .info strong {
    font-size: 1.1rem;
  }
  .muted {
    color: var(--muted);
    font-size: 0.9rem;
  }
  .state {
    display: grid;
    justify-items: center;
    gap: 0.75rem;
    padding: 4rem 1rem;
    color: var(--muted);
    text-align: center;
  }
  .state p {
    margin: 0;
  }
</style>
