---
name: misura-prestazioni
description: Measure how slow a Spuntino screen or interaction is (opening a sheet, a page, a list) on the local production build, with realistic test data, before and after a fix, then clean up. Use when the user says something "lagga", "è lento", "va a scatti", or asks to check performance.
---

# Misura prestazioni

Desktop Chrome is several times faster than a mid-range Android phone and phone emulation does not slow the CPU:
these numbers compare code, they never prove smoothness on the user's phone. Say so in the report and ask the user to
try the fix on their device before merging. Answer in Italian.

## 1. Ask first

With the questionnaire: which device and browser, and whether it is slow **every time** or **only the first time**
after opening the app. Every time → work done on each interaction (renders, fetches, layout). Only the first time →
one-off warm-up (mostly code compiled on first use), usually not worth chasing.

## 2. Build and test data

- `pnpm build`, then the preview server (`.claude/launch.json`, config `spuntino-build`, port 4173).
- Create a throwaway user with enough data (for example 60 places): a small `tsx` script run from the repo root that
  hashes a **random** password (`src/server/auth/password.ts`), inserts the user with `createDatabase`, writes the
  credentials to a file in the session scratchpad (never in the repo, never in chat), and creates the data through
  the API. Delete the script copy from the repo root afterwards.

## 3. Measure on the real build

- **Service worker first.** The PWA keeps serving the previous build. Before every reload:
  `navigator.serviceWorker.getRegistrations()` → `unregister()`, `caches.keys()` → `delete()`. Check that the
  `index-*.js` the page loaded matches the one in `dist/client/assets`, or the numbers are for old code.
- **Baseline before the fix.** Build the original file (`git show HEAD:<file>`), measure, then put the fix back.
- Time from the click to the end of React's work: `t0 = performance.now(); el.click(); await Promise.resolve(); await
  Promise.resolve();`. Repeat 5 times (close the overlay with its close button: Escape on `document` does not close a
  Radix dialog) and report the first open apart from the others.
- `PerformanceObserver` for `longtask`, `performance.getEntriesByType('resource')` for fetches during the
  interaction, `document.getAnimations()` for which properties animate (only `transform` and `opacity` stay on the
  compositor).
- The browser pane may produce no frames while not screenshotted: animations stay pending and `requestAnimationFrame`
  is throttled. Do not trust frame timings from it; take a screenshot to force a frame.
- This machine has the system "reduce motion" setting on: to look at an animation, add a temporary `<style>` in the
  page that applies it, pause it and set `currentTime`, then remove the style.

## 4. Report and clean up

- A small table: before and after, first open and the following ones, fetches during the interaction.
- Delete the test user (`DELETE FROM users WHERE username = '…'`, places and photos go with it) and the scratchpad
  credentials file. Stop the preview server before e2e.
