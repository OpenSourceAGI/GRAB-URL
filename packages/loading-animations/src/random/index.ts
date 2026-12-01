/**
 * @file index.ts
 * @description Choose a loading animation: at random, within a category, or
 * stable for the hour or the day. Returns *which* animation (`{ category, id }`),
 * never the animation itself — importing every renderer here would defeat the
 * tree-shaking the rest of the package is built around.
 *
 * | category         | `id` is…                                  | render it with |
 * | ---------------- | ----------------------------------------- | -------------- |
 * | `svg`            | an export of `grab-url/animations`        | `svg[id]({ size })` |
 * | `singlediv`      | a drawing id from a.singlediv.com         | `showRandomSingleDiv(el, { id })` |
 * | `quantum-sphere` | `quantumOrbital`                          | `<QuantumOrbital />` from `grab-url/icons/quantum-sphere` |
 * | `thinking-orb`   | `thinkingOrb`                             | `createThinkingIndicator(el)` |
 * | `cli`            | a terminal spinner name                   | frames from `loading-animations` |
 *
 * `SVG_ANIMATION_NAMES` and `CLI_SPINNER_NAMES` are written out by hand rather
 * than read off the generated barrels, because reading the barrel means
 * importing all of it. `test/loading-random.test.ts` fails if either drifts from
 * its source.
 */

import { SINGLEDIV_IDS } from "../singlediv/index";
import { pickFromPools } from "./core";
import type { PickOptions } from "./core";

export { pickFromPools } from "./core";
export type { Clock, Pick, PickMode, PickOptions } from "./core";

/** Every kind of loading animation the package ships. */
export const LOADING_CATEGORIES = ["svg", "singlediv", "quantum-sphere", "thinking-orb", "cli"] as const;

export type LoadingCategory = (typeof LOADING_CATEGORIES)[number];

/** The categories a browser can draw. Pass as `category` to leave the terminal spinners out. */
export const WEB_LOADING_CATEGORIES = ["svg", "singlediv", "quantum-sphere", "thinking-orb"] as const satisfies readonly LoadingCategory[];

/** The categories a terminal can draw. */
export const TERMINAL_LOADING_CATEGORIES = ["cli"] as const satisfies readonly LoadingCategory[];

/** Export names of the generated `src/svg/index.ts` barrel. */
export const SVG_ANIMATION_NAMES: readonly string[] = [
  "loadingBouncyBall", "loadingCircleNotch", "loadingCircleTrack", "loadingDotsBounce",
  "loadingDoubleRing", "loadingEclipse", "loadingEllipsis", "loadingEqualizerBars",
  "loadingFloatingSearch", "loadingGears", "loadingInfiniteDash", "loadingInfinity",
  "loadingOrbital", "loadingPacman", "loadingPinwheel", "loadingPulseBars",
  "loadingPulseRing", "loadingRedBlueBall", "loadingReloadArrow", "loadingRing",
  "loadingRipple", "loadingSpinnerOval", "loadingSpinner", "loadingSpokes",
  "loadingSquareBlocks",
];

/** Export names of `src/cli/loading-animations-emojis.js`, sorted — the order the CLI's `spinnerTypes` uses. */
export const CLI_SPINNER_NAMES: readonly string[] = [
  "aesthetic", "arc", "arrow", "arrow2", "arrow3", "balloon", "balloon2", "betaWave",
  "bluePulse", "bouncingBall", "bouncingBar", "boxBounce", "boxBounce2", "christmas",
  "circle", "circleHalves", "circleQuarters", "clock", "dots", "dots10", "dots11",
  "dots12", "dots13", "dots14", "dots2", "dots3", "dots4", "dots5", "dots6", "dots7",
  "dots8", "dots9", "dotsCircle", "earth", "fingerDance", "flip", "grenade",
  "growHorizontal", "growVertical", "hearts", "line", "mindblown", "monkey", "moon",
  "noise", "orangeBluePulse", "orangePulse", "pipe", "point", "runner", "sand",
  "simpleDotsScrolling", "smiley", "speaker", "squareCorners", "squish", "star",
  "timeTravel", "toggle10", "toggle11", "toggle12", "toggle3", "toggle4", "toggle5",
  "toggle6", "toggle7", "toggle8", "toggle9", "triangle", "weather",
];

/** Every animation id, by category. */
export const LOADING_ANIMATIONS: Readonly<Record<LoadingCategory, readonly string[]>> = {
  svg: SVG_ANIMATION_NAMES,
  singlediv: SINGLEDIV_IDS,
  "quantum-sphere": ["quantumOrbital"],
  "thinking-orb": ["thinkingOrb"],
  cli: CLI_SPINNER_NAMES,
};

/** One chosen animation. See the table at the top of this file for what `id` names. */
export interface LoadingChoice {
  category: LoadingCategory;
  id: string;
}

export interface PickLoadingOptions extends PickOptions<LoadingCategory> {
  /** Replace the id list of any category, e.g. to restrict `svg` to the ones you use. */
  pools?: Partial<Record<LoadingCategory, readonly string[]>>;
}

/**
 * Choose a loading animation.
 *
 * @example
 * pickLoadingAnimation();                                        // any animation
 * pickLoadingAnimation({ category: "svg" });                     // any SVG spinner
 * pickLoadingAnimation({ category: WEB_LOADING_CATEGORIES });    // nothing terminal-only
 * pickLoadingAnimation({ mode: "hourly" });                      // same all hour
 * pickLoadingAnimation({ mode: "daily", category: "singlediv" });// same all day
 *
 * // Testable: inject the clock or the random source.
 * pickLoadingAnimation({ mode: "daily", now: Date.UTC(2026, 11, 1) });
 * pickLoadingAnimation({ random: () => 0 });
 */
export function pickLoadingAnimation(options: PickLoadingOptions = {}): LoadingChoice {
  const { pools, ...rest } = options;
  return pickFromPools({ ...LOADING_ANIMATIONS, ...pools }, rest);
}

/** `pickLoadingAnimation` with `mode: "random"`. */
export function randomLoadingAnimation(options: Omit<PickLoadingOptions, "mode"> = {}): LoadingChoice {
  return pickLoadingAnimation({ ...options, mode: "random" });
}

/** `pickLoadingAnimation` with `mode: "hourly"`: one animation per hour, no timers or storage. */
export function hourlyLoadingAnimation(options: Omit<PickLoadingOptions, "mode"> = {}): LoadingChoice {
  return pickLoadingAnimation({ ...options, mode: "hourly" });
}

/** `pickLoadingAnimation` with `mode: "daily"`: one animation per day, no timers or storage. */
export function dailyLoadingAnimation(options: Omit<PickLoadingOptions, "mode"> = {}): LoadingChoice {
  return pickLoadingAnimation({ ...options, mode: "daily" });
}
