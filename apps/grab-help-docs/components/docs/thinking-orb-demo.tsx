'use client';

/**
 * @file thinking-orb-demo.tsx
 * @description Live demo for the thinking orb in `loading-animations`. The orb
 * is vanilla DOM, so it is mounted from an effect — it needs a real element and
 * must be torn down on unmount, or its shared animation loop keeps running.
 */

import { useEffect, useRef } from 'react';
import { createThinkingIndicator } from 'loading-animations/thinking-orb/src';

const STEPS = ['Thinking\u2026', 'Searching the web\u2026', 'Reading web page\u2026', 'Writing the answer\u2026'];

export function ThinkingOrbPreview() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const indicator = createThinkingIndicator(el, { steps: STEPS, size: 32 });
    return () => indicator.destroy();
  }, []);

  return (
    <div
      ref={host}
      className="not-prose my-6 flex min-h-24 items-center justify-center rounded-lg border bg-neutral-950 p-6 text-sm text-neutral-300"
    />
  );
}
