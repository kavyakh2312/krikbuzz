// Loaded before anything is painted, so a saved theme never flashes the other one.
// It is a file of its own because the content policy allows no inline scripts.
(function () {
  try {
    var t = localStorage.getItem('krikbuzz.theme');
    if (t !== 'light' && t !== 'dark') return; // no choice yet: the stylesheet follows the device
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name=color-scheme]').content = t;
  } catch (e) { /* storage is blocked: follow the device */ }
})();
