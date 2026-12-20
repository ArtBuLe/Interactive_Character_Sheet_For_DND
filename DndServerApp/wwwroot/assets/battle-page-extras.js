/* Новый серверный боевой экран: подготовка боя мастером, роли, общая синхронизация.
   Страница-основа — старая «Страница Боя (Battle Page).html»; этот файл добавляет
   серверные сохранения, подготовку (расстановка до начала боя) и ограничения игрока. */
(function () {
  'use strict';
  if (window.__bpExtrasLoaded) return;
  window.__bpExtrasLoaded = true;

  const q = function (id) { return document.getElementById(id); };
  const escHtml = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  const toInt = function (v, d) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : (d == null ? 0 : d);
  };
  const R = function (path) { return '/api/rooms/' + encodeURIComponent(bp.roomId) + path; };

  const bp = window.bp = {
    ready: false, role: null, userId: null, roomId: null, version: 0, roster: { chars: [], bestiary: [] },
    rosterOpen: false, rosterTab: 'hero', placingId: null, recruiting: false,
    dirty: false, again: false, flushing: false, flushPromise: null, saveTimer: null, retryTimer: null,
    polling: false, pollTimer: null, pollingStarted: false
  };

  function isMaster() { return bp.role === 'master'; }
  function isPrep() { return !!state && state.phase === 'prep'; }
  function isOwn(c) { return !!(c && c.ownerId && String(c.ownerId) === String(bp.userId)); }
  function canControl(c) {
    if (!c) return false;
    if (isMaster()) return true;
    if (isPrep()) return false;
    return isOwn(c);
  }
  function activeSafe() { try { return active(); } catch (e) { return null; } }

  // =====================================================================
  //  Сохранение на сервер (очередь, конфликты версий, повтор при сбое сети)
  // =====================================================================
  window.save = function () {
    if (!bp.ready) return;
    bp.dirty = true;
    clearTimeout(bp.saveTimer);
    bp.saveTimer = setTimeout(function () { bp.saveTimer = null; bpFlush(); }, 220);
  };
  window.pushBattle = function () { window.save(); return bp.flushPromise || Promise.resolve(); };

  const origNormalize = window.normalizeState;
  function normalizeAndRender() {
    try { origNormalize ? origNormalize() : null; } catch (e) { console.error(e); }
    if (window.renderAll) window.renderAll();
  }

  function bpFlush() {
    if (!bp.ready) return Promise.resolve();
    if (bp.flushing) { bp.again = true; return bp.flushPromise || Promise.resolve(); }
    bp.flushing = true;
    bp.dirty = false;
    bp.again = false;
    bp.flushPromise = (async function () {
      try {
        while (true) {
          const snapshot = JSON.parse(JSON.stringify(state));
          const version = bp.version;
          let res;
          try {
            res = await bpApi.put(R('/battle'), { version: version, state: snapshot });
          } catch (e) {
            if (e && e.status === 409 && e.data && e.data.state) {
              state = e.data.state;
              bp.version = e.data.version || bp.version;
              if (e.data.role) bp.role = e.data.role === 'master' ? 'master' : 'player';
              bp.dirty = false; bp.again = false;
              try { origNormalize && origNormalize(); } catch (_) { }
              window.renderAll();
              window.toast('Бой уже изменился в другом окне — загружена свежая версия.', true);
              return;
            }
            if (e && e.status === 401) { window.location.href = '/'; return; }
            bp.dirty = true;
            window.toast((e && e.message) || 'Не удалось сохранить бой на сервере', true);
            clearTimeout(bp.retryTimer);
            bp.retryTimer = setTimeout(function () {
              bp.retryTimer = null;
              if (bp.ready && bp.dirty && !bp.flushing) bpFlush();
            }, 2600);
            return;
          }
          bp.version = res.version;
          if (!bp.dirty && !bp.again) return;
          bp.dirty = false; bp.again = false;
        }
      } finally {
        bp.flushing = false;
        if (bp.dirty && !bp.saveTimer && !bp.retryTimer) {
          bp.saveTimer = setTimeout(function () { bp.saveTimer = null; bpFlush(); }, 160);
        }
      }
    })();
    return bp.flushPromise;
  }

  function pollTick() {
    if (!bp.ready || bp.polling || bp.flushing || bp.dirty || bp.saveTimer || bp.retryTimer) return;
    if (bp.recruiting) return;
    // Вкладка игрока должна получать свежие ходы мастера ВСЕГДА, даже если у неё
    // открыто окно просмотра фишки, выбрана цель, идёт анимация выстрела или окно
    // браузера было свёрнуто. Раньше эти условия навсегда останавливали опрос.
    // Мастеру во время собственного редактирования опрос по-прежнему не мешает.
    if (isMaster()) {
      if (document.hidden || animating) return;
      if (typeof aim !== 'undefined' && aim) return;
      if (document.querySelector('.modal-overlay.show')) return;
      const ae = document.activeElement;
      if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
    }
    bp.polling = true;
    bpApi.get(R('/battle')).then(function (res) {
      if (!res || res.version === bp.version) return;
      const oldVersion = bp.version;
      const oldState = state;
      // У игрока сбрасываем только временный интерфейс (прицеливание/открытое
      // окно просмотра): состояние боя ниже всё равно будет заменено свежим.
      if (!isMaster()) {
        if (typeof aim !== 'undefined' && aim) aim = null;
        if (typeof wallEdit !== 'undefined' && wallEdit) wallEdit = false;
        if (typeof coverEdit !== 'undefined' && coverEdit) coverEdit = false;
        if (typeof blockView !== 'undefined' && blockView) blockView = false;
        if (typeof undoSnap !== 'undefined') undoSnap = null;
        const tm = q('tokenModal');
        if (tm && tm.classList.contains('show') && typeof window.closeToken === 'function') window.closeToken();
      }
      bp.version = res.version;
      state = res.state;
      if (res.role) bp.role = res.role === 'master' ? 'master' : 'player';
      if (res.userId) bp.userId = res.userId;
      try {
        try { origNormalize && origNormalize(); } catch (e) { console.error('bp poll normalize', e); }
        if (bp.placingId && !isMaster()) bp.placingId = null;
        window.renderAll();
        bp.lastPollError = null;
      } catch (e) {
        // Если отрисовка неожиданно упала, не оставляем страницу со старым полем:
        // возвращаем прежнюю версию, чтобы следующий опрос повторил попытку.
        console.error('bp poll apply', e);
        bp.version = oldVersion; state = oldState;
        if (bp.lastPollError !== String(e && e.message || e)) {
          bp.lastPollError = String(e && e.message || e);
          window.toast('Ошибка обновления боя: ' + bp.lastPollError, true);
        }
      }
    }).catch(function (e) {
      if (e && e.status === 401) window.location.href = '/';
    }).finally(function () { bp.polling = false; });
  }
  window.bpPollNow = function () { try { pollTick(); } catch (e) { console.error('bpPollNow', e); } };
  // Chrome сильно тормозит setInterval в скрытых вкладках/окнах. Поэтому при
  // возвращении к странице игрока сразу запрашиваем актуальный бой, не ожидая таймера.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && bp.ready) setTimeout(pollTick, 0);
  });
  window.addEventListener('focus', function () { if (bp.ready) setTimeout(pollTick, 0); });
  window.addEventListener('pageshow', function () { if (bp.ready) setTimeout(pollTick, 0); });
  window.addEventListener('online', function () { if (bp.ready) setTimeout(pollTick, 0); });

  // =====================================================================
  //  Оригинальные функции страницы (сохраняем ссылки до переопределений)
  // =====================================================================
  const orig = {
    renderAll: window.renderAll, renderTop: window.renderTop, renderInit: window.renderInit,
    renderLeft: window.renderLeft, renderHud: window.renderHud, renderField: window.renderField,
    renderAimBar: window.renderAimBar, renderCoverBar: window.renderCoverBar, renderLog: window.renderLog,
    startAim: window.startAim, aimFire: window.aimFire, useAbility: window.useAbility, castSpell: window.castSpell,
    toggleAction: window.toggleAction, toggleUse: window.toggleUse, toggleSlot: window.toggleSlot,
    toggleWall: window.toggleWall, toggleWallEdit: window.toggleWallEdit, toggleCoverEdit: window.toggleCoverEdit,
    toggleCoverAt: window.toggleCoverAt, selectCoverTool: window.selectCoverTool,
    tokenClick: window.tokenClick, openToken: window.openToken, toggleCondition: window.toggleCondition,
    applyDelta: window.applyDelta, removeTarget: window.removeTarget, attackTargetFromModal: window.attackTargetFromModal,
    commitCell: window.commitCell, undoMove: window.undoMove, jumpTurn: window.jumpTurn, endTurn: window.endTurn,
    openAdd: window.openAdd, submitAdd: window.submitAdd, newBattle: window.newBattle,
    previewCell: window.previewCell, clearPreview: window.clearPreview, doUndo: window.doUndo
  };

  // =====================================================================
  //  DOM надстроек: баннер, окно «Участники»
  // =====================================================================
  function installDom() {
    if (!q('bpBanner')) {
      const b = document.createElement('div');
      b.id = 'bpBanner'; b.className = 'bp-banner';
      const tb = document.querySelector('.top-bar');
      if (tb && tb.parentNode) tb.parentNode.insertBefore(b, tb.nextSibling);
    }
    if (!q('bpRosterModal')) {
      const m = document.createElement('div');
      m.className = 'modal-overlay'; m.id = 'bpRosterModal';
      m.innerHTML = '<div class="modal bp-roster-modal"><div id="bpRosterBody"></div></div>';
      document.body.appendChild(m);
      m.addEventListener('click', function (e) { if (e.target === m) bpCloseRoster(); });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (bp.rosterOpen) { e.preventDefault(); e.stopPropagation(); bpCloseRoster(); return; }
      if (bp.placingId && isPrep()) { e.preventDefault(); e.stopPropagation(); bp.placingId = null; window.renderAll(); }
    }, true);
  }

  function bpSyncDom() {
    if (!q('bpBanner')) return;
    if (!bp.ready) return;
    const master = isMaster(), prep = isPrep();
    document.body.classList.toggle('bp-master', master);
    document.body.classList.toggle('bp-player', !master);
    document.body.classList.toggle('bp-prep', prep);
    document.body.classList.toggle('bp-active', !prep);
    const act = activeSafe();
    document.body.classList.toggle('bp-cannot-act', !master && !prep && !canControl(act));
    document.body.classList.toggle('bp-cannot-move', !master && !prep && !canControl(act));

    const show = function (id, on) { const e = q(id); if (e) e.style.display = on ? '' : 'none'; };
    show('wallBtn', master); show('coverBtn', master); show('bpAddBtn', master);
    show('bpNewBtn', master); show('bpPrepBtn', master); show('blockBtn', master);
    show('bpRosterBtn', master && prep);
    const prepBtn = q('bpPrepBtn');
    if (prepBtn) {
      prepBtn.textContent = prep ? '⚔ Начать бой' : '■ Остановить бой';
      prepBtn.classList.toggle('bp-stop', !prep);
    }
    const rt = q('roundTop'); if (rt) rt.textContent = prep ? '—' : String(state.round || 1);
    if (q('bpRosterBtn')) q('bpRosterBtn').textContent = '＋ Участники';
    if (q('bpNewBtn')) q('bpNewBtn').title = 'Очистить поле и начать подготовку нового боя';
    if (q('wallBtn')) q('wallBtn').title = 'Поставить или убрать стену (только мастер)';
    if (q('coverBtn')) q('coverBtn').title = 'Поставить или убрать укрытие (только мастер)';

    // Заголовок вкладки и подсказка вкладки браузера — от имени комнаты.
    let title = 'Бой · Dungeon Master Short';
    if (bp.roomName) title = 'Бой · ' + bp.roomName + ' · Dungeon Master Short';
    if (document.title !== title) document.title = title;

    const banner = q('bpBanner');
    let h = '';
    if (prep && master) {
      h = '<span class="bp-tag">Подготовка к бою</span><span class="bp-msg">Расставьте героев и существ: нажмите «＋ Участники» (герои и бестиарий), затем кликните по фишке и по свободной клетке. Стены и укрытия — кнопками сверху. Когда всё готово, нажмите «⚔ Начать бой» — бросится инициатива и откроется ход.</span>';
    } else if (prep) {
      h = '<span class="bp-tag">Подготовка к бою</span><span class="bp-msg">Мастер расставляет героев, существ, стены и укрытия. Когда он начнёт бой, на поле появится ваш ход.</span>';
    } else if (master) {
      h = '<span class="bp-tag">Бой идёт</span><span class="bp-msg">Раунд ' + (state.round || 1) + '. Мастер видит и может вести любой ход. «Остановить бой» вернёт поле в подготовку, «Новый бой» очистит его.</span>';
    } else if (canControl(act)) {
      h = '<span class="bp-tag">Ваш ход</span><span class="bp-msg">Ходит ' + escHtml(act ? act.name : '—') + '. Двигайтесь по клеткам, атакуйте и применяйте способности из панели слева, затем завершите ход.</span>';
    } else if (act) {
      h = '<span class="bp-tag">Ожидайте</span><span class="bp-msg">Сейчас ход: <b>' + escHtml(act.name) + '</b>' + (act.side === 'ally' ? ' (союзник)' : ' (враг)') + '. Когда он завершится, панель вашего героя появится автоматически.</span>';
    } else {
      h = '<span class="bp-tag">Бой</span><span class="bp-msg">На поле пока нет участников.</span>';
    }
    banner.innerHTML = h;
  }

  // =====================================================================
  //  Переопределение отрисовки
  // =====================================================================
  window.renderTop = function () { orig.renderTop(); bpSyncDom(); };
  window.renderInit = function () {
    if (isPrep()) {
      const o = order();
      let h = '<span class="round-label">ПОДГОТОВКА К БОЮ :</span>';
      if (!o.length) h += '<span class="init-sep">Участники ещё не добавлены</span>';
      o.forEach(function (c) {
        const cls = 'init-chip bp-prep-chip' + (bp.placingId === c.id ? ' current' : '') + (alive(c) ? '' : ' dead');
        const click = isMaster() ? ' onclick="bpSelectPrep(this.getAttribute(\'data-id\'))"' : '';
        h += '<div class="' + cls + '" data-id="' + escHtml(c.id) + '"' + click + ' title="' + (isMaster() ? 'Выбрать и переставить' : '') + '"><span>' + escHtml(c.name) + '</span><span class="iv">' + toInt(c.init, 0) + '</span></div>';
        if (c !== o[o.length - 1]) h += '<span class="init-sep">-</span>';
      });
      q('initBar').innerHTML = h;
      return;
    }
    orig.renderInit();
    // Участники и порядок ходов — информация. Переключать ход может только мастер;
    // у игрока чипы инициативы не должны выглядеть кликабельными кнопками.
    if (!isMaster()) {
      const bar = q('initBar');
      if (bar) bar.querySelectorAll('.init-chip').forEach(function (el) {
        el.removeAttribute('onclick');
        el.removeAttribute('title');
        el.style.cursor = 'default';
      });
    }
  };
  window.renderLeft = function () {
    if (isPrep()) { renderPrepLeft(); return; }
    const c = activeSafe();
    if (!c) { orig.renderLeft(); return; }
    if (!isMaster() && !canControl(c)) { renderWaitLeft(c); return; }
    orig.renderLeft();
  };
  window.renderHud = function () {
    orig.renderHud();
    const c = activeSafe();
    if (!isMaster() && !isPrep() && c && canControl(c) && q('hudName')) {
      // У игрока подпись «Ход: имя» уже есть; ничего не меняем.
    }
  };
  window.renderField = function () {
    orig.renderField();
    if (isPrep()) {
      const ov = q('overlay'); if (ov) ov.innerHTML = '';
      const f = q('field'); if (!f) return;
      f.querySelectorAll('.token').forEach(function (el) { el.classList.remove('current'); });
      if (bp.placingId) {
        const el = f.querySelector('.token[data-id="' + cssEsc(bp.placingId) + '"]');
        if (el) el.classList.add('bp-placing');
      }
      f.classList.toggle('bp-aiming-prep', true);
    }
  };
  window.renderLog = function () {
    if (isPrep()) {
      const box = q('logLines'); if (box) box.innerHTML = '<div class="log-line">Журнал боя появится после начала сражения.</div>';
      return;
    }
    orig.renderLog();
  };
  window.renderAll = function () {
    orig.renderAll();
    bpSyncDom();
  };

  function cssEsc(v) {
    if (window.CSS && CSS.escape) return CSS.escape(v);
    return String(v).replace(/["\\]/g, '\\$&');
  }

  function renderWaitLeft(c) {
    const box = q('leftScroll'); if (!box) return;
    const mine = isOwn(c);
    box.innerHTML = '<div class="section bp-wait"><div class="lbl">Сейчас не ваш ход</div>' +
      '<div class="char-head"><span class="char-name">' + escHtml(c.name) + '</span><span class="side-tag ' + (c.side === 'enemy' ? 'enemy' : 'ally') + '">' + (c.side === 'ally' ? 'Союзник' : 'Враг') + '</span></div>' +
      '<div class="rule-note" style="margin-top:10px">' + (mine ? 'Это ваш герой, но сейчас действует ' : 'Сейчас ход: <b>' + escHtml(c.name) + '</b> (' + (c.side === 'ally' ? 'союзник' : 'враг') + '). ') +
      'Когда ход перейдёт к вашему персонажу, слева появится панель действий.<br><br>Дождитесь своего хода. Пока вы можете наблюдать за полем и журналом боя.</div></div>';
  }

  function renderPrepLeft() {
    const box = q('leftScroll'); if (!box) return;
    const chars = state.combatants.filter(function (c) { return c.kind === 'hero'; });
    const enemies = state.combatants.filter(function (c) { return c.kind !== 'hero'; });
    if (!isMaster()) {
      box.innerHTML = '<div class="section"><span class="lbl">Подготовка к бою</span>' +
        '<div class="rule-note" style="margin-top:8px">Мастер расставляет героев, существ, стены и укрытия. Перед началом боя ходы ещё не идут.</div>' +
        '<div class="stat-row" style="margin-top:10px"><div class="stat-box"><div class="lbl">Участников</div><div class="value">' + state.combatants.length + '</div></div>' +
        '<div class="stat-box"><div class="lbl">Героев</div><div class="value">' + chars.length + '</div></div><div class="stat-box"><div class="lbl">Существ</div><div class="value">' + enemies.length + '</div></div></div>' +
        '<div class="rule-note" style="margin-top:10px">Как только мастер начнёт бой, здесь появится панель вашего персонажа.</div></div>';
      return;
    }
    const chosen = bp.placingId ? byId(bp.placingId) : null;
    let h = '';
    if (chosen) {
      h += '<div class="section"><span class="lbl">Расстановка · выбрано</span><div class="char-head" style="margin-top:6px"><span class="char-name">' + escHtml(chosen.name) + '</span><span class="side-tag ' + (chosen.side === 'enemy' ? 'enemy' : 'ally') + '">' + (chosen.side === 'ally' ? 'Союзник' : 'Враг') + '</span></div>' +
        '<div class="stat-row" style="margin-top:8px"><div class="stat-box"><div class="lbl">Хиты</div><div class="value">' + chosen.hp + '</div></div><div class="stat-box"><div class="lbl">КЗ</div><div class="value">' + (toInt(chosen.ac, 10) + toInt(chosen.tempAc, 0)) + '</div></div><div class="stat-box"><div class="lbl">Скор.</div><div class="value">' + toInt(chosen.speed, 30) + '</div></div><div class="stat-box"><div class="lbl">Иниц.</div><div class="value">' + toInt(chosen.init, 0) + '</div></div></div>' +
        '<div class="rule-note" style="margin-top:10px"><b>Кликните по свободной клетке на карте</b> — участник встанет туда. Или нажмите на другую фишку, чтобы выбрать её. Esc — снять выбор.</div>' +
        '<button class="mini-btn" type="button" style="margin-top:8px" onclick="bpCancelPlacement()">Снять выбор</button> ' +
        '<button class="mini-btn bp-danger" type="button" style="margin-top:8px" onclick="bpRemoveToken(\'' + escHtml(chosen.id) + '\')">Убрать с поля</button></div>';
    } else {
      h += '<div class="section"><span class="lbl">Подготовка к бою</span>' +
        '<div class="rule-note" style="margin-top:8px"><b>Расставьте силы до начала сражения.</b><br><br>• «＋ Участники» сверху — добавить героев из отряда и существ из бестиария.<br>• «Новое существо» — добавить участника вручную.<br>• Кликните по фишке, затем по свободной клетке — переставить выбранного.<br>• «Стены» и «Укрытия» — нарисовать карту.<br><br>Фишки, инициатива и хиты участников сохраняются в базе комнаты. Игроки видят поле, но не могут ходить до начала боя.</div></div>';
    }
    h += '<div class="section"><span class="lbl">Участники</span><div class="stat-row" style="margin-top:8px"><div class="stat-box"><div class="lbl">Всего</div><div class="value">' + state.combatants.length + '</div></div><div class="stat-box"><div class="lbl">Героев</div><div class="value">' + chars.length + '</div></div><div class="stat-box"><div class="lbl">Существ</div><div class="value">' + enemies.length + '</div></div><div class="stat-box"><div class="lbl">Стены</div><div class="value">' + state.walls.length + '</div></div></div>' +
      (state.combatants.length ? '<div class="rule-note" style="margin-top:8px">Выберите фишку на карте или в полосе инициативы, чтобы переставить или убрать её.</div>' : '') + '</div>';
    box.innerHTML = h;
  }

  // =====================================================================
  //  Ограничения действий игрока и подготовка
  // =====================================================================
  window.bpSelectPrep = function (id) {
    if (!isMaster() || !isPrep()) return;
    if (!byId(id)) return;
    bp.placingId = bp.placingId === id ? null : id;
    if (typeof aim !== 'undefined') aim = null;
    // выбор фишки выключает режим стен/укрытий, чтобы клик по клетке пошёл на перемещение
    if (typeof wallEdit !== 'undefined' && wallEdit) wallEdit = false;
    if (typeof coverEdit !== 'undefined' && coverEdit) coverEdit = false;
    window.renderAll();
  };
  window.bpCancelPlacement = function () { if (!isMaster()) return; bp.placingId = null; window.renderAll(); };
  window.bpRemoveToken = function (id) {
    if (!isMaster() || !isPrep()) return;
    const t = byId(id); if (!t) return;
    state.combatants = state.combatants.filter(function (c) { return c.id !== id; });
    if (bp.placingId === id) bp.placingId = null;
    const o = order();
    if (state.turnIndex >= o.length) state.turnIndex = 0;
    state.log = [];
    window.save();
    window.renderAll();
    window.toast('Участник убран с поля');
  };

  window.toggleWallEdit = function () {
    if (!isMaster()) { window.toast('Стены меняет только мастер', true); return; }
    if (isPrep()) bp.placingId = null;
    return orig.toggleWallEdit();
  };
  window.toggleCoverEdit = function () {
    if (!isMaster()) { window.toast('Укрытия меняет только мастер', true); return; }
    if (isPrep()) bp.placingId = null;
    return orig.toggleCoverEdit();
  };
  window.toggleWall = function (x, y) { if (!isMaster()) return; return orig.toggleWall(x, y); };
  window.toggleCoverAt = function (x, y) { if (!isMaster()) return; return orig.toggleCoverAt(x, y); };
  window.selectCoverTool = function (key) { if (!isMaster()) return; return orig.selectCoverTool(key); };

  window.tokenClick = function (id, ev) {
    if (ev) ev.stopPropagation();
    if (isPrep()) {
      if (!isMaster()) return;
      bp.placingId = bp.placingId === id ? null : id;
      if (byId(id)) {
        const lh = document.querySelector('.char-name'); // no-op for browsers that ignore
        window.renderAll();
      }
      return;
    }
    if (typeof aim !== 'undefined' && aim) { window.aimPickToken(id); return; }
    window.openToken(id);
  };

  window.commitCell = function (x, y) {
    if (animating) return;
    if (isPrep()) {
      if (!isMaster()) return;
      if (typeof wallEdit !== 'undefined' && wallEdit) { return orig.toggleWall(x, y); }
      if (typeof coverEdit !== 'undefined' && coverEdit) { return orig.toggleCoverAt(x, y); }
      if (!bp.placingId) { window.toast('Сначала выберите фишку на карте, затем клетку для перемещения', true); return; }
      const t = byId(bp.placingId); if (!t) { bp.placingId = null; return; }
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return;
      if (isWall(x, y)) { window.toast('Здесь стена', true); return; }
      if (isCoverCell(x, y)) { window.toast('Здесь укрытие — сначала уберите его', true); return; }
      const other = state.combatants.find(function (c) { return c.id !== t.id && c.x === x && c.y === y; });
      if (other) { window.toast('Здесь уже стоит ' + other.name, true); return; }
      t.x = x; t.y = y; t.startX = x; t.startY = y;
      bp.placingId = null;
      window.save();
      window.renderAll();
      window.toast('Фишка переставлена: ' + t.name);
      return;
    }
    const c = activeSafe();
    if (!canControl(c)) { window.toast(isMaster() ? 'Нет активного участника' : 'Сейчас не ваш ход', true); return; }
    return orig.commitCell(x, y);
  };

  window.openToken = function (id) {
    orig.openToken(id);
    if (!isMaster()) {
      const m = q('tokenModal'); if (!m) return;
      m.classList.add('bp-readonly');
      m.querySelectorAll('button').forEach(function (b) {
        const oc = b.getAttribute('onclick') || '';
        if (oc.indexOf('closeToken()') >= 0) return;
        b.disabled = true; b.style.display = 'none';
      });
      if (q('tmDelta')) { q('tmDelta').disabled = true; q('tmDelta').style.display = 'none'; }
    } else {
      const m = q('tokenModal'); if (m) m.classList.remove('bp-readonly');
    }
  };
  window.toggleCondition = function (key) { if (!isMaster()) { window.toast('Состояния вручную меняет мастер', true); return; } return orig.toggleCondition(key); };
  window.applyDelta = function (sign) { if (!isMaster()) { window.toast('Хиты вручную меняет мастер', true); return; } return orig.applyDelta(sign); };
  window.removeTarget = function () { if (!isMaster()) return; return orig.removeTarget(); };

  window.startAim = function (kind, index, preferTarget) {
    if (isPrep()) { window.toast('Бой ещё не начат', true); return; }
    const c = activeSafe();
    if (!canControl(c)) { window.toast(isMaster() ? 'Нет активного участника' : 'Сейчас не ваш ход', true); return; }
    return orig.startAim(kind, index, preferTarget);
  };
  window.aimFire = function () {
    if (isPrep()) return;
    if (!canControl(activeSafe())) { window.toast('Сейчас не ваш ход', true); return; }
    return orig.aimFire();
  };
  window.castSpell = function (i) { if (!canControl(activeSafe()) || isPrep()) { window.toast(isPrep() ? 'Бой ещё не начат' : 'Сейчас не ваш ход', true); return; } return orig.castSpell(i); };
  window.attackTargetFromModal = function () {
    if (isPrep() || !canControl(activeSafe())) { window.toast(isPrep() ? 'Бой ещё не начат' : 'Сейчас не ваш ход', true); return; }
    return orig.attackTargetFromModal();
  };
  window.useAbility = function (i) { if (isPrep() || !canControl(activeSafe())) { window.toast(isPrep() ? 'Бой ещё не начат' : 'Сейчас не ваш ход', true); return; } return orig.useAbility(i); };
  window.toggleAction = function (key) { if (isPrep() || !canControl(activeSafe())) return; return orig.toggleAction(key); };
  window.toggleUse = function (i, k) { if (isPrep() || !canControl(activeSafe())) return; return orig.toggleUse(i, k); };
  window.toggleSlot = function (lv, k) { if (isPrep() || !canControl(activeSafe())) return; return orig.toggleSlot(lv, k); };
  window.undoMove = function () { if (isPrep() || !canControl(activeSafe())) return; return orig.undoMove(); };
  window.jumpTurn = function (i) {
    if (!isMaster() || isPrep()) return;
    return orig.jumpTurn(i);
  };
  window.endTurn = function () {
    if (isPrep()) return;
    const c = activeSafe();
    if (!isMaster() && !canControl(c)) { window.toast('Сейчас не ваш ход', true); return; }
    return orig.endTurn();
  };
  window.previewCell = function (x, y) {
    if (isPrep() || !canControl(activeSafe())) return;
    return orig.previewCell(x, y);
  };
  window.clearPreview = function () {
    if (isPrep() || !canControl(activeSafe())) {
      const ov = q('overlay'); if (ov) ov.innerHTML = '';
      return;
    }
    return orig.clearPreview();
  };

  window.openAdd = function () {
    if (!isMaster()) { window.toast('Добавлять существ может только мастер', true); return; }
    return orig.openAdd();
  };
  window.submitAdd = function (e) {
    if (!isMaster()) { if (e) e.preventDefault(); return; }
    orig.submitAdd(e);
    if (isPrep() && state.combatants.length) {
      bp.placingId = state.combatants[state.combatants.length - 1].id;
      window.renderAll();
      window.toast('Участник добавлен. Кликните по свободной клетке, чтобы поставить его.');
    }
  };

  window.bpTogglePhase = function () {
    if (!isMaster()) return;
    if (isPrep()) window.bpStartBattle(); else window.bpStopBattle();
  };
  window.bpStartBattle = function () {
    if (!isMaster()) return;
    if (!state || !state.combatants || !state.combatants.length) { window.toast('Добавьте хотя бы одного участника, чтобы начать бой', true); return; }
    if (typeof animating !== 'undefined' && animating) { window.toast('Дождитесь завершения выстрела', true); return; }
    bp.placingId = null;
    window.closeToken(); if (window.closeAdd) origCloseAddSafe();
    if (typeof aim !== 'undefined') aim = null;
    if (typeof wallEdit !== 'undefined') wallEdit = false;
    if (typeof coverEdit !== 'undefined') coverEdit = false;
    if (typeof blockView !== 'undefined') blockView = false;
    state.combatants.forEach(function (c) {
      if (c.initMod !== undefined && c.initMod !== null && c.initMod !== '') {
        c.init = Math.floor(Math.random() * 20) + 1 + Math.round(Number(c.initMod) || 0);
      }
      c.actions = { action: false, bonus: false, reaction: false };
      c.moved = 0; c.startX = c.x; c.startY = c.y; c.tempAc = 0;
    });
    state.round = 1; state.turnIndex = 0; state.phase = 'active';
    state.log = [{ r: 1, h: '<b>Бой начат!</b> Инициатива брошена.' }];
    window.save(); window.renderAll();
    window.toast('Бой начат — инициатива брошена');
  };
  function origCloseAddSafe() { try { if (window.closeAdd) window.closeAdd(); } catch (e) { } }
  window.bpStopBattle = function () {
    if (!isMaster()) return;
    if (!window.confirm('Остановить бой и вернуться к подготовке? Раунд, ход и текущий журнал боя будут сброшены.')) return;
    bp.placingId = null;
    if (typeof aim !== 'undefined') aim = null;
    if (typeof wallEdit !== 'undefined') wallEdit = false;
    if (typeof coverEdit !== 'undefined') coverEdit = false;
    if (typeof blockView !== 'undefined') blockView = false;
    state.phase = 'prep'; state.round = 1; state.turnIndex = 0; state.log = [];
    state.combatants.forEach(function (c) { c.actions = { action: false, bonus: false, reaction: false }; c.moved = 0; c.startX = c.x; c.startY = c.y; c.tempAc = 0; });
    window.save(); window.renderAll();
    window.toast('Бой остановлен — режим подготовки');
  };
  window.newBattle = function () {
    if (!isMaster()) { window.toast('Новый бой начинает только мастер', true); return; }
    if (typeof animating !== 'undefined' && animating) { window.toast('Дождитесь завершения выстрела', true); return; }
    if (!window.confirm('Начать новый бой? Поле будет очищено: все участники, стены и укрытия исчезнут.')) return;
    if (typeof aim !== 'undefined') aim = null;
    if (typeof wallEdit !== 'undefined') wallEdit = false;
    if (typeof coverEdit !== 'undefined') coverEdit = false;
    if (typeof blockView !== 'undefined') blockView = false;
    if (typeof coverTool !== 'undefined') coverTool = 'table';
    if (typeof undoSnap !== 'undefined') undoSnap = null;
    window.closeToken(); origCloseAddSafe();
    state = { phase: 'prep', sceneName: 'Поле боя', round: 1, turnIndex: 0, walls: [], covers: [], combatants: [], log: [] };
    bp.placingId = null;
    try { origNormalize && origNormalize(); } catch (e) { }
    window.save(); window.renderAll();
    window.toast('Новое поле боя. Расставьте участников.');
  };

  // =====================================================================
  //  Окно «Участники»: герои и бестиарий комнаты
  // =====================================================================
  window.bpOpenRoster = function () {
    if (!isMaster()) { window.toast('Участников добавляет только мастер', true); return; }
    if (!isPrep()) { window.toast('Новых участников из справочника можно добавлять только в подготовке к бою', true); return; }
    bp.rosterOpen = true;
    const body = q('bpRosterBody'); if (body) body.innerHTML = '<div class="boot-msg">Загрузка участников…</div>';
    const m = q('bpRosterModal'); if (m) m.classList.add('show');
    // Сразу показываем уже известный справочник (он приходит вместе с GET /battle),
    // затем тихо обновляем его с сервера — окно открывается мгновенно даже при медленной сети.
    if (bp.roster && ((bp.roster.chars && bp.roster.chars.length) || (bp.roster.bestiary && bp.roster.bestiary.length))) bpRenderRoster();
    // Освежаем справочник с сервера, чтобы в нём были актуальные герои и бестиарий.
    bpApi.get(R('/battle')).then(function (res) {
      if (res && res.roster) bp.roster = res.roster;
      if (!bp.rosterOpen) return;
      bpRenderRoster();
    }).catch(function (e) { if (bp.rosterOpen) bpRenderRoster(); if (e) window.toast(e.message || 'Не удалось загрузить справочник', true); });
  };
  window.bpCloseRoster = function () { bp.rosterOpen = false; const m = q('bpRosterModal'); if (m) m.classList.remove('show'); };
  window.bpRosterTab = function (tab) { bp.rosterTab = tab === 'bestiary' ? 'bestiary' : 'hero'; if (bp.rosterOpen) bpRenderRoster(); };

  function bpRenderRoster() {
    const body = q('bpRosterBody'); if (!body) return;
    const chars = (bp.roster && bp.roster.chars) || [];
    const best = (bp.roster && bp.roster.bestiary) || [];
    const onField = new Set(state.combatants.map(function (c) { return c.charId || ''; }));
    const tab = bp.rosterTab;
    let h = '<div class="bp-roster-head"><div><h3>Участники боя</h3><div class="modal-desc">Добавьте героев и существ из справочника комнаты. После добавления фишку можно переставить кликом: выберите её и укажите свободную клетку.</div></div><button class="bp-x" type="button" onclick="bpCloseRoster()" aria-label="Закрыть">×</button></div>';
    h += '<div class="bp-tabs"><button type="button" class="bp-tab' + (tab === 'hero' ? ' on' : '') + '" onclick="bpRosterTab(\'hero\')">Герои <span>' + chars.length + '</span></button><button type="button" class="bp-tab' + (tab === 'bestiary' ? ' on' : '') + '" onclick="bpRosterTab(\'bestiary\')">Бестиарий <span>' + best.length + '</span></button></div>';
    if (tab === 'hero') {
      if (!chars.length) h += '<div class="bp-empty">В комнате пока нет героев. Игрок может создать персонажа из зала комнат.</div>';
      else {
        h += '<div class="bp-roster-grid">';
        chars.forEach(function (c) {
          const used = onField.has(c.id);
          const meta = [c.race, c.cls, c.level ? (c.level + ' ур.') : '', (toInt(c.hpCur, 0) + '/' + toInt(c.hpMax, 0) + ' ХП'), ('КЗ ' + toInt(c.ac, 10))].filter(Boolean).join(' · ');
          h += '<div class="bp-roster-item"><div class="bp-rinfo"><div class="bp-rname">' + escHtml(c.name || 'Герой') + '</div><div class="bp-rmeta">' + escHtml(meta) + '</div>' + (c.subclass ? '<div class="bp-rmeta">' + escHtml(c.subclass) + '</div>' : '') + '</div>' +
            (used ? '<span class="bp-badge">Уже на поле</span>' : '<button type="button" class="bp-rbtn" onclick="bpRecruit(\'hero\', \'' + escHtml(c.id) + '\', this)">Добавить</button>') + '</div>';
        });
        h += '</div>';
      }
    } else {
      if (!best.length) h += '<div class="bp-empty">Бестиарий комнаты пуст. Мастер может создать карточку на вкладке «Бестиарий».</div>';
      else {
        h += '<div class="bp-roster-grid">';
        best.forEach(function (b) {
          const meta = [b.type, b.cr != null ? ('CR ' + b.cr) : '', ('ХП ' + toInt(b.hpMax || b.hp, 1)), ('КЗ ' + toInt(b.ac, 10))].filter(Boolean).join(' · ');
          h += '<div class="bp-roster-item"><div class="bp-rinfo"><div class="bp-rname">' + escHtml(b.name || 'Существо') + '</div><div class="bp-rmeta">' + escHtml(meta) + '</div></div><button type="button" class="bp-rbtn" onclick="bpRecruit(\'bestiary\', \'' + escHtml(b.id) + '\', this)">Добавить</button></div>';
        });
        h += '</div>';
      }
      h += '<div class="bp-hint">Существо можно добавить несколько раз. Инициатива существ — модификатор Ловкости.</div>';
    }
    h += '<div class="bp-roster-foot"><span class="bp-rmeta">Все данные сохраняются в комнате и видны только участникам этого стола.</span><button class="btn-dark" type="button" onclick="bpCloseRoster()">Закрыть</button></div>';
    body.innerHTML = h;
  }

  window.bpRecruit = async function (kind, id, btn) {
    if (!isMaster() || !isPrep()) { window.toast('Добавлять участников из справочника может только мастер при подготовке к бою', true); return; }
    if (bp.recruiting) return;
    bp.recruiting = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Добавляем…'; }
    try {
      const res = await bpApi.post(R('/battle/recruit'), { kind: kind, id: id });
      bp.version = res.version;
      state = res.state;
      try { origNormalize && origNormalize(); } catch (e) { }
      bp.placingId = res.tokenId || null;
      window.bpCloseRoster();
      window.renderAll();
      window.toast('Участник добавлен на поле. Кликните по свободной клетке, чтобы переставить его.');
    } catch (e) {
      if (e && e.status === 409) window.toast(e.message || 'Не удалось добавить участника', true);
      else window.toast((e && e.message) || 'Не удалось добавить участника', true);
      if (btn) { btn.disabled = false; btn.textContent = 'Добавить'; }
      if (e && e.status === 401) window.location.href = '/';
    } finally { bp.recruiting = false; }
  };

  // =====================================================================
  //  Загрузка и запуск
  // =====================================================================
  async function bpInit() {
    try {
      const me = await bpApi.get('/api/auth/me');
      if (!me || !me.authenticated) { window.location.href = '/'; return; }
      bp.userId = me.user && me.user.id;
      const sess = me.session || {};
      bp.roomId = sess.roomId || '';
      bp.roomName = '';
      if (!bp.roomId) {
        const rooms = me.rooms || [];
        for (let i = 0; i < rooms.length; i++) if (rooms[i] && rooms[i].id) { bp.roomId = rooms[i].id; break; }
      }
      if (!bp.roomId) { q('bpBanner').innerHTML = '<span class="bp-tag">Нет комнаты</span><span class="bp-msg">Сначала войдите в комнату из зала комнат. <a href="/" style="color:#b6a6ff">К комнатам</a></span>'; return; }
      const res = await bpApi.get(R('/battle'));
      bp.role = res.role === 'master' ? 'master' : 'player';
      bp.userId = res.userId || bp.userId;
      bp.version = res.version;
      bp.roster = res.roster || { chars: [], bestiary: [] };
      bp.roomName = (me.rooms || []).reduce(function (acc, r) { return acc || (r && r.id === bp.roomId ? r.name : ''); }, '');
      state = res.state;
      try { origNormalize && origNormalize(); } catch (e) { console.error(e); }
      bp.ready = true;
      document.body.classList.add('bp-ready');
      installDom();
      window.renderAll();
      if (!bp.pollingStarted) { bp.pollingStarted = true; bp.pollTimer = setInterval(pollTick, 1700); }
    } catch (e) {
      console.error('bpInit', e);
      const b = q('bpBanner');
      if (b) b.innerHTML = '<span class="bp-tag">Ошибка</span><span class="bp-msg">' + escHtml((e && e.message) || 'Не удалось открыть бой') + ' <a href="/" style="color:#b6a6ff">К залу комнат</a></span>';
      window.toast((e && e.message) || 'Не удалось открыть бой', true);
      if (e && e.status === 401) setTimeout(function () { window.location.href = '/'; }, 600);
    }
  }

  window.bpInit = bpInit;
  installDom();
  bpInit();
})();
