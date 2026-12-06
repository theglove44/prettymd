// Applies saved appearance settings before the page paints, so there's no
// flash of the wrong theme. Loaded as a plain (blocking) script.
(function () {
  var s = {};
  try { s = JSON.parse(localStorage.getItem('prettymd.settings') || '{}') || {}; } catch (e) { /* defaults */ }
  var root = document.documentElement;
  root.dataset.theme = s.theme || 'auto';
  root.dataset.font = s.font || 'serif';
  root.dataset.width = s.width || 'medium';
  root.style.setProperty('--text-size', (s.size || 18) + 'px');
})();
