/**
 * thinking-orb — dot-sphere "Thinking…" loader: an SVG ball of dots spinning in
 * 3D with a moving light patch, plus a shimmering status label that crossfades
 * between steps. No dependencies. Injects its own CSS once.
 *
 * Importing this module touches no browser global: the shared animation loop,
 * the reduced-motion listener and the stylesheet are all set up on the first
 * `mountOrb()` / `createThinkingIndicator()` call, so it is safe to import in
 * SSR and Node. Mounting needs a DOM (it takes an element you already have).
 *
 * Usage:
 *   import { createThinkingIndicator } from 'grab-url/animations';
 *
 *   const indicator = createThinkingIndicator(document.querySelector('#status')!, {
 *     label: 'Thinking…',
 *   });
 *   indicator.setLabel('Searching the web…');   // crossfades
 *   indicator.destroy();                         // removes it and stops its animation
 *
 *   // Or cycle labels automatically:
 *   createThinkingIndicator(el, { steps: ['Thinking…', 'Reading web page…'], stepInterval: 2800 });
 *
 *   // Orb only, on an <svg> you already have:
 *   import { mountOrb } from 'grab-url/animations';
 *   const orb = mountOrb(svgEl, { dots: 88 });
 */

export interface OrbOptions {
  /** Number of dots on the sphere. Default 88. */
  dots?: number;
  /** Spin speed in radians per second. Default 0.6. */
  speed?: number;
  /** Strength of the moving light patch, 0 to about 1.6. Default 1. */
  pulse?: number;
  /** Tilt of the spin axis toward the viewer, in radians. Default 0.35. */
  tilt?: number;
  /** Dot colour. Defaults to currentColor, so it follows the CSS `color` of the svg. */
  color?: string;
}

export interface OrbHandle {
  readonly svg: SVGSVGElement;
  /** Draw one frame at time t (seconds). Called for you by the shared loop. */
  draw(t: number): void;
  /** Change one option. Changing `dots` rebuilds the dots. */
  set<K extends keyof OrbOptions>(key: K, value: NonNullable<OrbOptions[K]>): void;
  /** Stop animating and remove the dots. */
  destroy(): void;
}

export interface ThinkingOptions extends OrbOptions {
  /** First label. Default 'Thinking…'. */
  label?: string;
  /** Labels to cycle through automatically. Overrides `label` as the first label. */
  steps?: string[];
  /** Milliseconds between automatic steps. Default 2800. */
  stepInterval?: number;
  /** Orb size in CSS px. Default 26. */
  size?: number;
  /** Show the › chevron after the label. Default true. */
  chevron?: boolean;
  /** Turn the row into a button and call this on click (e.g. to expand reasoning). */
  onClick?: (ev: MouseEvent) => void;
}

