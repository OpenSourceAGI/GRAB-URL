/**
 * @file thinking-orb.test.ts
 * @description Tests for the thinking-orb loader. The DOM is linkedom, the
 * animation frame is a hand-driven fake, and `matchMedia` is a controllable stub.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const orbDir = join(here, '../../loading-animations/src/thinking-orb');

type Frame = (now: number) => void;

function setup(opts: { reduced?: boolean } = {}) {
  const { document } = parseHTML('<!doctype html><html><head></head><body><div id="host"></div></body></html>');
  const frames = new Map<number, Frame>();
  let nextId = 1;
  const motion = {
    matches: !!opts.reduced,
    listeners: [] as Array<() => void>,
    addEventListener(_type: string, cb: () => void) { this.listeners.push(cb); },
  };
  vi.stubGlobal('requestAnimationFrame', (cb: Frame) => { const id = nextId++; frames.set(id, cb); return id; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  vi.stubGlobal('matchMedia', vi.fn(() => motion));
  vi.stubGlobal('performance', { now: () => 0 });
  const runFrame = (now: number) => {
    const due = [...frames.entries()];
    frames.clear();
    due.forEach(([, cb]) => cb(now));
  };
  return { document, frames, motion, runFrame, host: document.getElementById('host') as unknown as HTMLElement };
}

async function load() {
  vi.resetModules();
  return import('../../loading-animations/src/thinking-orb/index.ts');
}

function svgIn(document: any) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  document.body.appendChild(svg);
  return svg as SVGSVGElement;
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('thinking-orb — safe to import without a browser', () => {
  it('imports in Node without matchMedia, requestAnimationFrame or document', async () => {
    for (const name of ['matchMedia', 'requestAnimationFrame', 'document', 'window']) {
      expect((globalThis as any)[name]).toBeUndefined();
    }
    const mod = await load();
    expect(typeof mod.mountOrb).toBe('function');
    expect(typeof mod.createThinkingIndicator).toBe('function');
  });

  it('does not touch matchMedia or the frame loop until an orb is mounted', async () => {
    const env = setup();
    await load();
    expect(env.motion.listeners).toHaveLength(0);
    expect(env.frames.size).toBe(0);
    expect(globalThis.matchMedia).not.toHaveBeenCalled();
  });

  it('registers nothing at module scope in its source', () => {
    const source = readFileSync(join(orbDir, 'index.ts'), 'utf8');
    const topLevel = source.split('\n').filter((l) => /^(matchMedia|requestAnimationFrame|document|window)\b/.test(l));
    expect(topLevel).toEqual([]);
    expect(source).not.toMatch(/^if \(typeof matchMedia/m);
  });
});

describe('mountOrb', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => { env = setup(); });

  it('draws one circle per dot with a default 40x40 viewBox', async () => {
    const { mountOrb } = await load();
    const svg = svgIn(env.document);
    const orb = mountOrb(svg, { dots: 30 });
    expect(svg.getAttribute('viewBox')).toBe('0 0 40 40');
    expect(svg.querySelectorAll('circle')).toHaveLength(30);
    expect(orb.svg).toBe(svg);
    const c = svg.querySelector('circle')!;
    for (const attr of ['cx', 'cy', 'r', 'opacity']) expect(Number(c.getAttribute(attr))).not.toBeNaN();
  });

  it('defaults to 88 dots and keeps a viewBox it was given', async () => {
    const { mountOrb } = await load();
    const svg = svgIn(env.document);
    svg.setAttribute('viewBox', '0 0 10 10');
    mountOrb(svg);
    expect(svg.querySelectorAll('circle')).toHaveLength(88);
    expect(svg.getAttribute('viewBox')).toBe('0 0 10 10');
  });

  it('paints a still frame at once, then animates on the shared loop', async () => {
    const { mountOrb } = await load();
    const svg = svgIn(env.document);
    mountOrb(svg, { dots: 12 });
    const before = svg.querySelector('circle')!.getAttribute('cx');
    expect(env.frames.size).toBe(1);
    env.runFrame(1500);
    expect(svg.querySelector('circle')!.getAttribute('cx')).not.toBe(before);
    expect(env.frames.size).toBe(1);
  });

  it('shares one frame request between every orb', async () => {
    const { mountOrb } = await load();
    mountOrb(svgIn(env.document), { dots: 5 });
    mountOrb(svgIn(env.document), { dots: 5 });
    expect(env.frames.size).toBe(1);
    expect(env.motion.listeners).toHaveLength(1);
  });

  it('applies color, and set() rebuilds the dots when `dots` changes', async () => {
    const { mountOrb } = await load();
    const svg = svgIn(env.document);
    const orb = mountOrb(svg, { dots: 10, color: '#ff0000' });
    expect((svg as any).style.color).toBe('#ff0000');
    orb.set('dots', 20);
    expect(svg.querySelectorAll('circle')).toHaveLength(20);
    orb.set('color', '#00ff00');
    expect((svg as any).style.color).toBe('#00ff00');
  });

  it('destroy() empties the svg and stops the loop once the last orb is gone', async () => {
    const { mountOrb } = await load();
    const a = svgIn(env.document), b = svgIn(env.document);
    const oa = mountOrb(a, { dots: 4 }), ob = mountOrb(b, { dots: 4 });
    oa.destroy();
    expect(a.querySelectorAll('circle')).toHaveLength(0);
    expect(env.frames.size).toBe(1);
    ob.destroy();
    expect(env.frames.size).toBe(0);
  });
});

describe('mountOrb — reduced motion and missing animation frames', () => {
  it('draws once and requests no frames when the viewer prefers reduced motion', async () => {
    const env = setup({ reduced: true });
    const { mountOrb } = await load();
    const svg = svgIn(env.document);
    mountOrb(svg, { dots: 6 });
    expect(svg.querySelectorAll('circle')).toHaveLength(6);
    expect(env.frames.size).toBe(0);
  });

  it('starts animating when the preference flips off, and stops when it flips on', async () => {
    const env = setup({ reduced: true });
    const { mountOrb } = await load();
    mountOrb(svgIn(env.document), { dots: 6 });
    env.motion.matches = false;
    env.motion.listeners.forEach((cb) => cb());
    expect(env.frames.size).toBe(1);
    env.motion.matches = true;
    env.runFrame(100);
    expect(env.frames.size).toBe(0);
  });

  it('still mounts a still frame where requestAnimationFrame is missing', async () => {
    const env = setup();
    vi.stubGlobal('requestAnimationFrame', undefined);
    const { mountOrb } = await load();
    const svg = svgIn(env.document);
    expect(() => mountOrb(svg, { dots: 6 })).not.toThrow();
    expect(svg.querySelectorAll('circle')).toHaveLength(6);
  });
});

describe('createThinkingIndicator', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => { env = setup(); vi.useFakeTimers(); });

  it('renders the orb, a polite status label and a chevron, and injects CSS once', async () => {
    const { createThinkingIndicator } = await load();
    const a = createThinkingIndicator(env.host, { size: 30 });
    createThinkingIndicator(env.host);
    expect(env.document.querySelectorAll('#thinking-orb-styles')).toHaveLength(1);
    const row = a.el;
    expect(row.tagName).toBe('DIV');
    expect(row.querySelector('.to-orb')!.getAttribute('width')).toBe('30');
    expect(row.querySelector('.to-orb')!.getAttribute('aria-hidden')).toBe('true');
    const lbl = row.querySelector('.to-lbl')!;
    expect(lbl.getAttribute('role')).toBe('status');
    expect(lbl.getAttribute('aria-live')).toBe('polite');
    expect(lbl.textContent).toBe('Thinking\u2026');
    expect(row.querySelector('.to-chev')).not.toBeNull();
  });

  it('can drop the chevron, and turns into a button with onClick', async () => {
    const { createThinkingIndicator } = await load();
    const onClick = vi.fn();
    const t = createThinkingIndicator(env.host, { chevron: false, onClick, label: 'Working' });
    expect(t.el.tagName).toBe('BUTTON');
    expect(t.el.querySelector('.to-chev')).toBeNull();
    expect(t.el.querySelector('.to-lbl')!.textContent).toBe('Working');
    (t.el as HTMLElement).click();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('setLabel crossfades: adds the new label, then removes the old one', async () => {
    const { createThinkingIndicator } = await load();
    const t = createThinkingIndicator(env.host);
    const lbl = t.el.querySelector('.to-lbl')!;
    t.setLabel('Searching the web\u2026');
    expect(lbl.children).toHaveLength(2);
    expect(lbl.lastElementChild!.className).toContain('to-out');
    env.runFrame(0); env.runFrame(0);
    expect(lbl.lastElementChild!.className).not.toContain('to-out');
    expect(lbl.firstElementChild!.className).toContain('to-out');
    vi.advanceTimersByTime(600);
    expect(lbl.children).toHaveLength(1);
    expect(lbl.textContent).toBe('Searching the web\u2026');
    t.setLabel('Searching the web\u2026');
    expect(lbl.children).toHaveLength(1);
  });

  it('cycles `steps` on an interval and stops on destroy()', async () => {
    const { createThinkingIndicator } = await load();
    const t = createThinkingIndicator(env.host, { steps: ['one', 'two', 'three'], stepInterval: 1000 });
    const lbl = t.el.querySelector('.to-lbl')!;
    const texts = () => [...lbl.children].map((c) => c.textContent);
    expect(texts()).toEqual(['one']);
    vi.advanceTimersByTime(1000);
    expect(texts()).toContain('two');
    vi.advanceTimersByTime(1000);
    expect(texts()).toContain('three');
    vi.advanceTimersByTime(1000);
    expect(texts()).toContain('one');
    t.destroy();
    expect(env.host.children).toHaveLength(0);
    const countBefore = vi.getTimerCount();
    vi.advanceTimersByTime(5000);
    expect(vi.getTimerCount()).toBe(countBefore);
    expect(countBefore).toBe(0);
  });

  it('stopSteps() halts cycling and setSteps([]) is a no-op', async () => {
    const { createThinkingIndicator } = await load();
    const t = createThinkingIndicator(env.host);
    t.setSteps(['a', 'b'], 500);
    t.stopSteps();
    vi.advanceTimersByTime(5000);
    expect(t.el.querySelector('.to-lbl')!.textContent).toBe('a');
    expect(() => t.setSteps([])).not.toThrow();
  });
});
