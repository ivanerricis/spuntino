// Applies saved appearance preferences before first paint (no flash of the wrong theme).
// External file instead of an inline script, so the CSP can stay script-src 'self'.
// Mirrors applyPreferences() in src/client/lib/preferences.ts: keep the two in sync.
(function () {
  var root = document.documentElement;
  var prefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem('spuntino:prefs') || '{}') || {};
  } catch (e) {
    prefs = {};
  }
  var theme = /^(light|crema|rosa|menta|lavanda|dark|blu|nero)$/.test(prefs.theme) ? prefs.theme : 'system';
  var dark =
    /^(dark|blu|nero)$/.test(theme) || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark);
  if (!/^(system|light|dark)$/.test(theme)) root.setAttribute('data-theme', theme);
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = theme === 'system' ? 'light dark' : dark ? 'dark' : 'light';
  // The browser's bar takes the background of the chosen theme.
  var backgrounds = {
    light: '#FEF9F5',
    crema: '#FEF2E5',
    rosa: '#FFEDF4',
    menta: '#E6F9F0',
    lavanda: '#F4F0FE',
    dark: '#1C1410',
    blu: '#0D1527',
    nero: '#000000',
  };
  var bars = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < bars.length; i++) {
    var own = /dark/.test(bars[i].getAttribute('media')) ? 'dark' : 'light';
    bars[i].content = backgrounds[theme === 'system' ? own : theme];
  }
  var allowed = {
    accent: /^(arancio|pomodoro|lampone|melanzana|mirtillo|menta|basilico|pistacchio|zafferano|cacao|fragola|confetto|custom)$/,
    text: /^(sm|md|lg|xl)$/,
    density: /^(comfortable|compact)$/,
    contrast: /^(normal|high)$/,
    motion: /^(system|reduce)$/,
    font: /^(default|hyperlegible)$/,
    rating: /^(star|heart|pizza|fork|fire|custom)$/,
  };
  for (var key in allowed) {
    if (prefs[key] && allowed[key].test(prefs[key])) root.setAttribute('data-' + key, prefs[key]);
  }
  var hex = /^#[0-9a-fA-F]{6}$/;
  if (prefs.accent === 'custom') {
    if (hex.test(prefs.customLight) && hex.test(prefs.customDark)) {
      root.style.setProperty('--accent-custom-light', prefs.customLight);
      root.style.setProperty('--accent-custom-dark', prefs.customDark);
    } else {
      root.setAttribute('data-accent', 'arancio');
    }
  }
  if (prefs.rating === 'custom') {
    // The user's own image, served by the API; the key changes with every upload (cache busting).
    if (/^[0-9a-f]{32}$/.test(prefs.ratingImage)) {
      root.style.setProperty('--rating-image', 'url("/api/profile/rating-image?v=' + prefs.ratingImage + '")');
    } else {
      root.removeAttribute('data-rating');
    }
  }
  if (!root.hasAttribute('data-text')) root.setAttribute('data-text', 'md');
})();
