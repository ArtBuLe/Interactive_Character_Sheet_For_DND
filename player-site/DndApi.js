(function () {
  const ORIGIN = 'http://localhost:5080';
  const base = location.origin === ORIGIN ? '' : ORIGIN;

  async function request(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(base + path, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      const text = await res.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (e) { data = text; }
      }
      if (!res.ok) {
        const message = data && typeof data === 'object' && data.error ? data.error : ('HTTP ' + res.status);
        const err = new Error(message);
        err.status = res.status;
        throw err;
      }
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('Сервер не отвечает');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  window.DndApi = {
    base,
    get: (path) => request('GET', path),
    put: (path, body) => request('PUT', path, body),
    post: (path, body) => request('POST', path, body),
    del: (path) => request('DELETE', path)
  };
})();
