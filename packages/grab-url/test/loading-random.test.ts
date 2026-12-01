/**
 * @file loading-random.test.ts
 * @description Tests for choosing a loading animation: random, per category,
 * and stable for the hour or the day. Every time-based case injects its clock.
 */

import { describe, expect, it, vi, afterEach } from 'vitest';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as svgBarrel from '../../loading-animations/src/svg/index.ts';
import * as cliSpinners from '../../loading-animations/src/cli/loading-animations-emojis.js';
import { SINGLEDIV_IDS } from '../../loading-animations/src/singlediv/index.ts';
import {
  CLI_SPINNER_NAMES,
  LOADING_ANIMATIONS,
  LOADING_CATEGORIES,
  SVG_ANIMATION_NAMES,
  TERMINAL_LOADING_CATEGORIES,
  WEB_LOADING_CATEGORIES,
  dailyLoadingAnimation,
  hourlyLoadingAnimation,
  pickFromPools,
  pickLoadingAnimation,
  randomLoadingAnimation,
} from '../../loading-animations/src/random/index.ts';
import { getRandomSpinner, spinnerTypes } from '../../grab-url-cli/src/download-spinners.ts';
import { getRandomSpinner as getConfiguredRandomSpinner } from '../../grab-url-cli/src/display/spinner-config.ts';

const here = dirname(fileURLToPath(import.meta.url));
const svgDir = join(here, '../../loading-animations/src/svg');

const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 0, 0, 0); // a UTC midnight

afterEach(() => vi.restoreAllMocks());

describe('catalog — the hand-written lists match their sources', () => {
  it('SVG_ANIMATION_NAMES is exactly the generated barrel', () => {
    const exported = Object.keys(svgBarrel).filter((k) => typeof (svgBarrel as any)[k] === 'function');
    expect([...SVG_ANIMATION_NAMES].sort()).toEqual(exported.sort());
  });

  it('SVG_ANIMATION_NAMES is exactly the .svg files, camel-cased', () => {
    const fromFiles = readdirSync(svgDir)
      .filter((f) => f.endsWith('.svg'))
      .map((f) => f.slice(0, -4).replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
    expect([...SVG_ANIMATION_NAMES].sort()).toEqual(fromFiles.sort());
  });

  it('CLI_SPINNER_NAMES is exactly the terminal spinner data', () => {
    expect([...CLI_SPINNER_NAMES].sort()).toEqual(Object.keys(cliSpinners).sort());
    expect([...spinnerTypes]).toEqual([...CLI_SPINNER_NAMES]);
  });

  it('has no duplicate ids inside a category', () => {
    for (const category of LOADING_CATEGORIES) {
      const ids = LOADING_ANIMATIONS[category];
      expect(new Set(ids).size, category).toBe(ids.length);
    }
  });

  it('defines every category, with the single-div drawings and both orbs', () => {
    expect(LOADING_CATEGORIES).toEqual(['svg', 'singlediv', 'quantum-sphere', 'thinking-orb', 'cli']);
    expect(Object.keys(LOADING_ANIMATIONS)).toEqual([...LOADING_CATEGORIES]);
    expect(LOADING_ANIMATIONS.singlediv).toBe(SINGLEDIV_IDS);
    expect(LOADING_ANIMATIONS['thinking-orb']).toEqual(['thinkingOrb']);
    expect(LOADING_ANIMATIONS['quantum-sphere']).toEqual(['quantumOrbital']);
  });

  it('splits the categories into web and terminal with nothing lost', () => {
    expect([...WEB_LOADING_CATEGORIES, ...TERMINAL_LOADING_CATEGORIES].sort()).toEqual([...LOADING_CATEGORIES].sort());
    expect(TERMINAL_LOADING_CATEGORIES).toEqual(['cli']);
  });
});

describe('random mode', () => {
  it('returns an animation that exists in the category it names', () => {
    for (let i = 0; i < 200; i++) {
      const { category, id } = pickLoadingAnimation();
      expect(LOADING_ANIMATIONS[category]).toContain(id);
    }
  });

  it('uses the injected random function', () => {
    expect(pickLoadingAnimation({ category: 'svg', random: () => 0 }).id).toBe(SVG_ANIMATION_NAMES[0]);
    expect(pickLoadingAnimation({ category: 'svg', random: () => 0.999999 }).id).toBe(SVG_ANIMATION_NAMES.at(-1));
    expect(pickLoadingAnimation({ category: 'svg', random: () => 1 }).id).toBe(SVG_ANIMATION_NAMES.at(-1));
  });

  it('falls back to Math.random', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(randomLoadingAnimation({ category: 'cli' }).id).toBe(CLI_SPINNER_NAMES[0]);
  });

  it('is reproducible with a seed, and a different seed can differ', () => {
    const a = pickLoadingAnimation({ seed: 'abc' });
    for (let i = 0; i < 20; i++) expect(pickLoadingAnimation({ seed: 'abc' })).toEqual(a);
    const seen = new Set(Array.from({ length: 40 }, (_, i) => pickLoadingAnimation({ seed: i }).id));
    expect(seen.size).toBeGreaterThan(5);
  });

  it('lets an injected random function win over a seed', () => {
    expect(pickLoadingAnimation({ category: 'svg', seed: 'x', random: () => 0 }).id).toBe(SVG_ANIMATION_NAMES[0]);
  });

  it('actually varies when unseeded', () => {
    const seen = new Set(Array.from({ length: 200 }, () => pickLoadingAnimation({ category: 'svg' }).id));
    expect(seen.size).toBeGreaterThan(10);
  });
});

