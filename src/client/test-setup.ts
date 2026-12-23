import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach } from 'vitest';

afterEach(() => cleanup());
// Whole-app renders are slower when all test projects run in parallel: give findBy* more time.
configure({ asyncUtilTimeout: 4000 });

// jsdom lacks a few element APIs that Radix (Select, Sheet) calls; no-ops are enough for tests.
const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
proto.scrollIntoView ??= () => {};
proto.hasPointerCapture ??= () => false;
proto.releasePointerCapture ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Toasts (sonner) are removed by a timer 200 ms after they close, even once unmounted: let it fire while jsdom
// is still there, or the run fails with "window is not defined". The real timer: a test may have left fake ones.
const realSetTimeout = globalThis.setTimeout;
afterAll(() => new Promise<void>((resolve) => realSetTimeout(resolve, 250)));
