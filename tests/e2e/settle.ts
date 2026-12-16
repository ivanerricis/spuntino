import type { Page } from '@playwright/test';

/**
 * Waits until the page is still: no CSS animation or transition running for 200 ms in a row (at most 3 s;
 * endless ones such as spinners don't count). Run it before axe: a contrast check on a frame where a toast is
 * still fading measures a half-transparent colour that no one reads. Waiting for a quiet stretch, not just for
 * the running animations, also covers a fade that has not started yet (Sonner starts it a frame after mounting).
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const running = () =>
      document
        .getAnimations()
        .some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity);
    const deadline = performance.now() + 3000;
    let quiet = 0;
    while (quiet < 2 && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      quiet = running() ? 0 : quiet + 1;
    }
  });
}