describe('categories', () => {
  it.each(LOADING_CATEGORIES)('category %s only ever returns that category', (category) => {
    for (let i = 0; i < 50; i++) {
      const pick = pickLoadingAnimation({ category, seed: i });
      expect(pick.category).toBe(category);
      expect(LOADING_ANIMATIONS[category]).toContain(pick.id);
    }
  });

  it('accepts a list, and never returns a category outside it', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) seen.add(pickLoadingAnimation({ category: ['thinking-orb', 'quantum-sphere'], seed: i }).category);
    expect([...seen].sort()).toEqual(['quantum-sphere', 'thinking-orb']);
  });

  it('leaves the terminal spinners out when given the web categories', () => {
    for (let i = 0; i < 200; i++) {
      expect(pickLoadingAnimation({ category: WEB_LOADING_CATEGORIES, seed: i }).category).not.toBe('cli');
    }
  });

  it('weights each category equally by default, so the one-entry orb is not drowned out', () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < 2000; i++) {
      const { category } = pickLoadingAnimation({ seed: i });
      counts[category] = (counts[category] ?? 0) + 1;
    }
    for (const category of LOADING_CATEGORIES) expect(counts[category]).toBeGreaterThan(250);
  });

  it('can weight by animation instead, which makes the 294 drawings dominate', () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < 2000; i++) {
      const { category } = pickLoadingAnimation({ seed: i, weighting: 'animation' });
      counts[category] = (counts[category] ?? 0) + 1;
    }
    expect(counts.singlediv).toBeGreaterThan(counts.svg);
    expect(counts['thinking-orb'] ?? 0).toBeLessThan(40);
  });

  it('is independent of the order categories are listed in', () => {
    const a = pickLoadingAnimation({ category: ['svg', 'cli', 'thinking-orb'], mode: 'daily', now: T0 });
    const b = pickLoadingAnimation({ category: ['thinking-orb', 'svg', 'cli', 'svg'], mode: 'daily', now: T0 });
    expect(a).toEqual(b);
  });

  it('honours pools overrides', () => {
    const pick = pickLoadingAnimation({ category: 'svg', pools: { svg: ['only'] } });
    expect(pick).toEqual({ category: 'svg', id: 'only' });
  });

  it('skips empty categories, and throws when nothing is left', () => {
    const pick = pickLoadingAnimation({ category: ['svg', 'cli'], pools: { svg: [] }, seed: 1 });
    expect(pick.category).toBe('cli');
    expect(() => pickLoadingAnimation({ category: 'svg', pools: { svg: [] } })).toThrow(RangeError);
    expect(() => pickFromPools({}, {})).toThrow(RangeError);
  });

  it('rejects an unknown mode', () => {
    expect(() => pickLoadingAnimation({ mode: 'weekly' as any })).toThrow(/unknown mode/);
  });
});

