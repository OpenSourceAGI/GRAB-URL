---
name: use-loading-animations
version: 1.0.0
description: Add tree-shakable SVG loading spinners, a thinking-orb loader, random single-div CSS loaders, CLI spinner frames and random/hourly/daily animation picking with `@grab-url/loading-animations` instead of writing spinner markup by hand.
category: development
type: guidance
languages: [javascript, typescript]
---

# Use `loading-animations` for spinners

```bash
npm i @grab-url/loading-animations      # inside the monorepo: "@grab-url/loading-animations": "*"
```

```ts
import { loadingSpinner, loadingRing } from "@grab-url/loading-animations/svg";
el.innerHTML = loadingSpinner({ colors: ["#0099e5"], size: 100 });   // returns an SVG string

import { showRandomSingleDiv } from "@grab-url/loading-animations/singlediv";
const loader = showRandomSingleDiv("#loader", { height: 300, scale: 0.75 });
await loader.loaded;  /* …content ready… */ loader.remove();
```

- 25 SVG spinners (`loadingSpokes`, `loadingCircleNotch`, `loadingPinwheel`, `loadingDotsBounce`, `loadingPulseRing`, …). Options: `colors`, `width`, `height`, `size`.
- Monochrome spinners take exactly one color: `colors: ["#…"]`.
- 294 single-div CSS drawings, rendered in Shadow DOM, stylesheet lazy-loaded.
- Thinking orb (dot-sphere "Thinking…" status row, vanilla DOM, SSR-safe to import): `import { createThinkingIndicator } from "@grab-url/loading-animations/thinking-orb"`, then `.setLabel("Searching…")`, `.destroy()`; or `{ steps: [...] }` to cycle labels.
- To let the app choose, `pickLoadingAnimation({ category, mode })` from `@grab-url/loading-animations/random` returns `{ category, id }` (it names an animation, it does not render one). `category` is `svg | singlediv | quantum-sphere | thinking-orb | cli` or a list (`WEB_LOADING_CATEGORIES` leaves `cli` out). `mode` is `random` (default), `hourly` or `daily`; the last two give the same pick for the whole hour/day with no timers or storage (UTC periods; `local: true` for local). Inject `now`, `random` or `seed` in tests.
- Import named exports only so bundlers drop the rest. If `grab-url` is installed, `grab-url/animations` re-exports all of these (SVG spinners, single-div, the orb and the picker).
