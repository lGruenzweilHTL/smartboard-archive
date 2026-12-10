<script lang="ts">
  import type { Bbox } from "$model/data.ts";
  import type { Scene, View } from "../lib/scene.ts";

  interface Props {
    scene: Scene;
    page: number;
    time: number;
    dim: boolean;
    lessonStart: number;
    /** Page-coordinate bounds to fit, per page. */
    boundsOf: (page: number) => Bbox;
  }
  let { scene, page, time, dim, lessonStart, boundsOf }: Props = $props();

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let width = 0;
  let height = 0;
  let view: View = { k: 1, x: 0, y: 0 };
  let fitK = 1;
  let zoomed = false;
  const savedViews = new Map<number, { view: View; zoomed: boolean }>();
  let currentPage = -1;
  let raf = 0;
  let version = $state(0);

  export function fit() {
    const b = boundsOf(page);
    const pad = 24;
    const bw = Math.max(1, b[2] - b[0]);
    const bh = Math.max(1, b[3] - b[1]);
    fitK = Math.min((width - pad * 2) / bw, (height - pad * 2) / bh);
    if (!(fitK > 0)) fitK = 1;
    view = { k: fitK, x: (width - bw * fitK) / 2 - b[0] * fitK, y: (height - bh * fitK) / 2 - b[1] * fitK };
    zoomed = false;
    schedule();
  }

  export function zoomBy(factor: number) {
    zoomAt(factor, width / 2, height / 2);
  }

  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      paint();
    });
  }

  function paint() {
    if (!canvas || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scene.draw(ctx, width, height, view, page, time, { lessonStart, dim });
  }

  // Redraw whenever an input changes.
  $effect(() => {
    void [scene, page, time, dim, lessonStart, version];
    schedule();
  });

  // Page switch: remember the old view, restore or fit the new one.
  $effect(() => {
    const p = page;
    if (p === currentPage) return;
    if (currentPage >= 0) savedViews.set(currentPage, { view: { ...view }, zoomed });
    currentPage = p;
    const saved = savedViews.get(p);
    if (width > 0) {
      if (saved) {
        view = { ...saved.view };
        zoomed = saved.zoomed;
        schedule();
      } else fit();
    }
  });

  $effect(() => {
    scene.onImage = () => version++;
    return () => (scene.onImage = () => {});
  });

  $effect(() => {
    const ro = new ResizeObserver(() => {
      const first = width === 0;
      const oldW = width;
      const oldH = height;
      width = host.clientWidth;
      height = host.clientHeight;
      if (width === 0 || height === 0) return;
      if (first || !zoomed) fit();
      else {
        // Keep the centre of the picture where it is.
        view.x += (width - oldW) / 2;
        view.y += (height - oldH) / 2;
        schedule();
      }
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  });

  const MAX_K = 16;
  function zoomAt(factor: number, cx: number, cy: number) {
    const next = Math.min(MAX_K, Math.max(fitK * 0.25, view.k * factor));
    const f = next / view.k;
    view = { k: next, x: cx - (cx - view.x) * f, y: cy - (cy - view.y) * f };
    zoomed = Math.abs(next - fitK) > 1e-6;
    schedule();
  }

  function local(e: PointerEvent | WheelEvent): [number, number] {
    const r = host.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  function onwheel(e: WheelEvent) {
    e.preventDefault();
    const [cx, cy] = local(e);
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(Math.exp(-delta * 0.002), cx, cy);
  }

  $effect(() => {
    host.addEventListener("wheel", onwheel, { passive: false });
    return () => host.removeEventListener("wheel", onwheel);
  });

  const pointers = new Map<number, [number, number]>();
  let pinch: { cx: number; cy: number; d: number } | null = null;
  let dragging = $state(false);

  function pinchState() {
    const [a, b] = [...pointers.values()] as [[number, number], [number, number]];
    return { cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, d: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) };
  }

  function onpointerdown(e: PointerEvent) {
    host.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    dragging = true;
    if (pointers.size === 2) pinch = pinchState();
  }
  function onpointermove(e: PointerEvent) {
    const before = pointers.get(e.pointerId);
    if (!before) return;
    const now = local(e);
    pointers.set(e.pointerId, now);
    if (pointers.size === 1) {
      view = { ...view, x: view.x + now[0] - before[0], y: view.y + now[1] - before[1] };
      zoomed = true;
      schedule();
    } else if (pointers.size === 2 && pinch) {
      const cur = pinchState();
      view = { ...view, x: view.x + cur.cx - pinch.cx, y: view.y + cur.cy - pinch.cy };
      zoomAt(cur.d / pinch.d, cur.cx, cur.cy);
      pinch = cur;
    }
  }
  function onpointerup(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) dragging = false;
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const pan = 80;
    const actions: Record<string, () => void> = {
      "+": () => zoomBy(1.25),
      "=": () => zoomBy(1.25),
      "-": () => zoomBy(0.8),
      "0": fit,
      ArrowUp: () => ((view = { ...view, y: view.y + pan }), (zoomed = true)),
      ArrowDown: () => ((view = { ...view, y: view.y - pan }), (zoomed = true)),
    };
    const a = actions[e.key];
    if (!a) return;
    e.preventDefault();
    a();
    schedule();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  class="stage"
  class:dragging
  bind:this={host}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
  ondblclick={fit}
  {onkeydown}
  role="application"
  aria-label="Tafelbild"
  tabindex="0"
>
  <canvas bind:this={canvas}></canvas>
</div>

<style>
  .stage {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
    cursor: grab;
    outline: none;
    user-select: none;
  }
  .stage.dragging {
    cursor: grabbing;
  }
  canvas {
    width: 100%;
    height: 100%;
    display: block;
  }
</style>