describe.each([
  ['hourly', HOUR, hourlyLoadingAnimation],
  ['daily', DAY, dailyLoadingAnimation],
] as const)('%s mode', (mode, period, shortcut) => {
  it('gives every call inside one period the same animation', () => {
    const first = pickLoadingAnimation({ mode, now: T0 });
    for (let offset = 0; offset < period; offset += period / 40) {
      expect(pickLoadingAnimation({ mode, now: T0 + offset })).toEqual(first);
    }
    expect(pickLoadingAnimation({ mode, now: T0 + period - 1 })).toEqual(first);
  });

  it('never touches Math.random or the random option', () => {
    const spy = vi.spyOn(Math, 'random');
    const random = vi.fn(() => 0);
    pickLoadingAnimation({ mode, now: T0, random });
    expect(spy).not.toHaveBeenCalled();
    expect(random).not.toHaveBeenCalled();
  });

  it('changes across periods (not stuck on one animation)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) seen.add(pickLoadingAnimation({ mode, now: T0 + i * period }).id);
    expect(seen.size).toBeGreaterThan(10);
  });

  it('works within a category and stays inside it', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const at = T0 + i * period;
      const pick = pickLoadingAnimation({ mode, now: at, category: 'svg' });
      expect(pick.category).toBe('svg');
      expect(SVG_ANIMATION_NAMES).toContain(pick.id);
      expect(pickLoadingAnimation({ mode, now: at + period / 2 - 1, category: 'svg' })).toEqual(pick);
      seen.add(pick.id);
    }
    expect(seen.size).toBeGreaterThan(5);
  });

  it('accepts a Date, a number and a clock function interchangeably', () => {
    const expected = pickLoadingAnimation({ mode, now: T0 });
    expect(pickLoadingAnimation({ mode, now: new Date(T0) })).toEqual(expected);
    expect(pickLoadingAnimation({ mode, now: () => T0 })).toEqual(expected);
    expect(pickLoadingAnimation({ mode, now: () => new Date(T0) })).toEqual(expected);
  });

  it('reads the real clock by default', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 5);
    const a = pickLoadingAnimation({ mode });
    vi.setSystemTime(T0 + period - 5);
    expect(pickLoadingAnimation({ mode })).toEqual(a);
    expect(pickLoadingAnimation({ mode, now: T0 })).toEqual(a);
    vi.useRealTimers();
  });

  it('mixes the seed in, so seeds differ but each is stable', () => {
    const a = pickLoadingAnimation({ mode, now: T0, seed: 'a' });
    expect(pickLoadingAnimation({ mode, now: T0 + 1000, seed: 'a' })).toEqual(a);
    const seen = new Set(Array.from({ length: 30 }, (_, i) => pickLoadingAnimation({ mode, now: T0, seed: `s${i}` }).id));
    expect(seen.size).toBeGreaterThan(5);
  });

  it('the shortcut is the same call with the mode filled in', () => {
    expect(shortcut({ now: T0, category: 'singlediv' })).toEqual(pickLoadingAnimation({ mode, now: T0, category: 'singlediv' }));
  });

  it('rejects a clock that is not a finite time', () => {
    expect(() => pickLoadingAnimation({ mode, now: NaN })).toThrow(RangeError);
  });
});

