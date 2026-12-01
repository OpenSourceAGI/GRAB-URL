<!-- template-git-repo:badges:start -->
<p align="center">
    <a href="https://grab.js.org"><img src="https://img.shields.io/badge/Docs-blue?logo=ReadTheDocs&logoColor=white" alt="Documentation" /></a>
    <a href="https://stackblitz.com/github/OpenSourceAGI/GRAB-URL/tree/master/packages/loading-animations"><img height="20px" src="https://developer.stackblitz.com/img/open_in_stackblitz.svg" alt="Open in StackBlitz" /></a>
    <br />
    <a href="https://www.npmjs.com/package/loading-animations"><img src="https://img.shields.io/npm/dm/loading-animations.svg" alt="NPM Monthly Downloads" /></a>
    <a href="https://www.npmjs.com/package/loading-animations"><img src="https://img.shields.io/npm/v/loading-animations.svg" alt="npm version" /></a>
    <a href="https://www.npmjs.com/package/loading-animations"><img src="https://img.shields.io/npm/dt/loading-animations.svg" alt="NPM Total Downloads" /></a>
    <a href="https://www.npmjs.com/package/loading-animations"><img src="https://img.shields.io/npm/types/loading-animations" alt="TypeScript types" /></a>
    <a href="https://packagephobia.com/result?p=loading-animations"><img src="https://packagephobia.com/badge?p=loading-animations" alt="Install size" /></a>
    <br />
    <a href="https://github.com/OpenSourceAGI/GRAB-URL/stargazers"><img src="https://img.shields.io/github/stars/OpenSourceAGI/GRAB-URL" alt="GitHub Stars" /></a>
    <a href="https://github.com/OpenSourceAGI/GRAB-URL/issues"><img src="https://img.shields.io/github/issues/OpenSourceAGI/GRAB-URL?logo=github" alt="GitHub Issues" /></a>
    <a href="https://github.com/OpenSourceAGI/GRAB-URL/pulls"><img src="https://img.shields.io/github/issues-pr/OpenSourceAGI/GRAB-URL?logo=github&label=PRs" alt="Open Pull Requests" /></a>
    <a href="https://github.com/OpenSourceAGI/GRAB-URL/pulls?q=is%3Apr+is%3Aclosed"><img src="https://img.shields.io/github/issues-pr-closed/OpenSourceAGI/GRAB-URL?logo=github&label=PRs%20merged&color=8957e5" alt="Merged Pull Requests" /></a>
    <a href="https://github.com/OpenSourceAGI/GRAB-URL/discussions"><img src="https://img.shields.io/github/discussions/OpenSourceAGI/GRAB-URL" alt="GitHub Discussions" /></a>
    <a href="https://github.com/OpenSourceAGI/GRAB-URL/commits/master/"><img src="https://img.shields.io/github/last-commit/OpenSourceAGI/GRAB-URL.svg" alt="GitHub last commit" /></a>
    <br />
    <img src="https://img.shields.io/badge/npm-CB3837?logo=npm&logoColor=white" alt="npm" /> <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /> <img src="https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white" alt="Vite" />
</p>
<!-- template-git-repo:badges:end -->

# @grab-url/loading-animations

Tree-shakable collections of loading animations:

