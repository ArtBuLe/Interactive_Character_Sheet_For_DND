/* Автовысота встроенных страниц «Квесты», «Фракции», «Лавка».
   Сами страницы открываются в iframe внутри #screen — без перехода и без новой вкладки браузера.
   Этот скрипт только подгоняет высоту iframe под содержимое, чтобы прокрутка была общей, как у остальных вкладок. */
(function () {
  'use strict';
  if (window.__embeddedPagesEntryLoaded) return;
  window.__embeddedPagesEntryLoaded = true;

  function fit(frame) {
    if (!frame) return;
    if (!frame.isConnected) {
      // Вкладку закрыли/переключили — снимаем наблюдатели и таймер, чтобы не копить их.
      if (frame.__embedTimer) { clearInterval(frame.__embedTimer); frame.__embedTimer = null; }
      if (frame.__embedMutationObserver) { frame.__embedMutationObserver.disconnect(); frame.__embedMutationObserver = null; }
      return;
    }
    try {
      const doc = frame.contentDocument;
      if (!doc || !doc.body) return;
      // На случай если страница открыта в iframe без ?embed=1 — включаем встроенный режим сами.
      if (new URLSearchParams(location.search).get('embed') === '1' || frame.dataset.embed) doc.documentElement.classList.add('embedded');
      const body = doc.body;
      // body.scrollHeight — высота содержимого самой страницы (не окна iframe).
      // Не сбрасываем высоту iframe в 0 и не используем ResizeObserver: изменение высоты
      // iframe из наблюдателя за body вызывало «ResizeObserver loop…» и глобальный экран «Сбой».
      const target = Math.max(260, Math.ceil(Math.max(body.scrollHeight, body.offsetHeight, body.getBoundingClientRect().height)));
      // Страховка от старого/недогруженного CSS: iframe всегда во всю ширину своего слота.
      if (frame.style.width !== '100%') frame.style.width = '100%';
      if (frame.style.minWidth !== '100%') frame.style.minWidth = '100%';
      if (frame.__lastEmbedH !== target || Math.abs(frame.getBoundingClientRect().height - target) > 1) {
        frame.__lastEmbedH = target;
        frame.style.height = target + 'px';
      }
    } catch (e) { /* iframe ещё не готов */ }
  }

  function setup(frame) {
    if (!frame || frame.__embedSetup) return;
    frame.__embedSetup = true;
    const onLoad = function () {
      fit(frame);
      try {
        const doc = frame.contentDocument;
        if (!doc || !doc.body) return;
        if (window.MutationObserver) {
          let pending = false;
          const mo = new MutationObserver(function () {
            if (pending) return;
            pending = true;
            requestAnimationFrame(function () { pending = false; fit(frame); });
          });
          mo.observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true });
          frame.__embedMutationObserver = mo;
        }
        if (!frame.__embedTimer) frame.__embedTimer = setInterval(function () { fit(frame); }, 900);
      } catch (e) { /* наблюдатели — необязательная часть */ }
    };
    frame.addEventListener('load', onLoad);
    if (frame.contentDocument && frame.contentDocument.readyState === 'complete' && frame.contentDocument.body) onLoad();
  }

  function scan() {
    document.querySelectorAll('#screen > iframe.embed-frame').forEach(setup);
  }

  window.addEventListener('load', function () {
    const root = document.getElementById('screen');
    if (root && window.MutationObserver) {
      new MutationObserver(function () { scan(); }).observe(root, { childList: true });
    }
    scan();
  });
})();