describe('period boundaries', () => {
  it('daily cuts at UTC midnight by default and hourly on the UTC hour', () => {
    const before = pickLoadingAnimation({ mode: 'daily', now: T0 - 1 });
    const after = pickLoadingAnimation({ mode: 'daily', now: T0 });
    // Distinct periods use distinct seeds; verify by scanning for a change soon after.
    const probe = (mode: 'daily' | 'hourly', base: number, step: number) =>
      Array.from({ length: 30 }, (_, i) => pickLoadingAnimation({ mode, now: base + i * step }).id);
    expect(new Set(probe('daily', T0, DAY)).size).toBeGreaterThan(1);
    expect(new Set(probe('hourly', T0, HOUR)).size).toBeGreaterThan(1);
    expect(pickLoadingAnimation({ mode: 'daily', now: T0 + DAY - 1 })).toEqual(after);
    expect(pickLoadingAnimation({ mode: 'daily', now: T0 - DAY })).toEqual(before);
  });

  it('local mode follows the host timezone offset', () => {
    const offsetMinutes = new Date(T0).getTimezoneOffset();
    // Midnight in the host zone, expressed as an instant.
    const localMidnight = T0 + offsetMinutes * 60_000;
    const at = pickLoadingAnimation({ mode: 'daily', now: localMidnight, local: true });
    expect(pickLoadingAnimation({ mode: 'daily', now: localMidnight + DAY - 1, local: true })).toEqual(at);
    expect(pickLoadingAnimation({ mode: 'daily', now: localMidnight + 1, local: true })).toEqual(at);
  });

  it('local mode is computed from the clock offset, not hard-wired to UTC', () => {
    const spy = vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-300); // UTC+5
    // 19:00 UTC is 00:00 the next local day at UTC+5.
    const localMidnight = Date.UTC(2026, 11, 1, 19, 0, 0);
    const sameDay = pickLoadingAnimation({ mode: 'daily', now: localMidnight, local: true });
    expect(pickLoadingAnimation({ mode: 'daily', now: localMidnight + DAY - 1, local: true })).toEqual(sameDay);
    const found = Array.from({ length: 30 }, (_, i) =>
      pickLoadingAnimation({ mode: 'daily', now: localMidnight + (i + 1) * DAY, local: true }).id);
    expect(new Set([sameDay.id, ...found]).size).toBeGreaterThan(1);
    expect(spy).toHaveBeenCalled();
  });
});

describe('pickFromPools — the engine on its own', () => {
  const pools = { a: ['a1', 'a2', 'a3'], b: ['b1'] };

  it('picks across categories with the injected random', () => {
    // two draws: category, then id. Categories are sorted: a, b.
    const draws = [0, 0.5];
    expect(pickFromPools(pools, { random: () => draws.shift()! })).toEqual({ category: 'a', id: 'a2' });
    const draws2 = [0.9, 0];
    expect(pickFromPools(pools, { random: () => draws2.shift()! })).toEqual({ category: 'b', id: 'b1' });
  });

  it('draws once when there is a single category', () => {
    const random = vi.fn(() => 0.5);
    pickFromPools(pools, { category: 'a', random });
    expect(random).toHaveBeenCalledTimes(1);
  });

  it('weights by animation with a single draw', () => {
    const random = vi.fn(() => 0.99);
    expect(pickFromPools(pools, { weighting: 'animation', random })).toEqual({ category: 'b', id: 'b1' });
    expect(random).toHaveBeenCalledTimes(1);
  });

  it('is deterministic per period for arbitrary pools', () => {
    const a = pickFromPools(pools, { mode: 'hourly', now: T0 });
    expect(pickFromPools(pools, { mode: 'hourly', now: T0 + HOUR - 1 })).toEqual(a);
  });
});

describe('CLI side', () => {
  it('getRandomSpinner() with no argument is still one Math.random draw', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(getRandomSpinner()).toBe(spinnerTypes[0]);
    expect(getConfiguredRandomSpinner()).toBe(spinnerTypes[0]);
  });

  it('keeps one spinner for the hour and for the day', () => {
    for (const fn of [getRandomSpinner, getConfiguredRandomSpinner]) {
      for (const mode of ['hourly', 'daily'] as const) {
        const period = mode === 'hourly' ? HOUR : DAY;
        const first = fn({ mode, now: T0 });
        expect(spinnerTypes).toContain(first);
        expect(fn({ mode, now: T0 + period - 1 })).toBe(first);
        expect(new Set(Array.from({ length: 40 }, (_, i) => fn({ mode, now: T0 + i * period }))).size).toBeGreaterThan(5);
      }
    }
  });

  it('agrees with pickLoadingAnimation({ category: "cli" }) for the same seed and clock', () => {
    expect(getRandomSpinner({ mode: 'daily', now: T0, seed: 7 }))
      .toBe(pickLoadingAnimation({ mode: 'daily', now: T0, seed: 7, category: 'cli' }).id);
  });
});
