// Amorçage hors module : mise en page mobile (même si Chrome affiche le « site pour ordinateur »)
// et enregistrement du service worker (externalisé de index.html pour activer la CSP sans 'unsafe-inline').
(function () {
  var d = document.documentElement;
  function fit() {
    var touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;
    var sw = Math.min(screen.width, screen.height);
    var w = window.innerWidth;
    var phone = touch && sw < 700;
    var z = phone && w > screen.width * 1.25 ? w / screen.width : 1;
    d.style.zoom = z === 1 ? '' : String(z);
    d.classList.toggle('wide', !phone && w >= 900);
  }
  fit();
  window.addEventListener('resize', fit);

  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.Capacitor) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