export interface ThinkingHandle {
  readonly el: HTMLElement;
  readonly orb: OrbHandle;
  /** Crossfade to a new label. */
  setLabel(text: string): void;
  /** Start cycling through labels (stops any current cycle). */
  setSteps(steps: string[], interval?: number): void;
  /** Stop automatic cycling. */
  stopSteps(): void;
  /** Remove the indicator and stop its animation. */
  destroy(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STYLE_ID = 'thinking-orb-styles';
const FADE_MS = 380;
const STILL_T = 1.2; // frame shown when the viewer prefers reduced motion

const CSS = `
.to-row{display:inline-flex;align-items:center;gap:10px;font:inherit;color:inherit;background:none;border:0;padding:0;text-align:start}
button.to-row{cursor:pointer}
button.to-row:focus-visible{outline:2px solid currentColor;outline-offset:4px;border-radius:4px}
.to-orb{display:block;flex-shrink:0;color:var(--to-dot,#c9ccd3)}
.to-orb circle{fill:currentColor}
.to-lbl{display:grid}
.to-lbl>span{grid-area:1/1;white-space:nowrap;transition:opacity ${FADE_MS}ms ease}
.to-lbl>span.to-out{opacity:0}
.to-shimmer{background:linear-gradient(90deg,var(--to-muted,#8b9099) 0 35%,var(--to-bright,#f5f6f8) 50%,var(--to-muted,#8b9099) 65% 100%);background-size:220% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:to-shimmer 1.8s linear infinite}
@keyframes to-shimmer{from{background-position:180% 0}to{background-position:-80% 0}}
.to-chev{width:16px;height:16px;flex-shrink:0;fill:none;stroke:var(--to-muted,#8b9099);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
@media (prefers-reduced-motion:reduce){.to-shimmer{animation:none;background:none;color:var(--to-muted,#8b9099)}.to-lbl>span{transition:none}}
`;

function injectStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.appendChild(style);
}

/* ---------- one shared animation loop for every orb on the page ---------- */

const live = new Set<OrbHandle>();
let rafId = 0;
let startTime = 0;

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function tick(now: number): void {
  const t = reducedMotion() ? STILL_T : (now - startTime) / 1000;
  live.forEach((orb) => orb.draw(t));
  rafId = live.size && !reducedMotion() ? requestAnimationFrame(tick) : 0;
}

// Registered on the first orb, not at import: matchMedia does not exist in
// Node, and a listener added at module scope would also make the module a side
// effect that bundlers must keep.
let watchingMotion = false;

function watchReducedMotion(): void {
  if (watchingMotion || typeof matchMedia !== 'function') return;
  watchingMotion = true;
  const query = matchMedia('(prefers-reduced-motion: reduce)');
  query.addEventListener?.('change', () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    ensureLoop();
  });
}

function ensureLoop(): void {
  if (rafId || !live.size) return;
  watchReducedMotion();
  if (!startTime) startTime = performance.now();
  if (reducedMotion() || typeof requestAnimationFrame !== 'function') {
    live.forEach((orb) => orb.draw(STILL_T));
    return;
  }
  rafId = requestAnimationFrame(tick);
}

function nextFrame(fn: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn);
  else setTimeout(fn, 16);
}

/* ---------- orb ---------- */

type Vec3 = [number, number, number];

