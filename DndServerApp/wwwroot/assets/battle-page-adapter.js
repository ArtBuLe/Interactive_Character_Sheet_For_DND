/* Адаптер нового боевого экрана: сетевые запросы к /api/rooms/{room}/battle.
   Старый DndApi (игра в одиночном браузере) на этой странице не используется. */
(function () {
  'use strict';

  async function request(method, path, body, extra) {
    const opts = Object.assign({ method: method, credentials: 'same-origin', headers: {} }, extra || {});
    if (method === 'GET') opts.cache = 'no-store';
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch (e) {
      const err = new Error('Нет связи с сервером. Проверьте, что сервер запущен.');
      err.status = 0;
      err.network = true;
      throw err;
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const msg = (data && (data.error || data.message || data.title)) || ('Ошибка сервера (' + res.status + ')');
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  window.bpApi = {
    request: request,
    get: function (path) { return request('GET', path); },
    post: function (path, body) { return request('POST', path, body || {}); },
    put: function (path, body) { return request('PUT', path, body || {}); }
  };

  // Заглушка старого API: все боевые сохранения идут только через bpApi выше.
  window.DndApi = {
    get: function () { return Promise.reject(new Error('Старый одиночный API боя отключён.')); },
    put: function () { return Promise.reject(new Error('Старый одиночный API боя отключён.')); },
    post: function () { return Promise.reject(new Error('Старый одиночный API боя отключён.')); },
    del: function () { return Promise.reject(new Error('Старый одиночный API боя отключён.')); }
  };
})();
