/**
 * @file singlediv.test.ts
 * @description Unit tests for the loading-animations single-div drawing helpers.
 * The DOM is a small hand-written fake, since the suite runs in plain Node.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SINGLEDIV_2014_2019_CSS_URL,
  SINGLEDIV_2014_2019_IDS,
  SINGLEDIV_COUNT,
  SINGLEDIV_CSS_URL,
  SINGLEDIV_CSS_URLS,
  SINGLEDIV_IDS,
  SINGLEDIV_MAIN_IDS,
  loadSingleDivIds,
  parseSingleDivIds,
  randomSingleDivId,
  showRandomSingleDiv,
  singleDivCssUrl,
} from '../../loading-animations/src/singlediv/index.ts';

class FakeElement {
  tagName: string;
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  dataset: Record<string, string> = {};
  style: { cssText: string } = { cssText: '' };
  className = '';
  id = '';
  rel = '';
  href = '';
  textContent = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  shadow: FakeElement | null = null;

  constructor(tagName: string) {
    this.tagName = tagName;
  }
  appendChild(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  append(...children: FakeElement[]) {
    children.forEach((c) => this.appendChild(c));
  }
  attachShadow() {
    this.shadow = new FakeElement('#shadow-root');
    return this.shadow;
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
}

describe('drawing catalogue', () => {
  it('combines both stylesheets without duplicates', () => {
    expect(SINGLEDIV_COUNT).toBe(SINGLEDIV_IDS.length);
    expect(SINGLEDIV_COUNT).toBe(SINGLEDIV_MAIN_IDS.length + SINGLEDIV_2014_2019_IDS.length);
    expect(new Set(SINGLEDIV_IDS).size).toBe(SINGLEDIV_IDS.length);
    expect(SINGLEDIV_CSS_URLS).toEqual([SINGLEDIV_CSS_URL, SINGLEDIV_2014_2019_CSS_URL]);
  });

  it('maps an id to the stylesheet that holds it', () => {
    expect(singleDivCssUrl('rosette-1')).toBe(SINGLEDIV_CSS_URL);
    expect(singleDivCssUrl('tardis')).toBe(SINGLEDIV_2014_2019_CSS_URL);
    expect(singleDivCssUrl('not-a-drawing')).toBe(SINGLEDIV_CSS_URL);
  });
});

describe('randomSingleDivId', () => {
  afterEach(() => vi.restoreAllMocks());

  it('picks from the given pool using Math.random', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(randomSingleDivId(['a', 'b', 'c', 'd'])).toBe('c');
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(randomSingleDivId(['a', 'b'])).toBe('a');
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    expect(randomSingleDivId(['a', 'b'])).toBe('b');
  });

  it('defaults to the bundled catalogue', () => {
    expect(SINGLEDIV_IDS).toContain(randomSingleDivId());
  });
});

describe('parseSingleDivIds', () => {
  it('collects ids from selectors only, ignoring hex colours, comments and at-rule preludes', () => {
    const css = `
      /* #commented { color: red } */
      #alpha .inner { color: #fff; background: #123abc }
      @media (min-width: 10px) { #in-media { top: 0 } }
      .entry#beta, #gamma-1 > div { margin: 0 }
      #alpha { padding: 0 }
      @keyframes spin { from { opacity: 0 } to { opacity: 1 } }
    `;

    expect(parseSingleDivIds(css).sort()).toEqual(['alpha', 'beta', 'gamma-1', 'in-media'].sort());
  });

  it('returns an empty list for empty css', () => {
    expect(parseSingleDivIds('')).toEqual([]);
  });
});

describe('loadSingleDivIds', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('merges and dedupes ids across stylesheets', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      text: async () => (url.endsWith('main.css') ? '#one{} #two{}' : '#two{} #three{}'),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const ids = await loadSingleDivIds();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(ids.sort()).toEqual(['one', 'three', 'two']);
  });

  it('accepts a single url string', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => '#solo{}' })));
    expect(await loadSingleDivIds('https://x.test/a.css')).toEqual(['solo']);
  });

  it('falls back to the bundled ids on an HTTP error, a network failure, or no ids', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, text: async () => '' })));
    expect(await loadSingleDivIds()).toEqual([...SINGLEDIV_IDS]);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await loadSingleDivIds()).toEqual([...SINGLEDIV_IDS]);

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => 'body { margin: 0 }' })));
    expect(await loadSingleDivIds()).toEqual([...SINGLEDIV_IDS]);
  });
});

describe('showRandomSingleDiv', () => {
  let parent: FakeElement;
  let observers: Array<{ cb: (e: Array<{ isIntersecting: boolean }>) => void; observe: any; disconnect: any }>;

  beforeEach(() => {
    parent = new FakeElement('div');
    observers = [];
    vi.stubGlobal('document', {
      createElement: (tag: string) => new FakeElement(tag),
      querySelector: (sel: string) => (sel === '#loader' ? parent : null),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubObserver() {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        constructor(public cb: (e: Array<{ isIntersecting: boolean }>) => void) {
          observers.push(this as never);
        }
      },
    );
  }

  const rendered = (handle: { element: unknown }) => (handle.element as unknown as FakeElement).shadow!.children;

  it('throws when the target selector matches nothing', () => {
    expect(() => showRandomSingleDiv('#missing')).toThrow('showRandomSingleDiv: target not found: #missing');
  });

  it('renders immediately without IntersectionObserver, sizing the host box by height * scale', () => {
    const handle = showRandomSingleDiv(parent as never, { id: 'rosette-1', height: 200, scale: 0.5 });

    expect(parent.children).toEqual([handle.element]);
    expect((handle.element as unknown as FakeElement).dataset.singlediv).toBe('rosette-1');
    expect((handle.element as unknown as FakeElement).style.cssText).toContain('height:100px');
    const [link, style, entry] = rendered(handle);
    expect(link.href).toBe(SINGLEDIV_CSS_URL);
    expect(link.rel).toBe('stylesheet');
    expect(style.textContent).toContain('min-height:200px');
    expect(style.textContent).toContain('zoom:0.5');
    expect(entry).toMatchObject({ className: 'entry', id: 'rosette-1' });
    expect(entry.children).toHaveLength(1);
  });

  it('resolves a target given as a selector', () => {
    const handle = showRandomSingleDiv('#loader', { id: 'hello' });
    expect(parent.children[0]).toBe(handle.element);
  });

  it('picks a random id from the supplied pool when none is given', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const handle = showRandomSingleDiv(parent as never, { ids: ['first', 'second'] });
    expect(handle.id).toBe('first');
  });

  it('uses the 2014-2019 stylesheet for archived drawings, or an explicit cssUrl', () => {
    const archived = showRandomSingleDiv(parent as never, { id: 'tardis' });
    expect(rendered(archived)[0].href).toBe(SINGLEDIV_2014_2019_CSS_URL);

    const custom = showRandomSingleDiv(parent as never, { id: 'tardis', cssUrl: 'https://cdn.test/own.css' });
    expect(rendered(custom)[0].href).toBe('https://cdn.test/own.css');
  });

  it('skips the inner div for drawings painted on the entry itself, and marks no-scale ones', () => {
    const noInner = showRandomSingleDiv(parent as never, { id: 'washi' });
    expect(rendered(noInner)[2].children).toHaveLength(0);

    const noScale = showRandomSingleDiv(parent as never, { id: 'handmade' });
    expect(rendered(noScale)[2].children[0].className).toBe('no-scale');

    const plain = showRandomSingleDiv(parent as never, { id: 'rosette-1' });
    expect(rendered(plain)[2].children[0].className).toBe('');
  });

  it('resolves `loaded` when the stylesheet loads or fails', async () => {
    const ok = showRandomSingleDiv(parent as never, { id: 'hello' });
    rendered(ok)[0].onload!();
    await expect(ok.loaded).resolves.toBeUndefined();

    const bad = showRandomSingleDiv(parent as never, { id: 'hello' });
    rendered(bad)[0].onerror!();
    await expect(bad.loaded).resolves.toBeUndefined();
  });

  it('defers rendering until the target scrolls into view when lazy', () => {
    stubObserver();
    const handle = showRandomSingleDiv(parent as never, { id: 'hello' });

    expect(rendered(handle)).toHaveLength(0);
    expect(observers).toHaveLength(1);
    expect(observers[0].observe).toHaveBeenCalledWith(handle.element);

    observers[0].cb([{ isIntersecting: false }]);
    expect(rendered(handle)).toHaveLength(0);

    observers[0].cb([{ isIntersecting: false }, { isIntersecting: true }]);
    expect(rendered(handle)).toHaveLength(3);
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it('renders at once when lazy is false even if IntersectionObserver exists', () => {
    stubObserver();
    const handle = showRandomSingleDiv(parent as never, { id: 'hello', lazy: false });
    expect(observers).toHaveLength(0);
    expect(rendered(handle)).toHaveLength(3);
  });

  it('remove() detaches the element, cancels a pending lazy load and resolves `loaded`', async () => {
    stubObserver();
    const handle = showRandomSingleDiv(parent as never, { id: 'hello' });

    handle.remove();

    expect(parent.children).toEqual([]);
    expect(observers[0].disconnect).toHaveBeenCalled();
    await expect(handle.loaded).resolves.toBeUndefined();
  });
});
