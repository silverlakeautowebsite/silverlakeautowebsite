// Services page: service cards from site_settings.services, after-sales block, branches.
(function () {
  'use strict';
  var SL = window.SL;
  var loaded = false;

  function render() {
    var grid = document.getElementById('services-grid');
    grid.innerHTML = loaded ? SL.serviceCards((SL.data.settings || {}).services) : SL.stateBox('loading', SL.t('loading'));
    document.getElementById('aftersales-box').innerHTML = SL.afterSales();
    document.getElementById('branches-grid').innerHTML = loaded ? SL.branchCards(SL.data.branches) : '';
  }

  render();
  SL.onLang(render);
  Promise.all([SL.loadSettings(), SL.loadBranches()]).then(function () { loaded = true; render(); });
})();
