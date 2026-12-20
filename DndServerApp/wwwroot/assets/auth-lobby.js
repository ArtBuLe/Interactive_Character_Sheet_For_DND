/* Единый вход, лобби комнат и синхронизация с SQLite. Данные предметной области — только из API/БД. */
(function () {
  'use strict';

  const entryRoot = document.createElement('div');
  entryRoot.id = 'entry-root';
  entryRoot.className = 'entry-root';
  entryRoot.hidden = true;
  document.body.insertBefore(entryRoot, document.body.firstChild);

  let CURRENT_USER = null;
  let CURRENT_ROOMS = [];
  let CURRENT_SESSION = null;
  let ENTRY_TAB = 'login';
  let LOBBY_MODE = 'campaign';
  let BUSY = false;

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  async function api(path, opts = {}) {
    const init = Object.assign({ credentials: 'same-origin', headers: {} }, opts);
    if (init.body && typeof init.body !== 'string') {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(init.body);
    }
    if (opts.token) init.headers['Authorization'] = 'Bearer ' + opts.token;
    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      const err = new Error('Сервер недоступен. Проверьте, что DndServerApp запущен на http://localhost:5080');
      err.status = 0;
      throw err;
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (_) { data = text; }
    }
    if (!res.ok) {
      const msg = data && typeof data === 'object' && data.error ? data.error : (typeof data === 'string' && data ? data : ('HTTP ' + res.status));
      const err = new Error(msg);
      err.status = res.status;
      err.code = data && typeof data === 'object' ? data.code : null;
      err.data = data;
      throw err;
    }
    return data;
  }

  const notify = (text, kind) => {
    try { if (typeof toast === 'function') toast(text, kind || ''); } catch (_) { console.log(text); }
  };

  function setHint(text) {
    const el = document.getElementById('saveHint');
    if (el) el.textContent = text;
  }

  function showEntry(html) {
    entryRoot.hidden = false;
    document.body.classList.add('entry-open');
    entryRoot.innerHTML = html;
    window.scrollTo({ top: 0 });
  }

  function hideEntry() {
    entryRoot.hidden = true;
    entryRoot.innerHTML = '';
    document.body.classList.remove('entry-open');
  }

  function brandBar(right, opts = {}) {
    return `<header class="entry-topbar">
      <div class="entry-brand">${icon('d20')}<span>Dungeon Master Short</span><em>D&amp;D 2024</em></div>
      <div class="entry-top-right">${opts.back ? `<button type="button" class="tbtn" data-eact="to-lobby">${icon('door')} Комнаты</button>` : ''}<span class="entry-pill">${icon('coins')} данные из SQLite</span>${right || ''}</div>
    </header>`;
  }

  /* ==================== Экран входа ==================== */
  function showAuth(message) {
    CURRENT_SESSION = null;
    setHint('Вход не выполнен');
    showEntry(`${brandBar('')}
      <main class="entry-shell">
        <section class="entry-hero">
          <div class="entry-kicker">Шаг 1 · подключение к столу</div>
          <h1>Вход в игру</h1>
          <p class="entry-lead">Один сайт для мастера и игроков. Выберите сторону стола — интерфейс, вкладки и права зависят от роли. Все персонажи, квесты, лавки, бои и журналы хранятся в локальной БД.</p>
          <div class="entry-role-grid">
            <button type="button" class="entry-role master" data-eact="demo" data-role="master">
              <span class="entry-role-ic">${icon('d20')}</span>
              <span class="entry-role-body"><b>Я — Мастер</b><span>Комнаты, отряд, бестиарий, фракции, квесты, лавки, события, пустота, поле боя и журнал изменений.</span></span>
              <span class="entry-role-arrow">${icon('chev')}</span>
            </button>
            <button type="button" class="entry-role player" data-eact="demo" data-role="player">
              <span class="entry-role-ic">${icon('user')}</span>
              <span class="entry-role-body"><b>Я — Игрок</b><span>Свой лист, отряд, личные и общие задания, открытые фракции, лавка, бой за своего героя.</span></span>
              <span class="entry-role-arrow">${icon('chev')}</span>
            </button>
          </div>
          <div class="entry-demo-note">Демо-вход сразу открывает кампанию «Проклятие Чёрного Кургана». Обычные аккаунты: <code>master / master123</code>, <code>player / player123</code>.</div>
        </section>
        <section class="entry-login-card">
          <div class="entry-tabs" role="tablist">
            <button type="button" class="entry-tab ${ENTRY_TAB === 'login' ? 'on' : ''}" data-eact="tab" data-tab="login">Войти</button>
            <button type="button" class="entry-tab ${ENTRY_TAB === 'register' ? 'on' : ''}" data-eact="tab" data-tab="register">Регистрация</button>
          </div>
          ${message ? `<div class="entry-error">${esc(message)}</div>` : ''}
          ${ENTRY_TAB === 'login' ? `
          <form class="entry-form" data-eform="login" autocomplete="off">
            <label class="entry-field"><span class="lbl">Логин</span><input name="username" required autocomplete="username" placeholder="master или player" maxlength="40"></label>
            <label class="entry-field"><span class="lbl">Пароль</span><input name="password" type="password" required autocomplete="current-password" placeholder="••••••••" maxlength="80"></label>
            <button type="submit" class="tbtn primary entry-submit" ${BUSY ? 'disabled' : ''}>${icon('door')} Войти в игру</button>
            <div class="entry-hint">Нет аккаунта? <button type="button" class="entry-link" data-eact="tab" data-tab="register">Зарегистрируйтесь как игрок</button> — затем вступите в комнату по коду <code>DND2024</code>.</div>
          </form>` : `
          <form class="entry-form" data-eform="register" autocomplete="off">
            <label class="entry-field"><span class="lbl">Как вас зовут за столом</span><input name="displayName" required autocomplete="nickname" placeholder="Например, Алекс" maxlength="40"></label>
            <label class="entry-field"><span class="lbl">Логин</span><input name="username" required autocomplete="username" placeholder="латиница, цифры, от 3 символов" maxlength="40"></label>
            <label class="entry-field"><span class="lbl">Пароль</span><input name="password" type="password" required autocomplete="new-password" placeholder="не короче 4 символов" minlength="4" maxlength="80"></label>
            <button type="submit" class="tbtn primary entry-submit" ${BUSY ? 'disabled' : ''}>${icon('plus')} Создать аккаунт</button>
            <div class="entry-hint">Регистрация создаёт аккаунт игрока. Для входа мастером используйте демо-аккаунт <code>master / master123</code>.</div>
          </form>`}
        </section>
        <section class="entry-features">
          <div><b>${icon('book')} Лист персонажа</b><span>Характеристики, способности, заклинания, инвентарь, заметки и портрет — как на первом сайте.</span></div>
          <div><b>${icon('swords')} Поле боя</b><span>Сцены, инициатива, движение по клеткам, атаки, урон с сопротивлениями и иммунитетами.</span></div>
          <div><b>${icon('eye')} Права и тайны</b><span>Мастер открывает НПС, фракции и информацию о квестах каждому игроку отдельно.</span></div>
        </section>
      </main>
      <footer class="entry-foot">DndServerApp · SQLite · <span>все изменения сохраняются в базу</span></footer>`);
  }

  /* ==================== Лобби комнат ==================== */
  function roomsForMode(mode) {
    return (CURRENT_ROOMS || []).filter((r) => (r.mode || 'campaign') === mode);
  }

  function roomCard(room) {
    const role = room.role === 'master' ? 'master' : 'player';
    const count = Number(room.charactersCount != null ? room.charactersCount : (room.characters || 0)) || 0;
    const days = Number(room.gameDay || 1);
    const isCurrent = CURRENT_SESSION && CURRENT_SESSION.roomId === room.id;
    return `<article class="lobby-room ${role} ${isCurrent ? 'current' : ''}" data-room-id="${esc(room.id)}">
      <div class="lobby-room-head">
        <div class="lobby-room-title"><span class="lobby-room-glyph">${icon(role === 'master' ? 'd20' : 'book')}</span><div><h3>${esc(room.name)}</h3><span class="lobby-sub">${esc(room.system || 'D&D 2024')} · ${room.mode === 'oneshot' ? 'ваншот' : 'кампания'}</span></div></div>
        <span class="chip ${role === 'master' ? 'on' : ''}">${role === 'master' ? 'вы — мастер' : 'вы — игрок'}</span>
      </div>
      <p class="lobby-room-desc">${esc(room.description || 'Мастер ещё не добавил описание комнаты.')}</p>
      <div class="lobby-meta">
        <span class="chip">${icon('user')} мастер: ${esc(room.masterName || '—')}</span>
        <span class="chip">${icon('users')} героев: ${count}</span>
        <span class="chip">${icon('moon')} игровой день ${days}</span>
        ${role === 'master' && room.inviteCode ? `<span class="chip" title="Код приглашения для игроков">${icon('door')} код: <b>${esc(room.inviteCode)}</b></span>` : ''}
        ${isCurrent ? '<span class="chip solid">текущая комната</span>' : ''}
      </div>
      <div class="lobby-room-foot">
        <button type="button" class="tbtn ${role === 'master' ? 'primary' : ''}" data-eact="enter" data-room="${esc(room.id)}">${icon('door')} ${role === 'master' ? 'Войти как мастер' : 'Войти за героя'}</button>
        ${role === 'player' ? `<button type="button" class="tbtn" data-eact="new-char" data-room="${esc(room.id)}">${icon('plus')} Новый персонаж</button>` : ''}
      </div>
    </article>`;
  }

  function showLobby(message) {
    const user = CURRENT_USER;
    if (!user) { showAuth(); return; }
    setHint('Подключено к БД');
    const mode = LOBBY_MODE;
    const rooms = roomsForMode(mode);
    showEntry(`${brandBar(`<span class="entry-user">${icon(user.role === 'master' ? 'd20' : 'user')} ${esc(user.displayName || user.username)}</span><button type="button" class="tbtn sm" data-eact="logout">${icon('door')} Выйти</button>`)}
      <main class="entry-shell lobby-shell">
        <section class="entry-hero lobby-hero">
          <div class="entry-kicker">Шаг 2 · выбор комнаты</div>
          <h1>Комнаты</h1>
          <p class="entry-lead">Здесь собраны кампании и ваншоты, доступные вашему аккаунту. Мастер видит свои комнаты и может создать новую; игрок вступает по коду приглашения или входит в уже доступную комнату.</p>
          <div class="lobby-actions">
            ${user.role === 'master' ? `<button type="button" class="tbtn primary" data-eact="create-room">${icon('plus')} Создать комнату</button>` : `<span class="pill-note">${icon('shield')} Комнаты создаёт мастер · игрок вступает по коду приглашения</span>`}
            <form class="lobby-join" data-eform="join"><input name="inviteCode" placeholder="Код приглашения, напр. DND2024" maxlength="24" autocomplete="off"><button type="submit" class="tbtn">${icon('send')} Вступить</button></form>
          </div>
          ${message ? `<div class="entry-error">${esc(message)}</div>` : ''}
        </section>
        <div class="lobby-sort-row">
          <div class="entry-tabs" role="tablist">
            <button type="button" class="entry-tab ${mode === 'campaign' ? 'on' : ''}" data-eact="lobby-tab" data-mode="campaign">Кампании <span>${roomsForMode('campaign').length}</span></button>
            <button type="button" class="entry-tab ${mode === 'oneshot' ? 'on' : ''}" data-eact="lobby-tab" data-mode="oneshot">Ваншоты <span>${roomsForMode('oneshot').length}</span></button>
          </div>
          <span class="lobby-count">${rooms.length} ${rooms.length === 1 ? 'комната' : rooms.length >= 2 && rooms.length <= 4 ? 'комнаты' : 'комнат'} · данные загружены из БД</span>
        </div>
        <div class="lobby-list">${rooms.map(roomCard).join('') || `<div class="lobby-empty"><b>${icon('door')} Здесь пока пусто</b><span>${user.role === 'master' ? 'Создайте комнату или вступите по коду приглашения.' : 'Вступите по коду приглашения, который выдал мастер.'} Для демо-кампании подойдёт код <code>DND2024</code>.</span></div>`}</div>
      </main>
      <footer class="entry-foot">DndServerApp · SQLite · <span>комнаты, роли и приглашения хранятся в базе</span></footer>`);
  }

  async function refreshMe() {
    const me = await api('/api/auth/me');
    if (!me || !me.authenticated) {
      CURRENT_USER = null; CURRENT_ROOMS = []; CURRENT_SESSION = null;
      return false;
    }
    CURRENT_USER = me.user;
    CURRENT_ROOMS = me.rooms || [];
    CURRENT_SESSION = me.session || null;
    return true;
  }

  async function enterApp(roomId, session) {
    setHint('Загрузка из БД…');
    await loadWorkspace(roomId, session);
  }

  async function afterAuth(me, autoEnter) {
    CURRENT_USER = me.user || CURRENT_USER;
    CURRENT_ROOMS = me.rooms || CURRENT_ROOMS;
    CURRENT_SESSION = me.session || null;
    if (autoEnter && CURRENT_SESSION && CURRENT_SESSION.roomId) {
      sessionStorage.removeItem('dnd-show-lobby');
      await loadWorkspace(CURRENT_SESSION.roomId, CURRENT_SESSION);
    } else {
      sessionStorage.setItem('dnd-show-lobby', '1');
      await refreshMe();
      showLobby();
    }
  }

  /* ==================== Формы/модалки комнат ==================== */
  function openCreateRoomModal() {
    const body = `<form data-entry-form="create-room" class="entry-form">
      <label class="entry-field"><span class="lbl">Название комнаты</span><input name="name" required maxlength="80" placeholder="Например, Хроники Изумрудного острова" autofocus></label>
      <div class="entry-form-row">
        <label class="entry-field"><span class="lbl">Тип игры</span><select name="mode"><option value="campaign">Кампания</option><option value="oneshot">Ваншот</option></select></label>
        <label class="entry-field"><span class="lbl">Система</span><select name="system"><option>D&D 2024</option><option>D&D 5e</option><option>Pathfinder 2e</option><option>Своя система</option></select></label>
      </div>
      <label class="entry-field"><span class="lbl">Описание для игроков</span><textarea name="description" rows="3" maxlength="300" placeholder="О чём эта игра?"></textarea></label>
      <p class="entry-hint">Вы станете мастером комнаты. Она сразу появится в общем зале комнат — игроки увидят её и смогут войти за своего героя.</p>
      <div class="entry-error" data-modal-error></div>
    </form>`;
    openModal({ title: 'Создать комнату', size: 560, body, footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button><button type="submit" class="tbtn primary" form="entry-create-room">${icon('plus')} Создать и войти</button>` });
    const form = document.querySelector('#modal-root form[data-entry-form="create-room"]');
    if (form) form.id = 'entry-create-room';
    const first = document.querySelector('#modal-root [autofocus]');
    if (first) first.focus();
  }

  function openCreateCharacterModal(roomId, notice) {
    const body = `<form data-entry-form="create-char" data-room="${esc(roomId)}" class="entry-form">
      <input type="hidden" name="roomId" value="${esc(roomId)}">
      <label class="entry-field"><span class="lbl">Имя персонажа</span><input name="name" required maxlength="60" placeholder="Например, Айвен Сумрачный" autofocus></label>
      <div class="entry-form-row">
        <label class="entry-field"><span class="lbl">Класс</span><input name="className" maxlength="40" placeholder="Воин, волшебница…"></label>
        <label class="entry-field"><span class="lbl">Вид</span><input name="race" maxlength="40" placeholder="Человек, эльфийка…"></label>
      </div>
      ${notice ? `<p class="entry-hint">${esc(notice)}</p>` : ''}
      <p class="entry-hint">Персонаж создаётся в комнате и сразу открывается его лист. Характеристики можно будет настроить в листе, пока мастер не запретил редактирование.</p>
      <div class="entry-error" data-modal-error></div>
    </form>`;
    openModal({ title: 'Создать персонажа', size: 560, body, footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button><button type="submit" class="tbtn primary" form="entry-create-char">${icon('plus')} Создать и войти</button>` });
    const form = document.querySelector('#modal-root form[data-entry-form="create-char"]');
    if (form) form.id = 'entry-create-char';
    const first = document.querySelector('#modal-root [autofocus]');
    if (first) first.focus();
  }

  function modalError(text) {
    const e = document.querySelector('#modal-root [data-modal-error]');
    if (e) e.textContent = text || '';
    else notify(text || '', 'danger');
  }

  async function doEnterRoom(roomId, characterId) {
    try {
      const body = {};
      if (characterId) body.characterId = characterId;
      const res = await api(`/api/rooms/${encodeURIComponent(roomId)}/enter`, { method: 'POST', body });
      sessionStorage.removeItem('dnd-show-lobby');
      await loadWorkspace(roomId, res.session || { roomId, role: res.role, characterId: res.characterId });
      return true;
    } catch (e) {
      if (e.code === 'no_character' || e.status === 400 || e.status === 404) {
        try { closeModal(); } catch (_) {}
        location.href = '/site-create.html?room=' + encodeURIComponent(roomId);
        return false;
      }
      throw e;
    }
  }

  /* ==================== Новый поток: вход → комнаты → роль → лист ==================== */
  const DND_CLASSES = ['Варвар', 'Бард', 'Воин', 'Волшебник', 'Друид', 'Жрец', 'Паладин', 'Плут', 'Рейнджер', 'Чародей', 'Колдун', 'Монах'];
  const DND_SPECIES = ['Человек', 'Эльф', 'Дварф', 'Гном', 'Полурослик', 'Драконорождённый', 'Тифлинг', 'Аасимар', 'Голиаф', 'Орк'];
  const DND_BACKGROUNDS = ['Артист', 'Военный', 'Мудрец', 'Преступник', 'Ремесленник', 'Отшельник', 'Путешественник', 'Послушник', 'Благородный', 'Торговец', 'Стражник', 'Фермер'];
  const DND_ALIGNS = ['Законно-добрый', 'Нейтрально-добрый', 'Хаотично-добрый', 'Законно-нейтральный', 'Нейтральный', 'Хаотично-нейтральный', 'Законно-злой', 'Нейтрально-злой', 'Хаотично-злой'];
  const opts = (arr) => arr.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');

  showAuth = function (message) {
    CURRENT_SESSION = null;
    setHint('Вход не выполнен');
    showEntry(`${brandBar('')}
      <main class="entry-shell auth2-shell">
        <section class="auth2-hero">
          <div class="entry-kicker">Dungeon Master Short · D&amp;D 2024</div>
          <h1>Вход в игру</h1>
          <p class="entry-lead">Один сайт для мастера и игроков. Войдите или зарегистрируйтесь — дальше откроется <b>зал комнат</b>. В комнате вы сами выберете, кто вы за этим столом: <b>мастер</b> или <b>игрок</b>.</p>
          <div class="auth2-steps">
            <div><span>01</span><b>Аккаунт</b><em>вход или регистрация</em></div>
            <div><span>02</span><b>Комнаты</b><em>кампании и ваншоты</em></div>
            <div><span>03</span><b>Роль</b><em>мастер или игрок</em></div>
          </div>
        </section>
        <section class="entry-login-card auth2-card">
          <div class="entry-tabs" role="tablist">
            <button type="button" class="entry-tab ${ENTRY_TAB === 'login' ? 'on' : ''}" data-eact="tab" data-tab="login">Войти</button>
            <button type="button" class="entry-tab ${ENTRY_TAB === 'register' ? 'on' : ''}" data-eact="tab" data-tab="register">Регистрация</button>
          </div>
          ${message ? `<div class="entry-error">${esc(message)}</div>` : ''}
          ${ENTRY_TAB === 'login' ? `
          <form class="entry-form" data-eform="login" autocomplete="off">
            <label class="entry-field"><span class="lbl">Логин</span><input name="username" required autocomplete="username" placeholder="ваш логин" maxlength="40"></label>
            <label class="entry-field"><span class="lbl">Пароль</span><input name="password" type="password" required autocomplete="current-password" placeholder="••••••••" maxlength="80"></label>
            <button type="submit" class="tbtn primary entry-submit" ${BUSY ? 'disabled' : ''}>${icon('door')} Войти</button>
            <div class="entry-hint">Нет аккаунта? <button type="button" class="entry-link" data-eact="tab" data-tab="register">Зарегистрируйтесь</button> — после входа вы попадёте в зал комнат.</div>
          </form>` : `
          <form class="entry-form" data-eform="register" autocomplete="off">
            <label class="entry-field"><span class="lbl">Как вас зовут за столом</span><input name="displayName" required autocomplete="nickname" placeholder="Например, Алекс" maxlength="40"></label>
            <label class="entry-field"><span class="lbl">Логин</span><input name="username" required autocomplete="username" placeholder="латиница, цифры, от 3 символов" maxlength="40"></label>
            <label class="entry-field"><span class="lbl">Пароль</span><input name="password" type="password" required autocomplete="new-password" placeholder="не короче 4 символов" minlength="4" maxlength="80"></label>
            <button type="submit" class="tbtn primary entry-submit" ${BUSY ? 'disabled' : ''}>${icon('plus')} Создать аккаунт</button>
            <div class="entry-hint">После регистрации откроется зал комнат. Создайте свою комнату как мастер или выберите комнату и войдите в неё как игрок.</div>
          </form>`}
          <div class="entry-demo-note auth2-demo">Демо-доступ для проверки: <button type="button" class="entry-link" data-eact="demo" data-role="master">демо-мастер</button> · <button type="button" class="entry-link" data-eact="demo" data-role="player">демо-игрок</button>. Аккаунты: <code>master / master123</code>, <code>player / player123</code>.</div>
        </section>
        <section class="entry-features">
          <div><b>${icon('d20')} Мастер создаёт комнату</b><span>Кампания или ваншот появляется в общем зале — игрокам не нужен код, чтобы её увидеть.</span></div>
          <div><b>${icon('user')} Игрок выбирает героя</b><span>Если героя ещё нет, откроется лист персонажа для создания. Дальше — игра за своего героя.</span></div>
          <div><b>${icon('book')} Один лист на всех</b><span>Мастер видит и редактирует листы героев; игрок видит только свой лист и открытые ему сведения.</span></div>
        </section>
      </main>
      <footer class="entry-foot">DndServerApp · SQLite · <span>аккаунты, комнаты, роли и персонажи хранятся в базе</span></footer>`);
  };

  roomCard = function (room) {
    const role = room.joined && (room.role === 'master' || room.role === 'player') ? room.role : 'guest';
    const count = Number(room.charactersCount != null ? room.charactersCount : 0) || 0;
    const days = Number(room.gameDay || 1);
    const isOwner = !!room.isOwner || role === 'master';
    const isCurrent = CURRENT_SESSION && CURRENT_SESSION.roomId === room.id;
    const label = role === 'master' ? 'вы — мастер' : role === 'player' ? 'вы — игрок' : 'вы не в комнате';
    const hint = role === 'guest'
      ? (isOwner ? 'вы создатель · войдите мастером или игроком' : 'выбор роли: игрок')
      : 'сменить роль или героя';
    return `<article class="sr-card ${role} ${isCurrent ? 'current' : ''}" data-room-id="${esc(room.id)}">
      <div class="sr-card-top">
        <span class="sr-status"><i></i>${room.mode === 'oneshot' ? 'Ваншот' : 'Кампания'}${isCurrent ? ' · вы здесь' : ''}</span>
        <span class="sr-role ${role}">${label}</span>
      </div>
      <h3 class="sr-name">${esc(room.name)}</h3>
      <p class="sr-desc">${esc(room.description || 'Мастер ещё не добавил описание комнаты.')}</p>
      <div class="sr-meta">
        <span>${icon('user')} мастер: ${esc(room.masterName || '—')}</span>
        <span>${icon('users')} героев: ${count}</span>
        <span>${icon('moon')} день ${days}</span>
        <span>${esc(room.system || 'D&D 2024')}</span>
      </div>
      ${isOwner && room.inviteCode ? `<div class="sr-code">Код приглашения: <b>${esc(room.inviteCode)}</b></div>` : ''}
      <div class="sr-foot">
        <button type="button" class="tbtn primary sr-enter" data-eact="enter" data-room="${esc(room.id)}">${icon('door')} Войти в комнату</button>
        <span class="sr-hint">${hint}</span>
      </div>
    </article>`;
  };

  showLobby = function (message) {
    const user = CURRENT_USER;
    if (!user) { showAuth(); return; }
    setHint('Подключено к БД');
    const mode = LOBBY_MODE;
    const rooms = roomsForMode(mode);
    showEntry(`${brandBar(`<span class="entry-user">${icon('user')} ${esc(user.displayName || user.username)}</span><button type="button" class="tbtn sm" data-eact="logout">${icon('door')} Выйти</button>`)}
      <main class="entry-shell lobby-shell site-lobby">
        <div class="site-title-strip"><span></span><h1>Комнаты</h1><span></span></div>
        <section class="sr-hero">
          <div class="sr-hero-text">
            <div class="entry-kicker">Шаг 2 · зал комнат</div>
            <p class="entry-lead">Здесь собраны все кампании и ваншоты. Создайте свою комнату — вы станете её мастером. Чтобы играть героем, выберите комнату и роль игрока: если героя ещё нет, его можно создать прямо в листе персонажа.</p>
          </div>
          <div class="sr-hero-actions">
            <button type="button" class="tbtn primary" data-eact="create-room">${icon('plus')} Создать комнату</button>
            <details class="sr-join"><summary>${icon('send')} Вступить по коду</summary><form class="lobby-join" data-eform="join"><input name="inviteCode" placeholder="Код приглашения, напр. DND2024" maxlength="24" autocomplete="off"><button type="submit" class="tbtn">Вступить</button></form></details>
          </div>
        </section>
        ${message ? `<div class="entry-error">${esc(message)}</div>` : ''}
        <div class="sr-toolbar">
          <div class="entry-tabs" role="tablist">
            <button type="button" class="entry-tab ${mode === 'campaign' ? 'on' : ''}" data-eact="lobby-tab" data-mode="campaign">Кампании <span>${roomsForMode('campaign').length}</span></button>
            <button type="button" class="entry-tab ${mode === 'oneshot' ? 'on' : ''}" data-eact="lobby-tab" data-mode="oneshot">Ваншоты <span>${roomsForMode('oneshot').length}</span></button>
          </div>
          <span class="lobby-count">${rooms.length} ${rooms.length === 1 ? 'комната' : rooms.length >= 2 && rooms.length <= 4 ? 'комнаты' : 'комнат'} · данные загружены из БД</span>
        </div>
        <div class="sr-grid">${rooms.map(roomCard).join('') || `<div class="lobby-empty sr-empty"><b>${icon('door')} Здесь пока нет ${mode === 'oneshot' ? 'ваншотов' : 'кампаний'}</b><span>Создайте первую комнату — она сразу появится в зале для всех игроков.</span><button type="button" class="tbtn primary" data-eact="create-room">${icon('plus')} Создать комнату</button></div>`}</div>
        <div class="sr-note">${icon('shield')} Вы выбираете роль внутри комнаты. Игрок видит только своего героя и открытые ему сведения; мастер видит и редактирует всё.</div>
      </main>
      <footer class="entry-foot">DndServerApp · SQLite · <span>комнаты, роли и персонажи хранятся в базе</span></footer>`);
  };

  function openRoleDialog(roomId) {
    const room = (CURRENT_ROOMS || []).find((r) => r.id === roomId);
    if (!room) { notify('Комната не найдена — обновите зал комнат.', 'danger'); return; }
    const canMaster = !!room.isOwner;
    const owned = (room.characters || []).filter((c) => c.ownerId === CURRENT_USER.id);
    const body = `<p class="role-pick-note">Кто вы за этим столом в комнате «${esc(room.name)}»? Мастер видит и редактирует всё. Игрок — только своего героя, но играет в бою, видит квесты, лавку и открытые фракции.</p>
      <div class="role-pick-grid">
        <button type="button" class="role-pick master" data-rolepick="master" data-room="${esc(room.id)}" ${canMaster ? '' : 'disabled'}>
          <span class="role-pick-ic">${icon('d20')}</span>
          <span class="role-pick-body"><b>Мастер</b><span>Сцены боя, бестиарий, квесты, фракции, лавка, пустота — полное управление комнатой.</span>
          <em>${canMaster ? 'Вы создатель комнаты — доступно полное управление.' : `Только создатель комнаты — ${esc(room.masterName || '—')}. Выберите игрока или создайте свою комнату.`}</em></span>
        </button>
        <button type="button" class="role-pick player" data-rolepick="player" data-room="${esc(room.id)}">
          <span class="role-pick-ic">${icon('user')}</span>
          <span class="role-pick-body"><b>Игрок</b><span>Свой лист персонажа, отряд, квесты, бой за своего героя, покупки и открытые сведения.</span>
          <em>${owned.length ? `Ваши герои в комнате: ${owned.map((c) => esc(c.name)).join(', ')}.` : 'У вас пока нет героя в этой комнате — создадим его в листе персонажа.'}</em></span>
        </button>
      </div>
      <p class="role-pick-foot">Роль можно сменить в любой момент кнопкой «Сменить роль» в верхней панели приложения.</p>`;
    openModal({ title: `Вход — ${room.name}`, size: 700, body, footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button>` });
  }

  function openHeroPicker(roomId, owned) {
    const room = (CURRENT_ROOMS || []).find((r) => r.id === roomId);
    const body = `<p class="role-pick-note">Выберите героя, за которого войдёте в комнату «${esc(room ? room.name : '')}». У каждого игрока свой лист; вы играете только выбранным героем.</p>
      <div class="hero-pick-grid">
        ${owned.map((c) => `<button type="button" class="hero-pick" data-rolepick="player" data-hero="${esc(c.id)}" data-room="${esc(roomId)}">
          <span class="hero-pick-ic">${icon('user')}</span>
          <span class="hero-pick-body"><b>${esc(c.name)}</b><small>${esc(c.race || '')} · ${esc(c.cls || '')} · ${esc(c.level || 1)} ур.</small></span>
        </button>`).join('')}
        <button type="button" class="hero-pick new" data-rolepick="newhero" data-room="${esc(roomId)}">
          <span class="hero-pick-ic">${icon('plus')}</span><span class="hero-pick-body"><b>Создать нового героя</b><small>откроется лист персонажа для создания</small></span>
        </button>
      </div>`;
    openModal({ title: 'Кто ваш герой?', size: 620, body, footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button>` });
  }

  function abilityPreview(label, short) {
    return `<div class="cc-ability"><span class="cc-abbr">${short}</span><b>${label}</b><i>10</i><em>+0</em><small>значение</small></div>`;
  }

  function showCharacterSheet(roomId, room, notice) {
    const name = room ? room.name : 'комната';
    showEntry(`${brandBar(`<span class="entry-user">${icon('user')} ${esc(CURRENT_USER ? (CURRENT_USER.displayName || CURRENT_USER.username) : '')}</span>`, { back: true })}
      <main class="entry-shell cc-shell">
        <div class="site-title-strip"><span></span><h1>Лист персонажа</h1><span></span></div>
        <p class="cc-lead">${notice ? esc(notice) : `Комната «${esc(name)}». У вас ещё нет героя — создайте его. После этого откроется полный лист персонажа, и вы войдёте в комнату как игрок.`}</p>
        <form data-eform="create-char-sheet" data-room="${esc(roomId)}" autocomplete="off" novalidate>
          <section class="cc-sheet">
            <div class="cc-top">
              <div class="cc-ident">
                <label class="cc-field"><span>ИМЯ ПЕРСОНАЖА</span><input name="name" required maxlength="60" placeholder="Например, Айвен Сумрачный" autofocus></label>
                <div class="cc-two">
                  <label class="cc-field"><span>КЛАСС</span><select name="className">${opts(DND_CLASSES)}</select></label>
                  <label class="cc-field"><span>ВИД</span><select name="race">${opts(DND_SPECIES)}</select></label>
                </div>
                <div class="cc-two">
                  <label class="cc-field"><span>ПРЕДЫСТОРИЯ</span><select name="background">${opts(DND_BACKGROUNDS)}</select></label>
                  <label class="cc-field"><span>МИРОВОЗЗРЕНИЕ</span><select name="alignment">${opts(DND_ALIGNS)}</select></label>
                </div>
              </div>
              <div class="cc-level"><span>УРОВЕНЬ</span><b>1</b><small>новый герой</small></div>
              <div class="cc-vitals">
                <div><span>КЛАСС ЗАЩИТЫ</span><b>10</b></div>
                <div><span>ХИТЫ</span><b>10</b></div>
                <div><span>СКОРОСТЬ</span><b>30 фт</b></div>
              </div>
            </div>
            <div class="cc-logo">Dungeon Master Short</div>
            <div class="cc-body">
              <div class="cc-abilities">
                ${abilityPreview('СИЛА', 'СИЛ')}${abilityPreview('ЛОВКОСТЬ', 'ЛОВ')}${abilityPreview('ТЕЛОСЛОЖЕНИЕ', 'ТЕЛ')}${abilityPreview('ИНТЕЛЛЕКТ', 'ИНТ')}${abilityPreview('МУДРОСТЬ', 'МДР')}${abilityPreview('ХАРИЗМА', 'ХАР')}
              </div>
              <div class="cc-right">
                <div class="cc-block"><h3>СНАРЯЖЕНИЕ И КОШЕЛЁК</h3><p>С собой — всё необходимое для приключений: оружие, броня и припасы. В кошельке <b>10 зм</b>.</p></div>
                <div class="cc-block"><h3>КАК ПРОДОЛЖИТЬ</h3><p>Имя, класс, вид, предыстория и мировоззрение сохранятся в БД комнаты. Остальные поля листа — характеристики, владения, заклинания, инвентарь, портрет и заметки — вы заполните уже в полном листе. Мастер может разрешить или запретить редактирование листа.</p></div>
                <div class="cc-block cc-block-note"><h3>ЧТО ДАЛЬШЕ</h3><p>«Открыть лист и войти» — герой появится в комнате, отряд и зал комнат увидят нового персонажа. Затем вы сможете играть: лист, отряд, квесты, бой, фракции, лавка, журнал.</p></div>
              </div>
            </div>
            <div class="entry-error cc-error" data-cc-error></div>
            <div class="cc-actions">
              <button type="button" class="tbtn" data-eact="to-lobby">${icon('door')} Назад к комнатам</button>
              <button type="submit" class="tbtn primary">${icon('plus')} Открыть лист и войти</button>
            </div>
          </section>
        </form>
      </main>
      <footer class="entry-foot">Dungeon Master Short · D&amp;D 2024 · <span>лист персонажа в стиле сайта игрока</span></footer>`);
  }

  async function chooseRole(roomId, role, heroId) {
    try {
      const room = (CURRENT_ROOMS || []).find((r) => r.id === roomId);
      if (role === 'player' && !heroId) {
        const owned = ((room && room.characters) || []).filter((c) => c.ownerId === CURRENT_USER.id);
        // Если у игрока уже есть герои — показываем выбор героя и пункт «Создать нового героя»,
        // даже если герой один. Так игрок всегда может создать себе ещё одного персонажа.
        if (owned.length) { closeModal(); openHeroPicker(roomId, owned); return; }
      }
      const payload = role === 'player' ? Object.assign({ role }, heroId ? { characterId: heroId } : {}) : { role };
      const res = await api(`/api/rooms/${encodeURIComponent(roomId)}/role`, { method: 'POST', body: payload });
      if (res.needsCharacter) {
        closeModal();
        await refreshMe();
        location.href = '/site-create.html?room=' + encodeURIComponent(roomId);
        return;
      }
      sessionStorage.removeItem('dnd-show-lobby');
      await loadWorkspace(roomId, res.session || { roomId, role: res.role || role, characterId: res.characterId || heroId || null });
    } catch (e) {
      notify(e.message || 'Не удалось выбрать роль.', 'danger');
    }
  }

  function overrideDemoBehavior() { /* обработчик demo ниже направляет в зал комнат */ }

  // Пик роли/героя в модальном окне (модалка живёт вне #entry-root).
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rolepick]');
    if (!btn || btn.disabled) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const roomId = btn.dataset.room;
    const pick = btn.dataset.rolepick;
    if (pick === 'master') { runAction(() => chooseRole(roomId, 'master')); return; }
    if (pick === 'newhero') {
      runAction(async () => {
        try { closeModal(); } catch (_) {}
        const res = await api(`/api/rooms/${encodeURIComponent(roomId)}/role`, { method: 'POST', body: { role: 'player' } });
        await refreshMe();
        // Игрок нажал именно «Создать нового героя» — всегда ведём на полный лист создания,
        // даже если у него уже есть другие персонажи в этой комнате.
        location.href = '/site-create.html?room=' + encodeURIComponent(roomId);
      });
      return;
    }
    if (pick === 'player') { runAction(() => chooseRole(roomId, 'player', btn.dataset.hero || null)); }
  }, true);

  // Отправка листа-создания персонажа.
  entryRoot.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-eform="create-char-sheet"]');
    if (!form) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (actionLock || BUSY) return;
    const fd = new FormData(form);
    const roomId = form.dataset.room;
    const name = String(fd.get('name') || '').trim();
    const errEl = form.querySelector('[data-cc-error]');
    const showErr = (t) => { if (errEl) errEl.textContent = t || ''; else notify(t || '', 'danger'); };
    if (errEl) errEl.textContent = '';
    if (!name) { showErr('Введите имя персонажа.'); const el = form.querySelector('input[name="name"]'); if (el) el.focus(); return; }
    runAction(async () => {
      try {
        const className = String(fd.get('className') || '').trim();
        const race = String(fd.get('race') || '').trim();
        const created = await api(`/api/rooms/${encodeURIComponent(roomId)}/characters`, { method: 'POST', body: { name, className, race } });
        const ch = created.character || created;
        const res = await api(`/api/rooms/${encodeURIComponent(roomId)}/role`, { method: 'POST', body: { role: 'player', characterId: ch.id } });
        sessionStorage.removeItem('dnd-show-lobby');
        await loadWorkspace(roomId, res.session || { roomId, role: 'player', characterId: ch.id });
        const bg = String(fd.get('background') || '').trim();
        const al = String(fd.get('alignment') || '').trim();
        const c = (state.chars || []).find((x) => x.id === ch.id);
        if (c && (bg || al)) {
          if (bg) c.background = bg;
          if (al) c.align = al;
          try { DndSync.markDirty(); render(); await DndSync.push(); } catch (_) {}
        }
        notify(`Герой «${name}» создан и вошёл в комнату.`, '');
      } catch (err) {
        showErr(err.message || 'Не удалось создать персонажа.');
      }
    });
  }, true);

  /* ==================== Синхронизация состояния ==================== */
  const DndSync = window.DndSync = {
    ready: false,
    roomId: null,
    version: 0,
    pushing: false,
    dirty: false,
    seq: 0,
    pollTimer: null,
    session: null,
    markDirty() {
      this.dirty = true;
      this.seq = (this.seq || 0) + 1;
      setHint('Есть несохранённые изменения…');
    },
    async push() {
      if (!this.ready || !this.roomId || !this.session) return;
      if (this.pushing) return;
      this.pushing = true;
      clearTimeout(saveT);
      const seqAtStart = this.seq || 0;
      const snapshot = JSON.parse(JSON.stringify(state));
      // Сессию и комнату сервер знает сам; не позволяем клиентскому state менять их.
      snapshot.session = null;
      setHint('Сохранение в БД…');
      let retrySoon = false;
      try {
        const res = await api(`/api/rooms/${encodeURIComponent(this.roomId)}/state`, { method: 'PUT', body: { state: snapshot, version: this.version } });
        if (res && res.state) {
          // Применяем только серверные автоматики, чтобы не сбить фокус ввода и открытые модалки.
          if (res.state.void) state.void = res.state.void;
          if (Array.isArray(res.state.diceLog)) state.diceLog = res.state.diceLog;
          if (res.state.progress && this.session.role === 'player') state.progress = res.state.progress;
          if (res.role) this.session.role = res.role;
        }
        if (res && res.version != null) this.version = res.version;
        if ((this.seq || 0) === seqAtStart) {
          this.dirty = false;
          setHint('Сохранено в БД ✓');
        } else {
          // Пока шёл запрос, пользователь успел что-то изменить — отправим актуальный снимок ещё раз.
          this.dirty = true;
          setHint('Сохранение изменений…');
          retrySoon = true;
        }
      } catch (e) {
        if (e.status === 409 && e.data && e.data.state) {
          const serverVersion = e.data.version != null ? e.data.version : this.version;
          this.version = serverVersion;
          if ((this.seq || 0) > seqAtStart) {
            // Есть локальные правки, сделанные во время запроса: принимаем версию сервера и повторяем со свежим состоянием.
            this.dirty = true;
            setHint('Повторная синхронизация…');
            retrySoon = true;
          } else {
            this.dirty = false;
            applyRemote(e.data.state, { keepScreen: true });
            setHint('Синхронизировано с БД ✓');
            notify('Состояние обновилось на сервере — данные перечитаны.', '');
          }
        } else {
          setHint('Ошибка сохранения — повторим');
          notify('Не удалось сохранить в БД: ' + e.message, 'danger');
          this.dirty = true;
          setTimeout(() => { if (this.dirty && !this.pushing) this.push().catch(() => {}); }, 3500);
        }
      } finally {
        this.pushing = false;
        if (retrySoon) setTimeout(() => { if (this.dirty && !this.pushing) this.push().catch(() => {}); }, 350);
      }
    },
    async pull(force) {
      if (!this.ready || !this.roomId || !this.session || this.pushing) return;
      const ae = document.activeElement;
      const busy = ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName);
      if (this.dirty) { await this.push(); return; }
      if (busy && !force) return;
      try {
        const res = await api(`/api/rooms/${encodeURIComponent(this.roomId)}/state`);
        if (res.version > this.version || force) {
          this.version = res.version;
          applyRemote(res.state, { keepScreen: true });
          setHint('Сохранено в БД ✓');
        }
      } catch (e) {
        if (e.status === 401 || e.status === 403) {
          clearInterval(this.pollTimer); this.pollTimer = null; this.ready = false;
          notify('Сессия истекла — войдите снова.', 'danger');
          showAuth('Сессия истекла. Войдите снова.');
        }
      }
    },
    startPolling() {
      clearInterval(this.pollTimer);
      this.pollTimer = setInterval(() => { if (this.ready) this.pull().catch(() => {}); }, 3000);
    },
    stop() {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      this.ready = false;
      this.dirty = false;
      this.pushing = false;
      this.version = 0;
      this.seq = 0;
      this.roomId = null;
    }
  };

  function applyRemote(data, opts = {}) {
    const repaired = repairState(data);
    if (!repaired) { notify('Сервер вернул некорректное состояние комнаты.', 'danger'); return; }
    const prevScreen = (opts.keepScreen && state && state.screen) || 'chars';
    const prevPlayerScreen = (opts.keepScreen && state && state.playerScreen) || 'sheet';
    state = repaired;
    if (!state.session && DndSync.session) state.session = Object.assign({}, DndSync.session);
    if (state.session) {
      state.session.roomId = DndSync.roomId || state.session.roomId;
      state.session.role = state.session.role || (DndSync.session && DndSync.session.role);
      if (!state.session.username && CURRENT_USER) state.session.username = CURRENT_USER.displayName || CURRENT_USER.username;
    }
    if (DndSync.session && DndSync.session.role === 'player') {
      state.playerScreen = ['sheet', 'quests', 'combat', 'factions', 'shop', 'party', 'changelog'].includes(prevPlayerScreen) ? prevPlayerScreen : 'sheet';
      state.session.role = 'player';
      if (DndSync.session.characterId && state.chars.some((c) => c.id === DndSync.session.characterId)) state.session.charId = DndSync.session.characterId;
    } else if (DndSync.session && DndSync.session.role === 'master') {
      state.screen = ['chars', 'best', 'shop', 'events', 'quests', 'factions', 'void', 'player', 'combat', 'changelog', 'loot'].includes(prevScreen) ? prevScreen : 'chars';
      state.session.role = 'master';
    }
    state.activeRoom = DndSync.roomId || state.activeRoom;
    // Восстанавливаем выбранные элементы интерфейса
    if (!state.combat || !state.combat.tokens.some((t) => t.id === UI.selected)) UI.selected = state.combat?.order?.[state.combat?.turnIndex] || state.combat?.tokens?.[0]?.id || null;
    if (!charById(UI.progressChar)) UI.progressChar = state.chars[0]?.id || null;
    if (!facById(UI.facId)) UI.facId = state.factions[0]?.id || null;
    if (!questById(UI.questId)) UI.questId = state.quests[0]?.id || null;
    if (!charById(UI.voidEnt) && !bestById(UI.voidEnt)) UI.voidEnt = state.chars[0]?.id || state.bestiary[0]?.id || null;
    if (!shopById(UI.shopTpl)) UI.shopTpl = state.shops[0]?.id || null;
    if (!charById(UI.pFaction ? UI.pFaction : null)) { /* pFaction — id фракции, проверяем ниже */ }
    if (!state.factions.some((f) => f.id === UI.pFaction)) UI.pFaction = state.factions[0]?.id || null;
    normalizeMap();
    try { render(); } catch (e) { console.error(e); notify('Ошибка отрисовки: ' + e.message, 'danger'); }
  }

  async function loadWorkspace(roomId, session) {
    DndSync.stop();
    const res = await api(`/api/rooms/${encodeURIComponent(roomId)}/state`);
    const sess = Object.assign({}, session || {}, res.session || {}, {
      roomId: roomId,
      role: res.role || (session && session.role) || 'player',
      characterId: res.charId != null ? res.charId : (session && session.characterId) || null
    });
    DndSync.roomId = roomId;
    DndSync.version = res.version || 0;
    DndSync.session = sess;
    DndSync.ready = true;
    CURRENT_SESSION = sess;
    state = repairState(res.state);
    if (!state) throw new Error('Некорректное состояние комнаты');
    state.session = { role: sess.role, charId: sess.characterId, roomId, userId: sess.userId, username: sess.username || (CURRENT_USER && (CURRENT_USER.displayName || CURRENT_USER.username)) || '' };
    state.activeRoom = roomId;
    if (!state.rooms.length && CURRENT_ROOMS.length) {
      const room = CURRENT_ROOMS.find((r) => r.id === roomId);
      if (room) state.rooms = [room];
    }
    if (sess.role === 'master') {
      state.screen = ['chars', 'best', 'shop', 'events', 'quests', 'factions', 'void', 'player', 'combat', 'changelog', 'loot'].includes(state.screen) ? state.screen : 'chars';
    } else {
      state.playerScreen = ['sheet', 'quests', 'combat', 'factions', 'shop', 'party', 'changelog'].includes(state.playerScreen) ? state.playerScreen : 'sheet';
      state.screen = 'chars';
    }
    UI.selected = null; UI.target = null; UI.mapEdit = false; UI.questId = null; UI.facId = null; UI.voidEnt = null; UI.shopTpl = null; UI.progressChar = null; UI.pFaction = null; UI.pNpc = null;
    hideEntry();
    try { closeModal(); } catch (_) {}
    applyRemote(res.state, { keepScreen: false });
    state.session = { role: sess.role, charId: sess.characterId, roomId, userId: sess.userId, username: sess.username || (CURRENT_USER && (CURRENT_USER.displayName || CURRENT_USER.username)) || '' };
    DndSync.startPolling();
    setHint('Сохранено в БД ✓');
    window.scrollTo({ top: 0 });
  }

  async function showLobbyFlow(message) {
    DndSync.stop();
    sessionStorage.setItem('dnd-show-lobby', '1');
    let me = null;
    try { me = await api('/api/auth/me'); } catch (e) { showAuth(e.message); return; }
    if (!me || !me.authenticated) { CURRENT_USER = null; showAuth(); return; }
    CURRENT_USER = me.user; CURRENT_ROOMS = me.rooms || []; CURRENT_SESSION = me.session || null;
    showLobby(message);
  }

  async function doLogout() {
    try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch (_) {}
    DndSync.stop();
    CURRENT_USER = null; CURRENT_ROOMS = []; CURRENT_SESSION = null;
    state = emptyState();
    sessionStorage.removeItem('dnd-show-lobby');
    try { closeModal(); } catch (_) {}
    showAuth();
  }

  /* ==================== Делегирование событий ==================== */
  let actionLock = false;
  async function runAction(fn) {
    if (actionLock || BUSY) return;
    actionLock = true; BUSY = true;
    try { await fn(); } catch (e) { notify(e.message || 'Ошибка', 'danger'); }
    finally { actionLock = false; BUSY = false; }
  }

  entryRoot.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-eact]');
    if (!btn) return;
    const action = btn.dataset.eact;
    if (action === 'tab') { ENTRY_TAB = btn.dataset.tab === 'register' ? 'register' : 'login'; showAuth(); return; }
    if (action === 'lobby-tab') { LOBBY_MODE = btn.dataset.mode === 'oneshot' ? 'oneshot' : 'campaign'; showLobby(); return; }
    if (action === 'logout') { runAction(doLogout); return; }
    if (action === 'to-lobby') { runAction(() => showLobbyFlow()); return; }
    if (action === 'create-room') { openCreateRoomModal(); return; }
    if (action === 'new-char') { openRoleDialog(btn.dataset.room); return; }
    if (action === 'enter') { openRoleDialog(btn.dataset.room); return; }
    if (action === 'demo') {
      runAction(async () => {
        const role = btn.dataset.role === 'master' ? 'master' : 'player';
        const me = await api('/api/auth/demo', { method: 'POST', body: { role } });
        CURRENT_USER = me.user; CURRENT_ROOMS = me.rooms || []; CURRENT_SESSION = me.session || null;
        await afterAuth(me, false);
      });
      return;
    }
  });

  entryRoot.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-eform]');
    if (!form) return;
    e.preventDefault(); e.stopPropagation();
    if (actionLock || BUSY) return;
    const fd = new FormData(form);
    if (form.dataset.eform === 'login') {
      runAction(async () => {
        const username = String(fd.get('username') || '').trim();
        const password = String(fd.get('password') || '');
        if (!username || !password) throw new Error('Введите логин и пароль.');
        const me = await api('/api/auth/login', { method: 'POST', body: { username, password } });
        CURRENT_USER = me.user; CURRENT_ROOMS = me.rooms || []; CURRENT_SESSION = me.session || null;
        await afterAuth(me, false);
      });
    } else if (form.dataset.eform === 'register') {
      runAction(async () => {
        const username = String(fd.get('username') || '').trim();
        const password = String(fd.get('password') || '');
        const displayName = String(fd.get('displayName') || '').trim();
        if (username.length < 3) throw new Error('Логин должен быть не короче 3 символов.');
        if (password.length < 4) throw new Error('Пароль должен быть не короче 4 символов.');
        const me = await api('/api/auth/register', { method: 'POST', body: { username, password, displayName } });
        CURRENT_USER = me.user || { username, displayName };
        notify('Аккаунт создан. Вступите в комнату по коду приглашения.', '');
        await afterAuth(me, false);
      });
    } else if (form.dataset.eform === 'join') {
      runAction(async () => {
        const code = String(fd.get('inviteCode') || '').trim();
        if (!code) throw new Error('Введите код приглашения.');
        const res = await api('/api/rooms/join', { method: 'POST', body: { inviteCode: code } });
        notify(`Вы вступили в комнату «${res.room ? res.room.name : code}».`, '');
        const me = await api('/api/auth/me');
        CURRENT_USER = me.user; CURRENT_ROOMS = me.rooms || [];
        LOBBY_MODE = res.room && res.room.mode === 'oneshot' ? 'oneshot' : 'campaign';
        showLobby();
      });
    }
  });

  // Формы в модальных окнах (создание комнаты/персонажа)
  document.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-entry-form]');
    if (!form) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (actionLock || BUSY) return;
    const kind = form.dataset.entryForm;
    const fd = new FormData(form);
    if (kind === 'create-room') {
      runAction(async () => {
        const name = String(fd.get('name') || '').trim();
        if (!name) { modalError('Введите название комнаты.'); return; }
        const room = await api('/api/rooms', { method: 'POST', body: { name, mode: fd.get('mode') || 'campaign', system: fd.get('system') || 'D&D 2024', description: String(fd.get('description') || '').trim() } });
        closeModal();
        notify(`Комната «${name}» создана. Код приглашения: ${room.room && room.room.inviteCode ? room.room.inviteCode : '—'}`, '');
        const roomId = room.room ? room.room.id : room.id;
        sessionStorage.removeItem('dnd-show-lobby');
        const res = await api(`/api/rooms/${encodeURIComponent(roomId)}/enter`, { method: 'POST', body: {} });
        await loadWorkspace(roomId, res.session || { roomId, role: 'master', characterId: null });
      });
    } else if (kind === 'create-char') {
      runAction(async () => {
        const roomId = form.dataset.room || String(fd.get('roomId') || '');
        const name = String(fd.get('name') || '').trim();
        if (!name) { modalError('Введите имя персонажа.'); return; }
        try {
          const created = await api(`/api/rooms/${encodeURIComponent(roomId)}/characters`, { method: 'POST', body: { name, className: String(fd.get('className') || '').trim(), race: String(fd.get('race') || '').trim() } });
          closeModal();
          const character = created.character || created;
          const res = await api(`/api/rooms/${encodeURIComponent(roomId)}/enter`, { method: 'POST', body: { characterId: character.id } });
          sessionStorage.removeItem('dnd-show-lobby');
          await loadWorkspace(roomId, res.session || { roomId, role: 'player', characterId: character.id });
        } catch (err) {
          modalError(err.message || 'Не удалось создать персонажа.');
        }
      });
    }
  }, true);

  // Кнопки в шапке приложения: «Комнаты» / «Сменить роль» / «Выйти» перехватываем до обработчика прототипа.
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'session-exit') {
      e.preventDefault(); e.stopImmediatePropagation();
      runAction(doLogout);
    } else if (act === 'session-switch') {
      e.preventDefault(); e.stopImmediatePropagation();
      runAction(() => showLobbyFlow());
    } else if (act === 'nav' && btn.dataset.screen === 'rooms') {
      e.preventDefault(); e.stopImmediatePropagation();
      runAction(() => showLobbyFlow());
    } else if (act === 'room-enter' && document.body.classList.contains('entry-open')) {
      // На всякий случай: вход из старого экрана комнат прототипа.
      e.preventDefault(); e.stopImmediatePropagation();
      runAction(() => doEnterRoom(btn.dataset.id));
    }
  }, true);

  // ==================== Запуск ====================
  function applyServerResponse(res, opts = {}) {
    if (!res) return;
    if (res.version != null) DndSync.version = res.version;
    if (res.state) applyRemote(res.state, Object.assign({ keepScreen: true }, opts));
  }

  async function pushNow() {
    try { await DndSync.push(); } catch (_) {}
  }

  window.DndAPI = {
    api, loadWorkspace, showLobby: showLobbyFlow, showAuth, doLogout, refreshMe, openCreateCharacterModal,
    applyState: applyRemote, applyServerResponse, pushNow,
    async pullNow() { await DndSync.pull(true); },
    session() { return DndSync.session; },
    sync: DndSync,
    version() { return DndSync.version; },
    getState() { return state; }
  };

  (async function boot() {
    try {
      const me = await api('/api/auth/me');
      if (!me || !me.authenticated) { showAuth(); return; }
      CURRENT_USER = me.user; CURRENT_ROOMS = me.rooms || []; CURRENT_SESSION = me.session || null;
      const forceLobby = sessionStorage.getItem('dnd-show-lobby') === '1';
      if (me.session && me.session.roomId && !forceLobby) {
        try { await loadWorkspace(me.session.roomId, me.session); }
        catch (e) {
          console.error('boot workspace', e);
          await showLobbyFlow('Не удалось открыть прошлую комнату: ' + (e.message || 'ошибка'));
        }
      } else {
        sessionStorage.setItem('dnd-show-lobby', '1');
        showLobby();
      }
    } catch (e) {
      console.error('boot', e);
      showAuth(e.message || 'Сервер недоступен.');
    }
  })();
})();
