// Applies saved appearance preferences before first paint (no flash of the wrong theme).
// External file instead of an inline script, so the CSP can stay script-src 'self'.
(function () {
  var root = document.documentElement;
  var prefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem('spuntino:prefs') || '{}') || {};
  } catch (e) {
    prefs = {};
  }
  var theme = prefs.theme || 'system';
  var dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark);
  var allowed = {
    accent: /^(arancio|pomodoro|lampone|melanzana|mirtillo|menta|basilico|pistacchio|zafferano|cacao|custom)$/,
    text: /^(sm|md|lg|xl)$/,
    density: /^(comfortable|compact)$/,
    contrast: /^(normal|high)$/,
    motion: /^(system|reduce)$/,
    font: /^(default|hyperlegible)$/,
  };
  for (var key in allowed) {
    if (prefs[key] && allowed[key].test(prefs[key])) root.setAttribute('data-' + key, prefs[key]);
  }
  if (!root.hasAttribute('data-text')) root.setAttribute('data-text', 'md');
})();