export function mountOrb(svg: SVGSVGElement, opts: OrbOptions = {}): OrbHandle {
  const o: Required<Omit<OrbOptions, 'color'>> & Pick<OrbOptions, 'color'> = {
    dots: 88,
    speed: 0.6,
    pulse: 1,
    tilt: 0.35,
    ...opts,
  };
  if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', '0 0 40 40');
  if (o.color) svg.style.color = o.color;

  let pts: Vec3[] = [];
  let els: SVGCircleElement[] = [];

  function build(): void {
    svg.replaceChildren();
    pts = [];
    els = [];
    const n = Math.max(1, Math.round(o.dots));
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      // Fibonacci sphere: evenly spaced points on a unit sphere.
      const y = 1 - (2 * (i + 0.5)) / n;
      const r = Math.sqrt(1 - y * y);
      const th = i * golden;
      pts.push([Math.cos(th) * r, y, Math.sin(th) * r]);
      els.push(svg.appendChild(svg.ownerDocument.createElementNS(SVG_NS, 'circle')));
    }
  }

  function draw(t: number): void {
    const a = t * o.speed;
    const ca = Math.cos(a), sa = Math.sin(a);
    const cT = Math.cos(o.tilt), sT = Math.sin(o.tilt);

    // Light direction in view space, moving independently of the spin.
    const la = t * 1.7;
    const lx = Math.cos(la), ly = Math.sin(la * 0.7) * 0.45, lz = Math.sin(la);
    const ln = Math.hypot(lx, ly, lz);
    const intensity = o.pulse * (0.55 + 0.45 * Math.sin(t * 1.9));

    for (let i = 0; i < pts.length; i++) {
      const [x, y, z] = pts[i];
      // Spin around Y, then tilt around X.
      const X = x * ca + z * sa;
      const Z0 = -x * sa + z * ca;
      const Y = y * cT - Z0 * sT;
      const Z = y * sT + Z0 * cT;

      const depth = (Z + 1) / 2; // 0 = back, 1 = front
      const lit = Math.max(0, (X * lx + Y * ly + Z * lz) / ln) ** 3 * intensity;

      const c = els[i];
      c.setAttribute('cx', (20 + X * 16).toFixed(2));
      c.setAttribute('cy', (20 + Y * 16).toFixed(2));
      c.setAttribute('r', (0.5 + 0.55 * depth + 1.0 * lit * (0.35 + 0.65 * depth)).toFixed(2));
      c.setAttribute('opacity', Math.min(1, 0.14 + 0.5 * depth + 0.36 * lit).toFixed(2));
    }
  }

  const handle: OrbHandle = {
    svg,
    draw,
    set(key, value) {
      (o as Record<string, unknown>)[key] = value;
      if (key === 'dots') build();
      if (key === 'color') svg.style.color = String(value);
      if (!rafId) draw(STILL_T);
    },
    destroy() {
      live.delete(handle);
      svg.replaceChildren();
      if (!live.size && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };

  build();
  draw(STILL_T);
  live.add(handle);
  ensureLoop();
  return handle;
}

/* ---------- full status row ---------- */

export function createThinkingIndicator(container: HTMLElement, opts: ThinkingOptions = {}): ThinkingHandle {
  const doc = container.ownerDocument;
  injectStyles(doc);

  const size = opts.size ?? 26;
  const onClick = opts.onClick;
  const row: HTMLElement = onClick ? doc.createElement('button') : doc.createElement('div');
  row.className = 'to-row';
  if (onClick) {
    (row as HTMLButtonElement).type = 'button';
    row.addEventListener('click', (ev) => onClick(ev));
  }

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'to-orb');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  row.appendChild(svg);

  // Live region sits on the label only, so a button row still announces changes.
  const lbl = doc.createElement('span');
  lbl.className = 'to-lbl';
  lbl.setAttribute('role', 'status');
  lbl.setAttribute('aria-live', 'polite');
  const first = doc.createElement('span');
  first.className = 'to-shimmer';
  first.textContent = opts.steps?.[0] ?? opts.label ?? 'Thinking\u2026';
  lbl.appendChild(first);
  row.appendChild(lbl);

  if (opts.chevron ?? true) {
    const chev = doc.createElementNS(SVG_NS, 'svg');
    chev.setAttribute('class', 'to-chev');
    chev.setAttribute('viewBox', '0 0 24 24');
    chev.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M9 6l6 6-6 6');
    chev.appendChild(path);
    row.appendChild(chev);
  }

  container.appendChild(row);
  const orb = mountOrb(svg, opts);

  const timers = new Set<ReturnType<typeof setTimeout>>();
  let stepTimer: ReturnType<typeof setInterval> | undefined;

  function setLabel(text: string): void {
    const current = lbl.lastElementChild as HTMLElement | null;
    if (current?.textContent === text) return;
    const next = doc.createElement('span');
    next.className = 'to-shimmer to-out';
    next.textContent = text;
    lbl.appendChild(next);
    // Two frames so the starting opacity is painted before the transition.
    nextFrame(() =>
      nextFrame(() => {
        next.classList.remove('to-out');
        current?.classList.add('to-out');
      }),
    );
    if (current) {
      const id = setTimeout(() => {
        current.remove();
        timers.delete(id);
      }, FADE_MS + 80);
      timers.add(id);
    }
  }

  function stopSteps(): void {
    if (stepTimer !== undefined) clearInterval(stepTimer);
    stepTimer = undefined;
  }

  function setSteps(steps: string[], interval = opts.stepInterval ?? 2800): void {
    stopSteps();
    if (!steps.length) return;
    let i = 0;
    setLabel(steps[0]);
    if (steps.length > 1) {
      stepTimer = setInterval(() => {
        i = (i + 1) % steps.length;
        setLabel(steps[i]);
      }, interval);
    }
  }

  if (opts.steps?.length) setSteps(opts.steps);

  return {
    el: row,
    orb,
    setLabel,
    setSteps,
    stopSteps,
    destroy() {
      stopSteps();
      timers.forEach(clearTimeout);
      timers.clear();
      orb.destroy();
      row.remove();
    },
  };
}
