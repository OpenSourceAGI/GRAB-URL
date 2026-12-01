/**
 * @file core.ts
 * @description The seeded-pick engine behind `pickLoadingAnimation()`, with no
 * catalog attached: it picks from whatever `pools` it is handed. The CLI imports
 * this file (not `./index.ts`) and passes its own spinner names, so a terminal
 * build never carries the web catalog's SVG names or single-div ids.
 *
 * No module-scope state and no timers: a time-based pick is a pure function of
 * (clock, seed, pools), so every call in the same hour or day agrees without
 * anything being stored.
 */

/** How a pick is made. */
export type PickMode =
  /** A fresh pick every call (`Math.random`, or `random` / `seed` if given). */
  | "random"
  /** The same pick for every call within one clock hour. */
  | "hourly"
  /** The same pick for every call within one calendar day. */
  | "daily";

/** A point in time: epoch milliseconds, a `Date`, or a function returning either. */
export type Clock = number | Date | (() => number | Date);

export interface PickOptions<C extends string = string> {
  /** Default `"random"`. */
  mode?: PickMode;
  /** One category or a list to choose among. Default: every category in `pools`. */
  category?: C | readonly C[];
  /**
   * `"category"` (default) first picks a category, each equally likely, then an
   * animation inside it — so a category with one entry is not drowned by one with
   * three hundred. `"animation"` picks uniformly over every animation instead.
   */
  weighting?: "category" | "animation";
  /**
   * Makes the pick reproducible. In `"random"` mode the same seed gives the same
   * pick every time; in the time modes it is mixed with the hour or day, so
   * different seeds get different (but each stable) animations.
   */
  seed?: string | number;
  /** `"random"` mode only: a `() => [0, 1)` to draw from instead of `Math.random`. Wins over `seed`. */
  random?: () => number;
  /** `"hourly"` / `"daily"` only: the clock to read. Default `Date.now()`. */
  now?: Clock;
  /**
   * `"hourly"` / `"daily"` only: cut periods on local time instead of UTC.
   * UTC (default) means a server and a browser always agree, so SSR does not
   * hydrate into a different animation.
   */
  local?: boolean;
}

export interface Pick<C extends string = string> {
  category: C;
  id: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** String → 32-bit seed (xmur3). */
function hashSeed(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 32-bit seed → a `() => [0, 1)` generator (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readClock(now: Clock | undefined): number {
  const value = typeof now === "function" ? now() : now;
  if (value === undefined) return Date.now();
  const ms = value instanceof Date ? value.getTime() : value;
  if (!Number.isFinite(ms)) throw new RangeError("pick: the clock returned a non-finite time");
  return ms;
}

/** Which hour or day (counted from the epoch) `ms` falls in. */
function periodIndex(mode: "hourly" | "daily", ms: number, local: boolean): number {
  const shifted = local ? ms - new Date(ms).getTimezoneOffset() * 60_000 : ms;
  return Math.floor(shifted / (mode === "hourly" ? HOUR_MS : DAY_MS));
}

/** Clamp so a generator that returns exactly 1 cannot index past the end. */
function index(r: number, length: number): number {
  return Math.min(length - 1, Math.floor(r * length));
}

/**
 * Pick one `{ category, id }` out of `pools`.
 *
 * @example
 * pickFromPools({ a: ["x", "y"], b: ["z"] }, { mode: "daily" });
 */
export function pickFromPools<C extends string>(
  pools: Readonly<Partial<Record<C, readonly string[]>>>,
  options: PickOptions<C> = {},
): Pick<C> {
  const { mode = "random", weighting = "category", seed, local = false } = options;

  const wanted = options.category === undefined
    ? (Object.keys(pools) as C[])
    : ([] as C[]).concat(options.category as C | C[]);
  // Sorted and de-duplicated, so the pick does not depend on the order the
  // caller happened to list the categories in.
  const categories = [...new Set(wanted)]
    .filter((c) => (pools[c]?.length ?? 0) > 0)
    .sort();
  if (!categories.length) {
    throw new RangeError(`pick: no animations in ${wanted.length ? wanted.join(", ") : "the given pools"}`);
  }

  let random: () => number;
  if (mode === "random") {
    random = options.random
      ?? (seed === undefined ? Math.random : seededRandom(hashSeed(`random|${seed}`)));
  } else if (mode === "hourly" || mode === "daily") {
    const period = periodIndex(mode, readClock(options.now), local);
    random = seededRandom(hashSeed(`${mode}|${period}|${seed ?? ""}|${categories.join(",")}`));
  } else {
    throw new RangeError(`pick: unknown mode "${String(mode)}"`);
  }

  if (weighting === "animation") {
    let n = index(random(), categories.reduce((sum, c) => sum + pools[c]!.length, 0));
    for (const category of categories) {
      const pool = pools[category]!;
      if (n < pool.length) return { category, id: pool[n] };
      n -= pool.length;
    }
  }

  const category = categories.length === 1 ? categories[0] : categories[index(random(), categories.length)];
  const pool = pools[category]!;
  return { category, id: pool[index(random(), pool.length)] };
}
