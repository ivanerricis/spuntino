import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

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
