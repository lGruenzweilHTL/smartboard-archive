// Zoom and pan for the board page. The SVG is an <img> moved with a CSS transform.
// Mouse wheel zooms at the cursor, drag pans, two fingers pinch, double-click or 0 fits, + and - zoom.
(() => {
  "use strict";
  const stage = document.querySelector(".viewer");
  const img = stage?.querySelector("img");
  if (!stage || !img) return;

  const MIN_SCALE_FACTOR = 0.5; // relative to the fitted scale
  const MAX_SCALE = 8; // relative to the board's own pixels
  const STEP = 1.25;

  let scale = 1;
  let x = 0;
  let y = 0;
  let fitScale = 1;

  // The page writes the board's size into width/height; an SVG's naturalWidth differs between browsers.
  const boardWidth = Number(img.getAttribute("width")) || 1;
  const boardHeight = Number(img.getAttribute("height")) || 1;
  const naturalWidth = () => boardWidth;
  const naturalHeight = () => boardHeight;

  function apply() {
    img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  function clamp() {
    const w = naturalWidth() * scale;
    const h = naturalHeight() * scale;
    const vw = stage.clientWidth;
    const vh = stage.clientHeight;
    // Keep the board on screen: centred when smaller than the stage, edges reachable when larger.
    x = w <= vw ? (vw - w) / 2 : Math.min(0, Math.max(vw - w, x));
    y = h <= vh ? (vh - h) / 2 : Math.min(0, Math.max(vh - h, y));
  }

  // Fit to the stage width; a tall board starts at its top. A very wide board fits its height.
  function fit() {
    const vw = stage.clientWidth;
    const vh = stage.clientHeight;
    const byWidth = vw / naturalWidth();
    const byHeight = vh / naturalHeight();
    fitScale = naturalHeight() * byWidth > vh && naturalWidth() > naturalHeight() ? Math.min(byWidth, byHeight) : byWidth;
    scale = fitScale;
    x = 0;
    y = 0;
    clamp();
    apply();
  }

  function zoomAt(factor, cx, cy) {
    // Zooming out stops once the whole board is visible (or at half the fit, if that is smaller).
    const whole = Math.min(stage.clientWidth / naturalWidth(), stage.clientHeight / naturalHeight());
    const min = Math.min(whole, fitScale * MIN_SCALE_FACTOR);
    const next = Math.min(MAX_SCALE, Math.max(min, scale * factor));
    const k = next / scale;
    x = cx - (cx - x) * k;
    y = cy - (cy - y) * k;
    scale = next;
    clamp();
    apply();
  }

  function zoomCentre(factor) {
    zoomAt(factor, stage.clientWidth / 2, stage.clientHeight / 2);
  }

  function local(event) {
    const r = stage.getBoundingClientRect();
    return [event.clientX - r.left, event.clientY - r.top];
  }

  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const [cx, cy] = local(event);
      // Trackpads send many small deltas; mouse wheels send large ones.
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      zoomAt(Math.exp(-delta * 0.002), cx, cy);
    },
    { passive: false },
  );

  // Pointer events cover mouse, pen and touch; two active pointers mean pinch.
  const pointers = new Map();
  let pinch = null;

  stage.addEventListener("pointerdown", (event) => {
    if (event.target instanceof HTMLButtonElement) return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, local(event));
    stage.classList.add("dragging");
    if (pointers.size === 2) pinch = pinchState();
  });

  stage.addEventListener("pointermove", (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const now = local(event);
    pointers.set(event.pointerId, now);
    if (pointers.size === 1) {
      x += now[0] - before[0];
      y += now[1] - before[1];
      clamp();
      apply();
    } else if (pointers.size === 2 && pinch) {
      const current = pinchState();
      x += current.cx - pinch.cx;
      y += current.cy - pinch.cy;
      zoomAt(current.distance / pinch.distance, current.cx, current.cy);
      pinch = current;
    }
  });

  function release(event) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) stage.classList.remove("dragging");
  }
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);

  function pinchState() {
    const [a, b] = [...pointers.values()];
    return {
      cx: (a[0] + b[0]) / 2,
      cy: (a[1] + b[1]) / 2,
      distance: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])),
    };
  }

  stage.addEventListener("dblclick", fit);

  stage.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const pan = 80;
    const actions = {
      "+": () => zoomCentre(STEP),
      "=": () => zoomCentre(STEP),
      "-": () => zoomCentre(1 / STEP),
      0: fit,
      ArrowUp: () => { y += pan; },
      ArrowDown: () => { y -= pan; },
      ArrowLeft: () => { x += pan; },
      ArrowRight: () => { x -= pan; },
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
    clamp();
    apply();
  });

  for (const button of stage.querySelectorAll("[data-zoom]")) {
    button.addEventListener("click", () => {
      const kind = button.getAttribute("data-zoom");
      if (kind === "in") zoomCentre(STEP);
      else if (kind === "out") zoomCentre(1 / STEP);
      else fit();
      stage.focus();
    });
  }

  let lastWidth = 0;
  new ResizeObserver(() => {
    // Refit on a width change only while the user has not zoomed away from the fit.
    const width = stage.clientWidth;
    if (Math.abs(scale - fitScale) < 1e-6 && width !== lastWidth) fit();
    else {
      clamp();
      apply();
    }
    lastWidth = width;
  }).observe(stage);

  function start() {
    img.style.width = `${boardWidth}px`;
    img.style.height = `${boardHeight}px`;
    stage.classList.add("ready");
    fit();
    stage.focus({ preventScroll: true });
  }
  if (img.complete) start();
  else img.addEventListener("load", start, { once: true });
})();
