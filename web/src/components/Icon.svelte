<script lang="ts">
  const paths = {
    play: "M7 4.5v15l12-7.5z",
    pause: "M7 5v14M17 5v14",
    prev: "M6 5v14M19 5l-10 7 10 7z",
    next: "M18 5v14M5 5l10 7-10 7z",
    plus: "M12 5v14M5 12h14",
    minus: "M5 12h14",
    fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    back: "M15 5l-7 7 7 7",
    forward: "M9 5l7 7-7 7",
    download: "M12 4v11M7 11l5 5 5-5M5 20h14",
    search: "M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13zM15.5 15.5L20 20",
    calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
    list: "M5 6h14M5 12h14M5 18h14",
    warn: "M12 4l9 16H3zM12 10v4M12 17v.5",
    close: "M6 6l12 12M18 6L6 18",
    pages: "M7 4h10v16H7zM4 7v13h11",
  } as const;
  let { name, size = "1.4em" }: { name: keyof typeof paths; size?: string } = $props();
  const filled = $derived(name === "play");
</script>

<svg viewBox="0 0 24 24" width={size} height={size} fill={filled ? "currentColor" : "none"} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d={paths[name]} fill={name === "prev" || name === "next" ? "currentColor" : undefined} />
</svg>
