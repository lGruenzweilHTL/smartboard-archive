<script lang="ts">
  import type { FeedItem } from "../lib/feed.ts";
  import { thumbUrl } from "../lib/api.ts";
  import { MONTHS, WEEKDAYS } from "../lib/format.ts";
  import Icon from "./Icon.svelte";

  interface Props {
    cls: string;
    items: FeedItem[];
    year: number;
    month: number;
    onmonth: (y: number, m: number) => void;
    onday: (day: string) => void;
  }
  let { cls, items, year, month, onmonth, onday }: Props = $props();

  const pad = (n: number) => String(n).padStart(2, "0");

  const byDay = $derived.by(() => {
    const map = new Map<string, FeedItem[]>();
    for (const i of items) {
      const list = map.get(i.day);
      if (list) list.push(i);
      else map.set(i.day, [i]);
    }
    // First lesson of the day = earliest start.
    for (const list of map.values()) list.sort((a, b) => a.entry.start - b.entry.start);
    return map;
  });

  const cells = $derived.by(() => {
    const first = new Date(Date.UTC(year, month - 1, 1));
    const lead = (first.getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const out: ({ d: number; key: string } | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= days; d++) out.push({ d, key: `${year}-${pad(month)}-${pad(d)}` });
    return out;
  });

  function step(delta: number) {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    onmonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
  }
</script>

<section class="cal">
  <div class="head">
    <button class="icon-btn" onclick={() => step(-1)} aria-label="Voriger Monat"><Icon name="back" /></button>
    <h2>{MONTHS[month - 1]} {year}</h2>
    <button class="icon-btn" onclick={() => step(1)} aria-label="Nächster Monat"><Icon name="forward" /></button>
  </div>
  <div class="grid">
    {#each WEEKDAYS as w (w)}<div class="wd">{w}</div>{/each}
    {#each cells as c, i (i)}
      {#if !c}
        <div></div>
      {:else}
        {@const list = byDay.get(c.key)}
        {#if list}
          <button class="day has" onclick={() => onday(c.key)} aria-label="{c.d}. {MONTHS[month - 1]}: {list.length === 1 ? '1 Stunde' : `${list.length} Stunden`}">
            <img src={thumbUrl(cls, list[0]!.entry.board, list[0]!.entry.id)} alt="" loading="lazy" />
            <span class="n">{c.d}</span>
            <span class="count">{list.length}</span>
          </button>
        {:else}
          <div class="day"><span class="n">{c.d}</span></div>
        {/if}
      {/if}
    {/each}
  </div>
</section>

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.75rem;
  }
  h2 {
    margin: 0;
    font-size: 1.3rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 0.35rem;
  }
  .wd {
    text-align: center;
    color: var(--muted);
    font-size: 0.85rem;
    padding-bottom: 0.2rem;
  }
  .day {
    position: relative;
    aspect-ratio: 4 / 3;
    border-radius: 0.7rem;
    background: color-mix(in srgb, var(--surface) 55%, transparent);
    border: 0;
    padding: 0;
    overflow: hidden;
    text-align: left;
  }
  .day.has {
    background: var(--surface);
    box-shadow: var(--shadow);
    cursor: pointer;
  }
  .day.has:hover {
    box-shadow: var(--shadow-lg);
  }
  .day img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0.85;
  }
  .n {
    position: absolute;
    left: 0.35rem;
    top: 0.2rem;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--muted);
  }
  .has .n {
    padding: 0 0.35rem;
    border-radius: 0.4rem;
    background: color-mix(in srgb, var(--surface) 88%, transparent);
    color: var(--ink);
    left: 0.25rem;
    top: 0.25rem;
  }
  .count {
    position: absolute;
    right: 0.3rem;
    bottom: 0.3rem;
    min-width: 1.6rem;
    height: 1.6rem;
    padding: 0 0.35rem;
    display: grid;
    place-items: center;
    border-radius: 0.8rem;
    background: var(--accent);
    color: white;
    font-size: 0.85rem;
    font-weight: 600;
  }
</style>
