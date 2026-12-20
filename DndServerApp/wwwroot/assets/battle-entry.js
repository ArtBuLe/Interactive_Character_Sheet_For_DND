/* Перенаправление вкладки «Бой» из основного приложения на новый боевой экран /battle.html.
   Работает для мастера и игрока (навигация data-screen="combat" / pnav). */
(function () {
  'use strict';
  if (window.__battleEntryLoaded) return;
  window.__battleEntryLoaded = true;

  // Клик по кнопке «Бой» перехватываем до обработчика app.js: старый бой не успевает открыться.
  document.addEventListener('click', function (e) {
    const t = e.target && e.target.closest ? e.target.closest('[data-screen="combat"]') : null;
    if (!t) return;
    if (!t.closest('nav, #nav, .lobby-card, .room-card, button, a')) return;
    const act = t.getAttribute('data-act');
    if (act && act !== 'nav' && act !== 'pnav') return;
    if (typeof state === 'undefined' || !state || !state.session) return; // лобби — пусть работает как раньше
    e.preventDefault();
    e.stopImmediatePropagation();
    window.location.href = '/battle.html';
  }, true);

  // Страховка: если старый рендер всё же дошёл до экрана combat — уводим в новый бой.
  try {
    const origRender = render;
    window.render = function () {
      try {
        if (typeof state !== 'undefined' && state && state.session) {
          const target = state.session.role === 'player' ? state.playerScreen : state.screen;
          if (target === 'combat' && location.pathname !== '/battle.html') {
            window.location.replace('/battle.html');
            return;
          }
        }
      } catch (e) { /* пусть основной рендер работает */ }
      return origRender();
    };
  } catch (e) { console.warn('battle-entry render hook failed', e); }
})();