- **SVG** — 25 animated SVG spinners for the browser, each rendered by a single function call. Customize colors, size, width, and height per call.
- **Single Div** — a random one of **294** pure-CSS drawings from [a.singlediv.com](https://a.singlediv.com) (150 in `main.css` + 144 in `2014-2019.css`), with the stylesheet lazy loaded on demand.
- **Thinking orb** — a dot-sphere "Thinking…" status row: a 3D ball of dots with a shimmering label that crossfades between steps. Vanilla DOM, safe to import in SSR.
- **CLI** — Unicode/emoji spinner frame data for terminal UIs (used by [`grab-url-cli`](../grab-url-cli)).
- **Picker** — `pickLoadingAnimation()` chooses between all of the above (and the [quantum sphere](../quantum-sphere-loading-animation)): at random, within a category, or the same pick for the whole hour or day.

All are zero-dependency and named-exported so bundlers strip out anything you don't use.

## Install (within the monorepo)

```json
{ "dependencies": { "@grab-url/loading-animations": "*" } }
```

## SVG usage

```ts
import { loadingSpinner, loadingRing, loadingPacman } from "@grab-url/loading-animations/svg";
// Inside this monorepo you can also import straight from source (no build step):
// import { loadingSpokes } from "loading-animations/svg/src";

// Returns an SVG string you can drop into innerHTML / dangerouslySetInnerHTML
element.innerHTML = loadingSpinner({
  colors: ["#0099e5", "#ff4c4c"], // override existing colors in order
  size: 100,                       // shorthand for width + height
});

// Or specify dimensions independently
element.innerHTML = loadingRing({ width: 64, height: 64 });
```

### Available SVG spinners

**Multi-color** — `loadingBouncyBall`, `loadingDoubleRing`, `loadingEclipse`, `loadingEllipsis`, `loadingFloatingSearch`, `loadingGears`, `loadingInfinity`, `loadingOrbital`, `loadingPacman`, `loadingPulseBars`, `loadingRedBlueBall`, `loadingReloadArrow`, `loadingRing`, `loadingRipple`, `loadingSpinner`, `loadingSpinnerOval`, `loadingSquareBlocks`.

**Monochrome** — minimal single-color spinners that pair with the [`Spinner`](#react-spinner) React component. Each contains exactly one hex color, so `colors: ["#..."]` restyles the whole animation:
`loadingSpokes`, `loadingCircleNotch`, `loadingPinwheel`, `loadingCircleTrack`, `loadingDotsBounce`, `loadingPulseRing`, `loadingEqualizerBars`, `loadingInfiniteDash`.

| Export | Look |
| --- | --- |
| `loadingSpokes` | 8 radiating spokes, rotating (the default spinner) |
| `loadingCircleNotch` | Open circular arc, rotating |
| `loadingPinwheel` | Three interlocking arcs inside a circle, rotating |
| `loadingCircleTrack` | Rotating arc over a dimmed full-circle track |
| `loadingDotsBounce` | Three dots bouncing in sequence |
| `loadingPulseRing` | Two rings expanding and fading outward |
| `loadingEqualizerBars` | Three bars pulsing like an equalizer |
| `loadingInfiniteDash` | Dash travelling around an infinity loop |

Each accepts a `LoadingOptions` object:

```ts
type LoadingOptions = {
  colors?: string[]; // hex colors to substitute, in source order
  width?: number;    // default 200
  height?: number;   // default 200
  size?: number;     // shorthand: sets both width and height
};
```

The raw `.svg` files also live in [src/svg/](src/svg/) if you need to reference them directly.

## Single Div usage

Shows a random [single-div CSS drawing](https://a.singlediv.com) by Lynn Fisher as a loading
placeholder. Drawings come from two stylesheets, combined into one pool of **294**:

| Stylesheet | Drawings |
| --- | --- |
| [`main.css`](https://a.singlediv.com/css/main.css) (2020 onward, incl. #divtober) | 150 |
| [`2014-2019.css`](https://a.singlediv.com/css/2014-2019.css) (archive) | 144 |
| **Total** (`SINGLEDIV_COUNT`) | **294** |

Only the stylesheet that holds the chosen drawing is loaded, and only once the target
scrolls into view. It is rendered inside a Shadow DOM so the site's global CSS reset never
touches your page.

```ts
import { showRandomSingleDiv } from "@grab-url/loading-animations/singlediv";
// or from source inside this monorepo: "loading-animations/singlediv/src"

const loader = showRandomSingleDiv("#loader", { height: 300, scale: 0.75 });
console.log(loader.id);   // e.g. "bounce"
await loader.loaded;      // stylesheet finished loading
loader.remove();          // when your content is ready
```

| Option   | Default                                 | Description                                       |
| -------- | --------------------------------------- | ------------------------------------------------- |
| `id`     | random                                  | Show a specific drawing instead of a random one   |
| `ids`    | `SINGLEDIV_IDS`                          | Pool of ids to pick from                          |
| `cssUrl` | the sheet holding `id`                   | Stylesheet URL, e.g. a self-hosted copy           |
| `lazy`   | `true`                                  | Wait until the target is visible to load the CSS  |
| `height` | `400`                                   | Height of the drawing box in px                   |
| `scale`  | `1`                                     | Zoom factor for the drawing                       |

Other exports:

- `SINGLEDIV_IDS` — all 294 drawing ids (`#id` selectors) from both stylesheets, e.g. `bounce`, `witchy`, `camera`, `bb8`. Bundled, because a.singlediv.com sends no CORS headers so browsers can't read the rules back from the stylesheets.
- `SINGLEDIV_MAIN_IDS` (150) / `SINGLEDIV_2014_2019_IDS` (144) — the ids per stylesheet; `SINGLEDIV_COUNT` — the total (294).
- `SINGLEDIV_CSS_URL` / `SINGLEDIV_2014_2019_CSS_URL` / `SINGLEDIV_CSS_URLS` — the stylesheet URLs; `singleDivCssUrl(id)` — which one holds a drawing.
- `randomSingleDivId(ids?)` — pick a random id.
- `parseSingleDivIds(cssText)` — extract every `#id` selector from CSS text (ignores hex colors).
- `loadSingleDivIds(cssUrls?)` — fetch one or more stylesheets (default: both) and return their combined ids, falling back to `SINGLEDIV_IDS` if a fetch fails.

## Thinking orb usage

A ball of dots spinning in 3D with a moving light patch, plus a shimmering label that crossfades
between steps. Importing it touches no browser global; the shared animation loop, the
reduced-motion listener and the stylesheet are set up by the first call. Under
`prefers-reduced-motion` it draws one still frame and the label stops shimmering.

```ts
import { createThinkingIndicator, mountOrb } from "@grab-url/loading-animations/thinking-orb";
// or from source inside this monorepo: "loading-animations/thinking-orb/src"
// or, with grab-url installed: import { createThinkingIndicator } from "grab-url/animations";

const indicator = createThinkingIndicator(document.querySelector("#status")!, { label: "Thinking…" });
indicator.setLabel("Searching the web…");   // crossfades
indicator.destroy();                         // removes it and stops its animation

// Cycle labels automatically:
createThinkingIndicator(el, { steps: ["Thinking…", "Reading web page…"], stepInterval: 2800 });

// The orb alone, on an <svg> you already have:
const orb = mountOrb(svgEl, { dots: 88 });
```

| Option (`createThinkingIndicator`) | Default | Description |
| --- | --- | --- |
| `label` | `Thinking…` | First label |
| `steps` / `stepInterval` | — / `2800` | Labels to cycle through, and the milliseconds between them |
| `size` | `26` | Orb size in CSS px |
| `chevron` | `true` | Show the › after the label |
| `onClick` | — | Turns the row into a `button` and calls this on click |
| `dots`, `speed`, `pulse`, `tilt`, `color` | `88`, `0.6`, `1`, `0.35`, `currentColor` | Orb options, also accepted by `mountOrb` |

Colors come from the CSS variables `--to-dot`, `--to-muted` and `--to-bright` on any ancestor.
The handle has `setLabel`, `setSteps`, `stopSteps`, `destroy` and `orb` (the `mountOrb` handle,
with `draw`, `set` and `destroy`).

## Choosing an animation

`pickLoadingAnimation()` returns *which* animation — `{ category, id }` — never the animation
itself, so importing it does not pull in every renderer.

```ts
import {
  pickLoadingAnimation, hourlyLoadingAnimation, dailyLoadingAnimation,
  WEB_LOADING_CATEGORIES,
} from "@grab-url/loading-animations/random";
// or from source inside this monorepo: "loading-animations/random/src"
// or, with grab-url installed: from "grab-url/animations"

pickLoadingAnimation();                                       // any animation, fresh each call
pickLoadingAnimation({ category: "svg" });                    // any SVG spinner
pickLoadingAnimation({ category: ["svg", "thinking-orb"] });  // either of two categories
pickLoadingAnimation({ category: WEB_LOADING_CATEGORIES });   // everything a browser can draw
hourlyLoadingAnimation();                                     // the same pick all hour
dailyLoadingAnimation({ category: "singlediv" });             // the same drawing all day
```

| Category | `id` is | Render it with |
| --- | --- | --- |
| `svg` | an export of the SVG barrel, e.g. `loadingSpokes` | `svg[id]({ size })` |
| `singlediv` | a drawing id, e.g. `bounce` | `showRandomSingleDiv(el, { id })` |
| `quantum-sphere` | `quantumOrbital` | `QuantumOrbital` from [`quantum-sphere-loading-icon`](../quantum-sphere-loading-animation) |
| `thinking-orb` | `thinkingOrb` | `createThinkingIndicator(el)` |
| `cli` | a terminal spinner name, e.g. `dots` | the frames exported from this package's root |

Exports: `LOADING_CATEGORIES`, `WEB_LOADING_CATEGORIES` (everything but `cli`),
`TERMINAL_LOADING_CATEGORIES` (`cli`), `LOADING_ANIMATIONS` (every id by category),
`SVG_ANIMATION_NAMES`, `CLI_SPINNER_NAMES`, `pickLoadingAnimation`, `randomLoadingAnimation`,
`hourlyLoadingAnimation`, `dailyLoadingAnimation`, and the generic `pickFromPools`.

| Option | Description |
| --- | --- |
| `mode` | `"random"` (default, a fresh pick per call), `"hourly"` or `"daily"` |
| `category` | One category or a list; default is all five |
| `weighting` | `"category"` (default): pick a category first, each equally likely, then an animation inside it — so the one-entry orb is not drowned out by 294 drawings. `"animation"`: uniform over every animation |
| `seed` | `random`: reproducible. `hourly` / `daily`: mixed into the period, so seeds differ but each is stable |
| `random` | `random` only: a `() => [0, 1)` used instead of `Math.random`; wins over `seed` |
| `now` | `hourly` / `daily` only: a `Date`, epoch ms, or a function returning either. Default `Date.now()` |
| `local` | `hourly` / `daily` only: cut periods on local time. Default is UTC, so a server and a browser agree and SSR does not hydrate into a different animation |
| `pools` | Replace the id list of any category |

The time modes are a pure function of the clock, the seed and the category: no timers, no
storage. Every call within the same hour (or day) returns the same animation, and the pick
re-rolls at the top of the hour (or at midnight). It is stable only while the lists are —
shipping a new animation re-rolls the current period once.

```ts
dailyLoadingAnimation({ now: Date.UTC(2026, 11, 1) });         // injected clock
pickLoadingAnimation({ category: "svg", random: () => 0 });    // injected random: the first SVG
```

The CLI's `getRandomSpinner()` (in `grab-url-cli`) takes the same `mode`, `seed`, `now` and
`random` options over the terminal spinners.

## CLI usage

Each terminal spinner is either a plain `string` (1 char per frame) or a `[string, n]` tuple where `n` is the character length of each frame.

```js
import { dots, bouncingBar } from "@grab-url/loading-animations";

// Plain string (n = 1) — split per character
const frames = [...dots]; // ["⠋", "⠙", "⠹", ...]

// Tuple — split into chunks of n characters
const [data, n] = Array.isArray(bouncingBar) ? bouncingBar : [bouncingBar, 1];
const frames2 = data.match(new RegExp(`.{1,${n}}`, "g"));
```

Includes `dots`, `dots2`–`dots14`, `dotsCircle`, `sand`, `line`, `pipe`, `simpleDotsScrolling`, `star`, `flip`, `growVertical`, `growHorizontal`, `balloon`, `balloon2`, `noise`, `boxBounce`, `boxBounce2`, `triangle`, `arc`, `circle`, `squareCorners`, `circleQuarters`, `circleHalves`, `squish`, `toggle3`–`toggle8`, and more.

## React `Spinner`

A React wrapper over the eight monochrome variants ships with the docs site at
[`docs/components/ui/spinner.tsx`](../../docs/components/ui/spinner.tsx). It is a plain
shadcn/ui-style component — copy it into any project with Tailwind CSS and `lucide-react`:

```tsx
import { Spinner } from "@/components/ui/spinner";

<Spinner />                              // spokes
<Spinner variant="circle" />             // rotating arc
<Spinner variant="pinwheel" />
<Spinner variant="circle-filled" />      // arc over a dimmed track
<Spinner variant="ellipsis" />           // bouncing dots
<Spinner variant="ring" />               // expanding rings
<Spinner variant="bars" />               // equalizer bars
<Spinner variant="infinite" />           // infinity dash
<Spinner variant="bars" size={48} className="text-primary" />
```

Every variant inherits `currentColor`, so `className="text-primary"` (or any text color)
is all it takes to restyle it. See the live grid at
[/docs/loading-animations](https://grab-url.com/docs/loading-animations).

## Regenerating the barrel

After adding or editing an `.svg` file in [src/svg/](src/svg/), regenerate
[src/svg/index.ts](src/svg/index.ts):

```sh
npx export-svg-typescript@latest -i ./src/svg -o ./src/svg/index.ts
```

## What's in this package

| Path                                                        | Purpose                                          |
| ----------------------------------------------------------- | ------------------------------------------------ |
| [src/svg/index.ts](src/svg/index.ts)                         | Auto-generated barrel of customizable SVG spinners |
| [src/svg/*.svg](src/svg/)                                    | Source SVG files                                 |
| [src/singlediv/index.ts](src/singlediv/index.ts)             | Lazy-loaded random single-div CSS drawings       |
| [src/thinking-orb/index.ts](src/thinking-orb/index.ts)       | The thinking orb: `mountOrb`, `createThinkingIndicator` |
| [src/random/index.ts](src/random/index.ts)                   | Categories, catalog and `pickLoadingAnimation`   |
| [src/random/core.ts](src/random/core.ts)                     | The seeded-pick engine, catalog-free (the CLI imports this) |
| [src/index.ts](src/index.ts)                                 | Hand-written web barrel — what `grab-url/animations` is built from |
| [src/cli/index.js](src/cli/index.js)                         | Barrel re-export for terminal spinners           |
| [src/cli/loading-animations-emojis.js](src/cli/loading-animations-emojis.js) | Frame data for terminal spinners         |

## License

MIT

## Agent Skill

Teach your coding agent (Claude Code, Cursor, Gemini, Codex, Antigravity, etc.) how to use this package with the [`use-loading-animations`](../../skills/use-loading-animations/SKILL.md) skill.

**One command:**

```bash
npx skills add OpenSourceAGI/GRAB-URL@use-loading-animations
```

**Or manually**, copy the skill into your agent's skills folder:

```bash
mkdir -p ~/.claude/skills/use-loading-animations
curl -fsSL https://raw.githubusercontent.com/OpenSourceAGI/GRAB-URL/master/skills/use-loading-animations/SKILL.md \
  -o ~/.claude/skills/use-loading-animations/SKILL.md
```

Use `.claude/skills/use-loading-animations/SKILL.md` inside a project instead of `~/.claude/...` to scope it to that repo.
