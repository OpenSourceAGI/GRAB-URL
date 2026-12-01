# CLAUDE.md — `loading-animations`

**Published on its own**, and built into `dist/animations.*` (exposed as
`grab-url/animations`).

One package, five kinds of loader: **tree-shakable SVG spinners** (`src/svg/`),
**single-div CSS drawings** (`src/singlediv/`), the **thinking orb**
(`src/thinking-orb/`) for the web, **terminal spinners** (`src/cli/`) for the CLI,
and a **picker** (`src/random/`) that chooses between them.

## Tree-shakability is the feature

`src/svg/index.ts` is a **generated barrel**. It is produced by:

```bash
npm run make:icons
# npx export-svg-typescript -i packages/loading-animations/src/svg -o packages/loading-animations/src/svg/index.ts
```

So: **add or edit the `.svg` files, then regenerate the barrel.** Hand-editing
`index.ts` is overwritten on the next `npm run make`.

One export per animation, no module-scope side effects — a consumer importing
one spinner must not pull in all of them.

## The web barrel

`grab-url/animations` is built from **`src/index.ts`**, a hand-written barrel that
re-exports `svg/`, `singlediv/`, `thinking-orb/` and `random/`. (Before the orb
it was built straight from the generated `src/svg/index.ts`.) The standalone
package has its own subpath entries — `./svg`, `./singlediv`, `./thinking-orb`,
`./random` — and no `./web`; the barrel is for `grab-url` only. A new web
animation goes in its own folder, gets an export line in `src/index.ts`, and (to
be published standalone) an entry in `vite.config.ts` and `exports`.

## The thinking orb is DOM code, not a string

`src/thinking-orb/index.ts` mounts into an element you hand it, injects its CSS
once and shares one `requestAnimationFrame` loop between every orb. It must stay
**safe to import in SSR/Node**: the `matchMedia` listener is registered on the
first mount (`watchReducedMotion`), not at module scope, and `requestAnimationFrame`
is guarded. Do not add a top-level `matchMedia`/`document`/`window` reference —
`test/thinking-orb.test.ts` and `test/packaging.test.ts` import it with none of them.

## The picker returns a name, not an animation

`src/random/index.ts` maps `{ category, id }` and imports no renderer (that would
defeat tree-shaking). Categories: `svg`, `singlediv`, `quantum-sphere`,
`thinking-orb`, `cli`. `SVG_ANIMATION_NAMES` and `CLI_SPINNER_NAMES` are
**hand-written lists** — reading them off the generated barrels would import all
of them — so **adding an `.svg` or a terminal spinner means updating them**;
`test/loading-random.test.ts` fails if they drift. `CLI_SPINNER_NAMES` is sorted
because an hourly/daily pick indexes into it (the CLI sorts `spinnerTypes` the
same way).

`src/random/core.ts` is the catalog-free engine (`pickFromPools`); the CLI imports
that, so its bundle carries none of the web catalog. Time modes are a pure
function of clock + seed + categories — no timers, no storage — and cut on **UTC**
by default so SSR and the browser agree. Don't make the default local time.

## Build notes

The `svg/` directory is excluded from coverage (it is generated assets, not
logic). The CLI spinners are the tested half.

## Layout

`src/svg/` (the SVGs + the generated barrel) · `src/singlediv/` (hand-written;
lazy loads a.singlediv.com CSS drawings in a Shadow DOM) · `src/thinking-orb/` ·
`src/random/` · `src/index.ts` (web barrel) · `src/cli/` (terminal spinners)

Tests: `test/icon.test.ts`, `test/singlediv.test.ts`, `test/thinking-orb.test.ts`,
`test/loading-random.test.ts`; `test/packaging.test.ts` checks the built
`grab-url/animations`.
