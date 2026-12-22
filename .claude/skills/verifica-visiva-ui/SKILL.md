---
name: verifica-visiva-ui
description: Check a Spuntino UI change with your own eyes before the PR: production build, preview, screenshots on mobile (375 px) and desktop, the flow actually used, reduced motion, axe. Use after any change to what the app shows, when the user asks to "controllare visivamente", or before opening a PR that touches the client.
---

# Verifica visiva UI

The user tries Spuntino from their phone: a UI request without other details means **mobile**, and desktop must stay
right too. Never ask the user to check by hand what you can check yourself. Answer in Italian.

## Before writing the change

Use the installed skills that fit, and say which ones shaped the change:
- `modern-web-guidance` for HTML, CSS and browser APIs (run it with `pnpm dlx`, `npx` is not on the PATH here);
- `ui-ux-pro-max` for interaction, motion and accessibility rules;
- `accessibility` for anything a screen reader or keyboard user meets;
- `design-taste-frontend` for whole new screens.

## Check

1. `pnpm build`, then the preview (`.claude/launch.json`, `spuntino-build`). Unregister the service worker and clear
   its caches before reloading, or the page shows the previous build.
2. Sign in with a throwaway test user (see the `misura-prestazioni` skill for creating one; delete it at the end).
3. `resize_window` mobile (375×812): screenshot the changed screen, then **use the flow** (open, choose, apply) and
   screenshot the result. Then desktop.
4. Motion: the dev machine has "reduce motion" on, so check the still version as it comes, and the animated one with a
   temporary page style (pause it, set `currentTime`, zoom on the element).
5. Dark theme is the dev default; if colours changed, check the light theme too.
6. `pnpm exec playwright test tests/e2e/a11y.spec.ts` covers axe on the main pages; add the new page there when a
   page is added.
7. Remove every probe (`#probe-*` elements and styles), reset the viewport with `resize_window` desktop.

## Report

The screenshots that matter (mobile first), what you used, what you could not check (for example smoothness on a real
Android phone) and what the user should look at on their device.
