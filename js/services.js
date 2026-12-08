// Services page: service cards from site_settings.services only. An empty list hides the block.
(function () {
  'use strict';
  var SL = window.SL;
  var loaded = false;

  function render() {
    var grid = document.getElementById('services-grid');
    if (!loaded) { grid.innerHTML = SL.stateBox('loading', SL.t('loading')); return; }
    var services = SL.serviceCards((SL.data.settings || {}).services);
    document.getElementById('services').hidden = !services;
    grid.innerHTML = services;
  }

  render();
  SL.onLang(render);
  SL.loadSettings().then(function () { loaded = true; render(); });
})();
