/**
 * @file index.ts
 * @description The web entry — what `grab-url/animations` is built from. A pure
 * re-export barrel: every animation is its own export and nothing here runs at
 * import time, so a consumer of one spinner does not pull in the others.
 *
 * The CLI spinners are not here (they are `loading-animations`' root export) and
 * `src/svg/index.ts` stays the generated barrel; edit the `.svg` files and run
 * `npm run make:icons`, never this file, to add a spinner.
 */

export * from "./svg/index";
export * from "./singlediv/index";
export * from "./thinking-orb/index";
export * from "./random/index";
