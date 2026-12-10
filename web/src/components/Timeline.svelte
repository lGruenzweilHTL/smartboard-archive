<script lang="ts">
  import type { SaveData } from "$model/data.ts";
  import { timeToX, xToTime, type Timeline } from "$model/timeline.ts";
  import { clock, clockSeconds, duration } from "../lib/format.ts";

  interface Props {
    tl: Timeline;
    time: number;
    chapters: number[];
    saves: SaveData[];
    onseek: (t: number) => void;
  }
  let { tl, time, chapters, saves, onseek }: Props = $props();

  let track: HTMLDivElement;
  let scrubbing = $state(false);

  const pct = (t: number) => (tl.width > 0 ? (timeToX(tl, Math.min(t, tl.end)) / tl.width) * 100 : 0);

  function seekFrom(e: PointerEvent) {
    const r = track.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * tl.width;
    onseek(xToTime(tl, Math.min(tl.width, Math.max(0, x))));
  }
  function down(e: PointerEvent) {
    track.setPointerCapture(e.pointerId);
    scrubbing = true;
    seekFrom(e);
  }
  function move(e: PointerEvent) {
    if (scrubbing) seekFrom(e);
  }
  function up() {
    scrubbing = false;
  }
</script>

<div class="timeline">
  <div class="markers" aria-label="Kapitel und Speicherstände">
    {#each chapters as c, i (c)}
      <button class="chapter" style="left:{pct(c)}%" title="Kapitel {i + 1} · {clock(c)}" aria-label="Zu Kapitel {i + 1} springen, {clock(c)}" onclick={() => onseek(c)}>
        <svg viewBox="0 0 12 16" aria-hidden="true"><path d="M2 1v14M2 2h9l-3 3.5L11 9H2" /></svg>
      </button>
    {/each}
    {#each saves as s (s.id)}
      <button class="save" style="left:{pct(s.at)}%" title="Gespeichert {clock(s.at)}{s.title ? ` · ${s.title}` : ''}" aria-label="Zum Speicherstand {clock(s.at)} springen" onclick={() => onseek(Math.min(s.at, tl.end))}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1l5 5-5 5-5-5z" /></svg>
      </button>
    {/each}
  </div>
  <div class="track" bind:this={track} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} role="slider" tabindex="-1" aria-label="Zeitleiste" aria-valuemin={tl.start} aria-valuemax={tl.end} aria-valuenow={time} aria-valuetext={clockSeconds(time)}>
    {#each tl.segments as s (s.from)}
      <div class="seg" class:gap={s.collapsed} style="left:{(s.x0 / tl.width) * 100}%; width:{((s.x1 - s.x0) / tl.width) * 100}%" title={s.collapsed ? `Pause ${duration(s.to - s.from)}` : ''}></div>
    {/each}
    <div class="done" style="width:{pct(time)}%"></div>
    <div class="head" style="left:{pct(time)}%"><span></span></div>
  </div>
  <div class="labels"><span>{clock(tl.start)}</span><span>{clock(tl.end)}</span></div>
</div>

<style>
  .timeline {
    padding: 0 1.1rem;
  }
  .markers {
    position: relative;
    height: 2rem;
  }
  .markers button {
    position: absolute;
    bottom: 0;
    transform: translateX(-50%);
    width: 2.25rem;
    height: 2rem;
    display: grid;
    place-items: center;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    border-radius: 0.5rem;
  }
  .markers button:hover {
    background: var(--hover);
  }
  .chapter svg {
    width: 0.8rem;
    height: 1.05rem;
    fill: var(--accent);
    stroke: var(--accent);
    stroke-width: 1.4;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .save svg {
    width: 0.8rem;
    height: 0.8rem;
    fill: var(--warm);
  }
  .track {
    position: relative;
    height: 2.75rem;
    border-radius: 0.6rem;
    background: var(--track);
    cursor: pointer;
    touch-action: none;
    overflow: hidden;
  }
  .seg {
    position: absolute;
    top: 0;
    bottom: 0;
  }
  .seg + .seg {
    box-shadow: -1px 0 0 var(--bg);
  }
  .seg.gap {
    background: repeating-linear-gradient(135deg, transparent 0 5px, var(--bg) 5px 8px);
    opacity: 0.8;
  }
  .done {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--accent) 35%, transparent);
    pointer-events: none;
  }
  .head {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    pointer-events: none;
  }
  .head span {
    position: absolute;
    left: -1.5px;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--accent);
  }
  .labels {
    display: flex;
    justify-content: space-between;
    font-size: 0.8rem;
    color: var(--muted);
    padding-top: 0.2rem;
    font-variant-numeric: tabular-nums;
  }
</style>
