(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const roomId = params.get('room') || window.localStorage.getItem('dnd-room') || '';
  const el = (id) => document.getElementById(id);
  const list = el('characterList');
  const addButton = el('addCharacterBtn');
  const toast = el('toast');
  let room = null;
  let characters = [];
  let toastTimer = null;
  let navigating = false;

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

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return parts.slice(0, 2).map((part) => part[0].toUpperCase()).join('');
  }

  function showToast(message, isError) {
    toast.textContent = message;
    toast.classList.toggle('is-error', !!isError);
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3000);
  }

  function renderRoomSummary() {
    if (!room) return;
    const mode = room.mode === 'campaign' ? 'Кампания' : 'Ваншот';
    el('roomSummary').innerHTML =
      `<span><b>Комната:</b> ${esc(room.name)}</span>` +
      `<span><b>Тип:</b> ${mode}</span>` +
      `<span><b>Мастер:</b> ${esc(room.master || '—')}</span>` +
      `<span><b>Персонажи:</b> ${room.characters}</span>`;
  }

  function characterCardHtml(character) {
    const portrait = character.portrait
      ? `<img src="${esc(character.portrait)}" alt="">`
      : `<span aria-hidden="true">${esc(initials(character.name))}</span>`;
    return `
      <article class="login-char" data-char-id="${esc(character.id)}">
        <button type="button" class="login-char-delete" data-delete="${esc(character.id)}" title="Удалить персонажа" aria-label="Удалить персонажа ${esc(character.name)}">×</button>
        <div class="login-char-portrait"${character.portrait ? '' : ` role="img" aria-label="Портрет: ${esc(character.name)}"`}>${portrait}</div>
        <div class="login-char-body">
          <div class="login-char-name">${esc(character.name || 'Без имени')}</div>
          <div class="login-char-meta">
            <div class="login-stat"><span class="lbl">класс</span><span>${esc(character.className || 'Без класса')}</span></div>
            <div class="login-stat"><span class="lbl">уровень</span><span>${esc(character.level)}</span></div>
          </div>
          <button type="button" class="tbtn login-char-enter" data-enter="${esc(character.id)}">Войти за персонажа</button>
        </div>
      </article>`;
  }

  function renderCharacters() {
    el('characterTotal').textContent = characters.length + ' ' + plural(characters.length, ['персонаж', 'персонажа', 'персонажей']);
    if (!characters.length) {
      list.innerHTML = '<div class="login-empty">В этой комнате пока нет персонажей. Нажми «Добавить персонажа» — откроется лист в Site.</div>';
      return;
    }
    list.innerHTML = characters.map(characterCardHtml).join('');
  }

  async function enterCharacter(characterId) {
    if (navigating) return;
    const character = characters.find((item) => item.id === characterId);
    if (!character) return;
    navigating = true;
    try {
      await DndApi.post('/api/session/character', { characterId: character.id });
      window.localStorage.setItem('dnd-character', character.id);
      window.location.href = 'Site.html?character=' + encodeURIComponent(character.id);
    } catch (err) {
      navigating = false;
      showToast('Не удалось войти за персонажа: ' + (err.message || 'ошибка'), true);
    }
  }

  async function deleteCharacter(characterId) {
    if (navigating) return;
    const character = characters.find((item) => item.id === characterId);
    if (!character) return;
    if (!window.confirm('Удалить персонажа «' + character.name + '»? Лист и все его данные будут удалены.')) return;
    navigating = true;
    try {
      await DndApi.del('/api/login/rooms/' + encodeURIComponent(roomId) + '/characters/' + encodeURIComponent(character.id));
      if (window.localStorage.getItem('dnd-character') === character.id) {
        window.localStorage.removeItem('dnd-character');
      }
      showToast('Персонаж «' + character.name + '» удалён.');
      await init();
    } catch (err) {
      navigating = false;
      showToast('Не удалось удалить персонажа: ' + (err.message || 'ошибка'), true);
    }
  }

  list.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-delete]');
    if (remove) {
      deleteCharacter(remove.dataset.delete);
      return;
    }
    const button = event.target.closest('[data-enter]');
    if (!button) return;
    enterCharacter(button.dataset.enter);
  });

  addButton.addEventListener('click', async () => {
    if (navigating) return;
    navigating = true;
    addButton.disabled = true;
    try {
      const data = await DndApi.post('/api/login/rooms/' + encodeURIComponent(roomId) + '/characters', {});
      const character = data && data.character;
      if (!character || !character.id) throw new Error('Сервер не вернул персонажа.');
      await DndApi.post('/api/session/character', { characterId: character.id });
      window.localStorage.setItem('dnd-character', character.id);
      window.location.href = 'Site.html?character=' + encodeURIComponent(character.id);
    } catch (err) {
      addButton.disabled = false;
      navigating = false;
      showToast('Не удалось создать персонажа: ' + (err.message || 'ошибка'), true);
    }
  });

  el('backToRooms').addEventListener('click', () => {
    const mode = room && room.mode === 'oneshot' ? 'oneshot' : 'campaign';
    window.location.href = 'Login.html?mode=' + mode;
  });

  async function init() {
    navigating = false;
    if (!roomId) {
      window.location.replace('Login.html');
      return;
    }
    list.innerHTML = '<div class="login-empty">Загрузка персонажей…</div>';
    addButton.disabled = true;
    try {
      const data = await DndApi.get('/api/login/rooms/' + encodeURIComponent(roomId) + '/characters');
      room = data.room;
      characters = Array.isArray(data.characters) ? data.characters : [];
      window.localStorage.setItem('dnd-room', room.id);
      renderRoomSummary();
      renderCharacters();
      addButton.disabled = false;
    } catch (err) {
      el('characterTotal').textContent = '';
      el('roomSummary').textContent = err.message || 'Не удалось загрузить комнату.';
      list.innerHTML = '<div class="login-empty">Комната не найдена или сервер недоступен. Вернись к списку комнат.</div>';
    }
  }

  init();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) init();
  });
})();
