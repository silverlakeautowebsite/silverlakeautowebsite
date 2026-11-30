// Services page: service cards from site_settings.services only, then branches. Empty blocks are hidden.
(function () {
  'use strict';
  var SL = window.SL;
  var loaded = false;

  function render() {
    var grid = document.getElementById('services-grid');
    var branches = document.getElementById('branches');
    if (!loaded) { grid.innerHTML = SL.stateBox('loading', SL.t('loading')); branches.hidden = true; return; }
    var services = SL.serviceCards((SL.data.settings || {}).services);
    var cards = SL.branchCards(SL.data.branches);
    document.getElementById('services').hidden = !services;
    grid.innerHTML = services;
    branches.hidden = !cards;
    document.getElementById('branches-grid').innerHTML = cards;
  }

  render();
  SL.onLang(render);
  Promise.all([SL.loadSettings(), SL.loadBranches()]).then(function () { loaded = true; render(); });
})();
