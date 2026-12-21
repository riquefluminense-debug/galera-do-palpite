/* Apresentação do ranking público; não altera cálculos, filtros ou dados. */
(function () {
  'use strict';
  var root = document.getElementById('rankingPublico');
  if (!root) return;

  function compactarPalpites() {
    root.querySelectorAll('.ranking-full-table tbody tr > td:not(:first-child):not(:last-child)').forEach(function (cell) {
      if (cell.querySelector('.rank-pick-desktop')) return;
      var original = cell.textContent;
      var desktop = document.createElement('span');
      desktop.className = 'rank-pick-desktop';
      desktop.textContent = original;
      var mobile = document.createElement('span');
      mobile.className = 'rank-pick-mobile';
      mobile.title = original;
      original.split('/').forEach(function (part) {
        var option = document.createElement('span');
        option.className = 'rank-pick-option';
        var value = part.trim();
        option.textContent = value === 'EMPATE' ? 'EMP' : value;
        mobile.appendChild(option);
      });
      cell.replaceChildren(desktop, mobile);
    });
  }

  compactarPalpites();
  // A busca, a troca de rodada e o simulador recriam a tabela.
  new MutationObserver(compactarPalpites).observe(root, { childList: true, subtree: true });
})();
