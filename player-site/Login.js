(function () {
  'use strict';

  const state = {
    mode: 'campaign',
    rooms: [],
    loading: true,
    connecting: false
  };
  const params = new URLSearchParams(window.location.search);
  if (params.get('mode') === 'oneshot') state.mode = 'oneshot';

  const el = (id) => document.getElementById(id);
  const roomList = el('roomList');
  const tabs = Array.from(document.querySelectorAll('.login-sort-btn'));
  const toast = el('toast');
  const createDialog = el('createRoomDialog');
  const createForm = el('createRoomForm');
  const createName = el('newRoomName');
  const createMode = el('newRoomMode');
  const createDescription = el('newRoomDescription');
  const createError = el('createRoomError');
  let toastTimer = null;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function plural(count, forms) {
    const n = Math.abs(count) % 100;
    const n1 = n % 10;
    if (n > 10 && n < 20) return forms[2];
    if (n1 > 1 && n1 < 5) return forms[1];
    if (n1 === 1) return forms[0];
    return forms[2];
  }

  function showToast(message, isError) {
    toast.textContent = message;
    toast.classList.toggle('is-error', !!isError);
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3000);
  }

  function formatDate(ms) {
    const date = new Date(Number(ms));
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('ru-RU');
  }

  function parseLevel(level) {
    return Number.isFinite(Number(level)) ? Number(level) + ' ур.' : '—';
  }

  function roomsForMode(mode) {
    return state.rooms.filter((room) => room.mode === mode);
  }

  function renderTabs() {
    el('campaignCount').textContent = roomsForMode('campaign').length;
    el('oneshotCount').textContent = roomsForMode('oneshot').length;
    tabs.forEach((tab) => {
      const active = tab.dataset.mode === state.mode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
  }

  function statHtml(label, value, valueClass) {
    return `<div class="login-stat"><span class="lbl">${label}</span><span${valueClass ? ` class="${valueClass}"` : ''}>${esc(value)}</span></div>`;
  }

  function roomCardHtml(room) {
    const characters = Number(room.characters) || 0;
    const modeLabel = room.mode === 'campaign' ? 'Кампания' : 'Ваншот';
    const description = room.description || 'Описание пока не заполнено.';
    const level = characters > 0
      ? (room.minLevel === room.maxLevel ? parseLevel(room.minLevel) : `${room.minLevel}–${room.maxLevel}`)
      : '—';
    const status = characters > 0 ? 'Есть персонажи' : 'Ждёт героев';
    return `
      <article class="login-room" data-room-id="${esc(room.id)}">
        <div class="login-room-main">
          <div class="login-room-head">
            <h2 class="login-room-name">${esc(room.name)}</h2>
            <span class="login-mode ${room.mode}">${modeLabel}</span>
          </div>
          <p class="login-room-desc">${esc(description)}</p>
          <div class="login-room-meta">
            ${statHtml('мастер', room.master || '—')}
            ${statHtml('персонажи', String(characters))}
            ${statHtml('уровень', level)}
            ${statHtml('создана', formatDate(room.createdAt))}
          </div>
        </div>
        <div class="login-room-side">
          <span class="login-status">${status}</span>
          <button type="button" class="tbtn login-connect" data-connect="${esc(room.id)}">Подключиться</button>
        </div>
      </article>`;
  }

  function renderRooms() {
    const rooms = roomsForMode(state.mode);
    renderTabs();
    roomTotal.textContent = state.loading ? '' : rooms.length + ' ' + plural(rooms.length, ['комната', 'комнаты', 'комнат']);
    if (!rooms.length) {
      roomList.innerHTML = '<div class="login-empty">' +
        (state.loading ? 'Загрузка комнат…' : 'В этой подборке пока нет комнат. Создайте кампанию — она появится здесь.') +
        '</div>';
      return;
    }
    roomList.innerHTML = rooms.map(roomCardHtml).join('');
  }

  const roomTotal = el('roomTotal');

  async function loadRooms() {
    try {
      const data = await DndApi.get('/api/login/rooms');
      state.rooms = Array.isArray(data.rooms) ? data.rooms : [];
      state.loading = false;
      renderRooms();
    } catch (err) {
      state.rooms = [];
      state.loading = false;
      renderTabs();
      roomTotal.textContent = '';
      roomList.innerHTML = '<div class="login-empty">Не удалось загрузить комнаты. Проверь, что сервер запущен.</div>';
      showToast('Сервер недоступен: ' + (err.message || 'ошибка'), true);
    }
  }

  async function connectRoom(roomId) {
    if (state.connecting) return;
    const room = state.rooms.find((item) => item.id === roomId);
    if (!room) return;
    state.connecting = true;
    try {
      await DndApi.post('/api/session/room', { roomId: roomId });
      window.location.href = 'Characters.html?room=' + encodeURIComponent(roomId);
    } catch (err) {
      state.connecting = false;
      showToast('Не удалось подключиться: ' + (err.message || 'ошибка'), true);
    }
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      if (state.mode === tab.dataset.mode) return;
      state.mode = tab.dataset.mode;
      renderRooms();
    });
  });

  roomList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-connect]');
    if (!button) return;
    connectRoom(button.dataset.connect);
  });

  function openCreateDialog() {
    createForm.reset();
    createMode.value = state.mode === 'oneshot' ? 'oneshot' : 'campaign';
    createError.textContent = '';
    createDialog.showModal();
    setTimeout(() => createName.focus(), 0);
  }

  el('createRoomBtn').addEventListener('click', openCreateDialog);
  el('cancelCreateRoom').addEventListener('click', () => createDialog.close());
  el('closeCreateRoom').addEventListener('click', () => createDialog.close());
  createDialog.addEventListener('click', (event) => {
    if (event.target === createDialog) createDialog.close();
  });

  createForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = createName.value.trim();
    const mode = createMode.value === 'oneshot' ? 'oneshot' : 'campaign';
    const description = createDescription.value.trim();
    if (!name) {
      createError.textContent = 'Введи название кампании.';
      createName.focus();
      return;
    }
    const submitButton = createForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    createError.textContent = '';
    try {
      await DndApi.post('/api/login/rooms', { name: name, mode: mode, description: description });
      createDialog.close();
      state.mode = mode;
      await loadRooms();
      showToast((mode === 'oneshot' ? 'Ваншот создан.' : 'Кампания создана.') + ' Нажми «Подключиться».');
    } catch (err) {
      createError.textContent = err.message || 'Не удалось создать кампанию.';
    } finally {
      submitButton.disabled = false;
    }
  });

  renderTabs();
  loadRooms();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      state.connecting = false;
      loadRooms();
    }
  });
})();
