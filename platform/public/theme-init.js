// Applies the saved light/dark choice before the page paints, so there is no flash.
// Loaded as a separate file because the Content-Security-Policy forbids inline scripts.
(function () {
  var mode = 'system';
  try {
    mode = localStorage.getItem('hacktrail-mode') || 'system';
  } catch (error) {
    // Storage can be blocked; fall back to the system setting.
  }
  var root = document.documentElement;
  if (mode === 'light' || mode === 'dark') root.dataset.theme = mode;
  var dark =
    mode === 'dark' ||
    (mode !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark);
})();
