/* ============================================================
   features-master.js — мастер-функционал единого приложения:
   отряд (владелец / уровень / доступ к листу), бестиарий
   (генерация, защиты, типы урона, отношение к героям), фракции
   (известность и видимость по героям), квесты (награда и личная
   информация), лавки (создание/удаление, restock, следующий день),
   события через сервер, пустота (истинное/показываемое заражение),
   сокровищницы (лут-пулы), инициатива в бою.
   Загружается после app.js, auth-lobby.js и features-core.js.
   ============================================================ */
(function () {
  'use strict';

  const DD = window.DndDefense || {
    norm: (d) => Object.assign({ resist: [], immune: [], vulnerable: [], flat: 0 }, d && typeof d === 'object' ? d : {}),
    chips: () => '',
    attitudeBadge: () => '',
  };
  const DMG = (Array.isArray(window.DMG_TYPES) && window.DMG_TYPES.length)
    ? window.DMG_TYPES
    : ['огонь', 'холод', 'электричество', 'кислота', 'яд', 'некротика', 'излучение', 'дробящий', 'колющий', 'рубящий', 'психический', 'силовое поле', 'звук'];

  // Совместимость вёрстки: в app.css первые строки (<link> + <style>) съедают правило :root
  // с CSS-переменными при разборе. Если переменные не определены — подставляем те же значения
  // локальным <style>, чтобы var(--...) работали (модалки, рамки, ползунки, полосы прогресса).
  // Если app.css/unified.css починят — проверка увидит --panel и fallback не добавится.
  (function ensureCssVariables() {
    try {
      const probe = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
      if (probe) return;
      if (document.getElementById('master-css-vars-fallback')) return;
      const st = document.createElement('style');
      st.id = 'master-css-vars-fallback';
      st.textContent = ':root{color-scheme:dark;--bg:#181818;--paper:#1a1a1b;--panel:#1c1c1e;--field:#232325;--line:#56565a;--soft:#303033;--text:#d4d4d6;--bright:#ededef;--muted:#a5a5a9;--accent:#a495f1;--accent-deep:#5d4ad1;--red:#b45b54;--red-hi:#ff9e92;--gold:#e4c26a;--green:#57c26b;--edge:#29292c;--edge2:#38383b;--fieldline:#46464a;--circle:#818186;--wrap:1180px}';
      (document.head || document.documentElement).appendChild(st);
    } catch (_) { /* ignore */ }
  })();

  const asArr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => String(v == null ? '' : v);
  const trimS = (v) => str(v).trim();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  if (UI.lootPool === undefined) UI.lootPool = null;
  if (UI.lootChar === undefined) UI.lootChar = null;

  /* ==================== общие помощники ==================== */

  function ensureMasterState() {
    if (!Array.isArray(state.lootPools)) state.lootPools = [];
    if (!state.loot || typeof state.loot !== 'object') state.loot = { last: null };
    if (state.loot.last === undefined) state.loot.last = null;
    if (!state.shopClock || typeof state.shopClock !== 'object') {
      state.shopClock = { lastRestockAt: Date.now(), intervalHours: 24, autoRestock: true };
    }
    if (!state.events || typeof state.events !== 'object') state.events = { cats: [], list: [], last: null };
    if (!Array.isArray(state.events.cats)) state.events.cats = [];
    if (!Array.isArray(state.events.list)) state.events.list = [];
    if (state.events.last === undefined) state.events.last = null;
  }

  function currentRoomId() {
    try {
      if (window.DndAPI && DndAPI.sync && DndAPI.sync.roomId) return DndAPI.sync.roomId;
      const sess = window.DndAPI && DndAPI.session ? DndAPI.session() : null;
      if (sess && sess.roomId) return sess.roomId;
    } catch (_) { /* ignore */ }
    return (state.session && state.session.roomId) || state.activeRoom || '';
  }

  async function apiCall(path, opts) {
    if (!window.DndAPI || typeof DndAPI.api !== 'function') throw new Error('API-клиент недоступен');
    return DndAPI.api(path, opts || {});
  }

  async function roomPost(suffix, body) {
    const id = currentRoomId();
    if (!id) throw new Error('Комната не выбрана');
    return apiCall('/api/rooms/' + encodeURIComponent(id) + '/' + suffix, { method: 'POST', body: body || {} });
  }

  function applyRes(res) {
    if (!res) return;
    if (window.DndAPI && typeof DndAPI.applyServerResponse === 'function') DndAPI.applyServerResponse(res);
    else if (res.state) { state = repairState(res.state) || state; render(); }
  }

  async function applyOrPull(res) {
    if (res && res.state) { applyRes(res); return; }
    if (res && res.version != null && window.DndAPI && DndAPI.sync) DndAPI.sync.version = res.version;
    const id = currentRoomId();
    if (!id) return;
    const st = await apiCall('/api/rooms/' + encodeURIComponent(id) + '/state');
    if (st && st.state) applyRes(st);
  }

  // Дожидаемся уже идущего сохранения и принудительно отправляем state в БД,
  // прежде чем звать мастер-эндпоинт (чтобы серверный ответ не откатил свежие правки).
  async function flushSave() {
    try {
      const sync = window.DndSync;
      if (!sync || !sync.ready || !window.DndAPI || typeof DndAPI.pushNow !== 'function') return;
      let guard = 0;
      while (sync.pushing && guard++ < 80) await sleep(40);
      await DndAPI.pushNow();
      guard = 0;
      while (sync.pushing && guard++ < 80) await sleep(40);
    } catch (_) { /* сохранение не удалось — серверный вызов сам сообщит об ошибке */ }
  }

  let mBusy = false;
  async function runBusy(btn, fn) {
    if (mBusy) { toast('Дождитесь завершения предыдущего действия…'); return; }
    mBusy = true;
    if (btn) { btn.disabled = true; btn.classList.add('is-busy'); }
    try { await fn(); }
    catch (e) {
      console.error('[master]', e);
      toast('Ошибка: ' + h((e && e.message) || e), 'danger');
    } finally {
      mBusy = false;
      if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('is-busy'); }
    }
  }

  function ownerLabel(c) {
    const oid = c && c.ownerId;
    if (!oid) return 'без владельца';
    let masterId = '';
    try {
      const sess = window.DndAPI && DndAPI.session ? DndAPI.session() : null;
      if (sess && sess.role === 'master') masterId = sess.userId || '';
    } catch (_) { /* ignore */ }
    if (masterId && oid === masterId) return 'мастер (вы)';
    return str(oid).replace(/^u-/, '');
  }

  function defCount(c) {
    const d = DD.norm(c && c.defenses);
    return d.resist.length + d.immune.length + d.vulnerable.length + (d.flat > 0 ? 1 : 0);
  }

  function dmgOptions(selected) {
    const cur = str(selected);
    return '<option value="">— тип —</option>' + DMG.map((t) => `<option value="${h(t)}" ${cur === t ? 'selected' : ''}>${h(t)}</option>`).join('');
  }

  function fmtDateTime(ms) {
    try {
      const d = new Date(Number(ms) || Date.now());
      return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch (_) { return '—'; }
  }

  /* ==================== 1. ОТРЯД ==================== */

  function scrCharsMaster() {
    ensureMasterState();
    const chars = asArr(state.chars);
    const cards = chars.map((c) => {
      const open = c.editAllowed !== false;
      const icon = (c.portrait && c.portrait.icon) || 'user';
      return `<div class="blk ccard" data-act="char-open" data-id="${c.id}" role="button" tabindex="0">
        <div class="ava port">${c.img ? `<img src="${c.img}" alt="">` : ic(icon)}<div class="port-badges"><span class="chip solid">${h(c.cls || 'Класс не указан')} · ${c.level} ур.</span></div></div>
        <div class="body">
          <h3>${h(c.name)}</h3>
          <div class="sub">${h(c.race || 'Вид не указан')}${c.background ? ' · ' + h(c.background) : ''}</div>
          <div class="cstats"><div class="hpwrap"><div class="hplabel"><span>ХП</span><span class="num">${c.hpCur}/${c.hpMax}</span></div>${hpBar(c.hpCur, c.hpMax)}</div><span class="chip">${ic('shield')} ${c.ac}</span></div>
          <div class="cp-chips" style="margin-top:7px;flex-wrap:wrap">
            <span class="chip" title="Владелец персонажа (ownerId)">${ic('user')} ${h(ownerLabel(c))}</span>
            <span class="chip ${open ? 'green' : 'red'}" title="${open ? 'Игрок может редактировать лист' : 'Лист заблокирован для игрока'}">${ic(open ? 'edit' : 'shield')} ${open ? 'лист открыт' : 'лист заблокирован'}</span>
            <span class="chip" title="Защиты и типы урона из листа">${ic('shield')} защит: ${defCount(c)}</span>
          </div>
          <div style="margin-top:8px;display:flex;gap:5px;flex-wrap:wrap">
            <button type="button" class="tbtn sm" data-act="char-open" data-id="${c.id}">${ic('edit')} Лист</button>
            <button type="button" class="tbtn sm primary" data-act="level-up" data-id="${c.id}" title="Повысить уровень на 1: HP, бонус владения, кости хитов (считает сервер)">${ic('spark')} ЛВЛ АП</button>
            <button type="button" class="tbtn sm ${open ? 'on' : ''}" data-act="char-toggle-edit" data-id="${c.id}" title="${open ? 'Запретить игроку редактировать лист' : 'Разрешить игроку редактировать лист'}">${ic(open ? 'ban' : 'check')} ${open ? 'Запретить редактирование' : 'Разрешить редактирование'}</button>
          </div>
        </div>
      </div>`;
    }).join('');

    const hint = `<div class="blk" style="margin-bottom:10px;padding:9px 11px;display:flex;gap:9px;align-items:flex-start;flex-wrap:wrap">
      <span style="flex:1;min-width:260px;color:var(--muted);font-size:10px;line-height:1.55">${ic('spark')} <b style="color:var(--bright)">ЛВЛ АП</b> — сервер повышает герою уровень на 1: растут максимум и текущие ХП, бонус владения и кости хитов; всё попадает в журнал. <b style="color:var(--bright)">Разрешить / Запретить редактирование</b> управляет тем, может ли игрок править лист (характеристики, способности, заклинания). Уровень, опыт и монеты игрок не меняет даже при открытом листе — это проверяет сервер.</span>
      <span class="pill-note">${ic('users')} Героев: ${chars.length}</span><span class="pill-note">${ic('d20')} День игры: ${state.gameDay || 1}</span></div>`;

    return `<section class="sheet">${scrHead('Отряд', 'Персонажи: карточки героев — владелец, доступ к листу, повышение уровня. «Лист» открывает полный лист персонажа со всеми правками мастера.', `<button type="button" class="tbtn primary" data-act="char-new">${ic('plus')} Добавить героя</button>`)}
      ${hint}
      ${chars.length ? `<div class="cards">${cards}</div>` : `<div class="void-box"><b>В отряде пока нет героев</b>Нажмите «Добавить героя» — новый PC появится в отряде, его лист сразу можно заполнить. Игроки увидят героя при входе в комнату.</div>`}
    </section>`;
  }
  SCREENS.chars = scrCharsMaster;

  function doLevelUp(btn) {
    const id = btn.dataset.id;
    const pre = charById(id);
    if (!pre) return toast('Герой не найден.', 'danger');
    if ((pre.level || 1) >= 20) return toast('У героя уже 20 уровень — выше некуда.', 'danger');
    runBusy(btn, async () => {
      await flushSave();
      const before = charById(id);
      if (!before) throw new Error('Герой не найден — возможно, отряд обновился.');
      const old = { level: before.level || 1, hp: before.hpCur, hpMax: before.hpMax, prof: before.prof, dice: `${before.dicenow ?? '—'}/${before.diemax ?? '—'}` };
      const res = await roomPost('level-up', { characterId: id });
      await applyOrPull(res);
      const c = charById(id);
      if (!c) { toast('Уровень повышен, но герой не найден в обновлённом отряде.'); return; }
      const dx = (c.level || 0) - old.level;
      const hpPart = dx > 0
        ? `ХП ${c.hpCur}/${c.hpMax}${c.hpMax !== old.hpMax ? ` (макс. ${old.hpMax} → ${c.hpMax})` : ''}`
        : `ХП ${c.hpCur}/${c.hpMax}`;
      toast(dx > 0
        ? `ЛВЛ АП: ${h(c.name)} — ${old.level} → ${c.level} ур. ${hpPart}, бонус владения ${c.prof >= 0 ? '+' : ''}${c.prof}, кости хитов ${c.dicenow ?? '—'}/${c.diemax ?? '—'}.`
        : `ЛВЛ АП: ${h(c.name)} — уровень не изменился (${c.level}), HP ${c.hpCur}/${c.hpMax}.`);
    });
  }

  function actToggleEdit(btn) {
    const c = charById(btn.dataset.id);
    if (!c) return toast('Герой не найден.', 'danger');
    c.editAllowed = !(c.editAllowed !== false);
    save(); render();
    toast(c.editAllowed
      ? `Редактирование листа «${h(c.name)}» разрешено. Уровень, опыт и монеты игрок всё равно менять не может.`
      : `Редактирование листа «${h(c.name)}» запрещено: игрок сможет менять только инвентарь, заметки и портрет.`);
  }

  function ownerOptions() {
    const seen = new Map();
    let masterId = '';
    try { const sess = window.DndAPI && DndAPI.session ? DndAPI.session() : null; if (sess) masterId = sess.userId || ''; } catch (_) { /* ignore */ }
    asArr(state.chars).forEach((c) => {
      const o = c.ownerId;
      if (o && !seen.has(o)) seen.set(o, ownerLabel(c));
    });
    let out = '<option value="">Мастер (вы) — герой без игрока</option>';
    seen.forEach((label, id) => {
      if (id === masterId) return;
      out += `<option value="${h(id)}">${h(label)}${label !== id ? ' · ' + h(id) : ''}</option>`;
    });
    return out;
  }

  function openCharNew() {
    openModal({
      title: 'Добавить героя', size: 520,
      body: `<form data-master-form="char-new" id="mf-char-new"><div class="form-grid">
        <div class="field full"><span class="lbl">Имя героя</span><input class="inp" name="name" required maxlength="60" placeholder="Например: Ария Ветреная" autofocus></div>
        <div class="field"><span class="lbl">Класс</span><input class="inp" name="className" maxlength="40" placeholder="Плут, воин, волшебник…"></div>
        <div class="field"><span class="lbl">Вид</span><input class="inp" name="race" maxlength="40" placeholder="Полуэльф, дварф…"></div>
        <div class="field full"><span class="lbl">Владелец героя</span><select class="inp" name="ownerId">${ownerOptions()}</select></div>
        <div class="field full"><div class="locked-note">${ic('user')} <span>Если оставить «Мастер (вы)», герой будет числиться за вами (ownerId мастера): лист ведёте вы. Чтобы игрок мог сам править лист и покупать в лавке, выберите владельца из уже известных участников (по их героям). Уровень, HP, способности и снаряжение заполняются в листе после создания.</span></div></div>
      </div></form>`,
      footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button><button type="submit" class="tbtn primary" form="mf-char-new">${ic('plus')} Создать героя</button>`,
    });
  }

  /* ==================== 2. БЕСТИАРИЙ ==================== */

  function ensureBestFields(b) {
    if (!b || typeof b !== 'object') return false;
    let changed = false;
    if (!b.attitude || typeof b.attitude !== 'object' || Array.isArray(b.attitude)) { b.attitude = {}; changed = true; }
    if (!b.defenses || typeof b.defenses !== 'object') { b.defenses = { resist: [], immune: [], vulnerable: [], flat: 0 }; changed = true; }
    else {
      ['resist', 'immune', 'vulnerable'].forEach((k) => { if (!Array.isArray(b.defenses[k])) { b.defenses[k] = []; changed = true; } });
      if (typeof b.defenses.flat !== 'number' || !Number.isFinite(b.defenses.flat)) { b.defenses.flat = Math.max(0, Number(b.defenses.flat) || 0); changed = true; }
    }
    if (!Array.isArray(b.attacks)) { b.attacks = []; changed = true; }
    b.attacks.forEach((a) => { if (a && typeof a === 'object' && typeof a.dmgType !== 'string') { a.dmgType = ''; changed = true; } });
    if (!Array.isArray(b.traits)) { b.traits = []; changed = true; }
    b.traits.forEach((t) => { if (t && typeof t === 'object' && typeof t.dmgType !== 'string') { t.dmgType = ''; changed = true; } });
    return changed;
  }

  function scrBestMaster() {
    ensureMasterState();
    const list = asArr(state.bestiary);
    const cards = list.map((b) => {
      const bd = DD.norm(b.defenses);
      return `<div class="blk ccard" data-act="best-open" data-id="${b.id}" role="button" tabindex="0">
        <div class="ava port">${b.img ? `<img src="${b.img}" alt="">` : ic((b.portrait && b.portrait.icon) || 'skull')}<div class="port-badges"><span class="chip ${b.kind === 'НПС' ? '' : 'red'}">${h(b.kind)}</span><span class="chip solid num">CR ${h(b.cr)}</span></div></div>
        <div class="body"><h3>${h(b.name)}</h3><div class="sub">${h(b.type)} · ${h(b.kind)}</div>
          <div class="cstats"><div class="hpwrap"><div class="hplabel"><span>ХП</span><span class="num">${b.hpCur}/${b.hpMax}</span></div>${hpBar(b.hpCur, b.hpMax)}</div><span class="chip">${ic('shield')} ${b.ac}</span></div>
          <div class="def-badges" style="margin-top:6px">${DD.chips(bd, true)}</div>
          <div style="margin-top:8px;display:flex;gap:5px"><button type="button" class="tbtn sm" style="flex:1" data-act="best-open" data-id="${b.id}">${ic('edit')} Редактировать</button><button type="button" class="tbtn sm" data-act="best-to-combat" data-id="${b.id}" title="Добавить в текущую сцену боя">${ic('swords')}</button></div>
        </div>
      </div>`;
    }).join('');

    return `<section class="sheet">${scrHead('Бестиарий', 'НПС и существа: статы, атаки с типами урона, защиты и отношение к каждому герою. Скрытые карточки не попадают игроку, пока НПС не открыт через фракцию или бой.', `<button type="button" class="tbtn" data-act="gen-npc" data-kind="npc">${ic('spark')} Сгенерировать НПС</button><button type="button" class="tbtn" data-act="gen-npc" data-kind="creature">${ic('skull')} Сгенерировать существо</button><button type="button" class="tbtn primary" data-act="best-new">${ic('plus')} Новая карточка НПС / существа</button>`)}
      <div class="locked-note" style="margin-bottom:10px">${ic('eye')} <span>Игрок увидит карточку только после того, как НПС открыт через фракцию (или попал в бой). Отношение хранится для каждого PC отдельно — игроку сервер отдаёт только отношение к его герою. Защиты и тип урона атак учитываются в бою.</span></div>
      ${list.length ? `<div class="cards">${cards}</div>` : `<div class="void-box"><b>Бестиарий пуст</b>Создайте карточку вручную или сгенерируйте НПС / существо кнопками выше — сервер сам придумает имя, статы, защиты и атаки.</div>`}
    </section>`;
  }
  SCREENS.best = scrBestMaster;

  function actGenNpc(btn) {
    const kind = btn.dataset.kind === 'creature' ? 'creature' : 'npc';
    runBusy(btn, async () => {
      await flushSave();
      const res = await roomPost('generate-npc', { kind });
      const npc = res && res.npc;
      await applyOrPull(res);
      const nm = npc && (npc.name || npc.title);
      if (nm) toast(kind === 'npc' ? `НПС «${h(nm)}» добавлен в бестиарий.` : `Существо «${h(nm)}» добавлено в бестиарий.`);
      else toast(kind === 'npc' ? 'Новый НПС добавлен в бестиарий.' : 'Новое существо добавлено в бестиарий.');
    });
  }

  function createBest() {
    const b = {
      id: uid('b'), name: 'Новая карточка', kind: 'Существо', type: 'Нежить', cr: '1',
      hpMax: 10, hpCur: 10, ac: 12, speed: 30, portrait: { icon: 'ghost' }, img: null,
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      attacks: [{ name: 'Атака', bonus: '+3', dmg: '1d6+1', dmgType: '' }],
      traits: [], fullDesc: '', publicDesc: '',
      attitude: {}, defenses: { resist: [], immune: [], vulnerable: [], flat: 0 },
    };
    state.bestiary.push(b);
    save();
    openBest(b.id, true);
    toast('Карточка создана и открыта для редактирования.');
  }

  function bestDefensesHTML(b) {
    const d = DD.norm(b.defenses);
    const field = (key, label, val, ph) => `<label class="field"><span class="lbl">${label}</span><input class="inp" data-best-def="${key}" data-id="${b.id}" value="${h(val)}" placeholder="${ph}" autocomplete="off"></label>`;
    return `<div class="blk" data-best-defs style="padding:9px;margin:0 0 10px">
      <span class="lbl" style="margin-bottom:6px">${ic('shield')} Защиты и типы урона</span>
      <div class="def-chips" data-best-defchips style="margin-bottom:8px">${DD.chips(d, true)}</div>
      <div class="def-grid">
        ${field('resist', 'Сопротивления (урон ×½)', d.resist.join(', '), 'например: огонь, холод')}
        ${field('immune', 'Иммунитеты (урона нет)', d.immune.join(', '), 'например: яд, некротика')}
        ${field('vulnerable', 'Уязвимости (урон ×2)', d.vulnerable.join(', '), 'например: излучение')}
        <label class="field"><span class="lbl">Плоский срез урона (−N)</span><input class="inp" type="number" min="0" step="1" data-best-def="flat" data-id="${b.id}" value="${d.flat}"></label>
      </div>
      <div class="muted" style="font-size:9px;margin-top:5px">Типы: ${DMG.join(' · ')}. Вводите через запятую. Порядок расчёта: иммунитет → сопротивление/уязвимость → плоский срез. Применяется к ручному урону и атакам в бою.</div>
    </div>`;
  }

  function bestAttitudeHTML(b) {
    const chars = asArr(state.chars);
    const att = (b.attitude && typeof b.attitude === 'object') ? b.attitude : {};
    const rows = chars.map((c) => {
      let v = Number(att[c.id]);
      if (!Number.isFinite(v)) v = 0;
      v = clamp(Math.round(v), -100, 100);
      return `<div class="att-row" data-att-row="${c.id}">
        ${ava((c.portrait && c.portrait.icon) || 'user', '', c.img)}
        <span class="att-name" title="${h(c.name)}">${h(c.name)}</span>
        <input type="range" min="-100" max="100" step="1" value="${v}" data-best-att="${c.id}" data-id="${b.id}" aria-label="Отношение к ${h(c.name)}">
        <span class="att-val num" data-att-val="${c.id}">${v > 0 ? '+' : ''}${v}</span>
        <span data-att-badge="${c.id}">${DD.attitudeBadge(v)}</span>
      </div>`;
    }).join('');
    return `<div class="blk" data-best-atts style="padding:9px;margin:0 0 10px">
      <span class="lbl" style="margin-bottom:4px">${ic('users')} Отношение НПС к игрокам</span>
      <div class="muted" style="font-size:9.5px;margin-bottom:6px">−100 — враждебен, 0 — нейтрален, +100 — предан. Значение хранится для каждого героя отдельно; игрок видит только отношение к своему персонажу (его подставит сервер).</div>
      ${rows || '<div class="q-empty">В отряде нет героев — отношение задавать некому.</div>'}
    </div>`;
  }

  bestAtkRows = function (b) {
    ensureBestFields(b);
    return asArr(b.attacks).map((a, i) => `<tr><td><input data-bind="best.${b.id}.attacks.${i}.name" value="${h(a.name)}"></td><td><input data-bind="best.${b.id}.attacks.${i}.bonus" value="${h(a.bonus)}"></td><td><input data-bind="best.${b.id}.attacks.${i}.dmg" value="${h(a.dmg)}"></td><td><select data-bind="best.${b.id}.attacks.${i}.dmgType" title="Тип урона: учитывается при атаке по защитам цели" style="width:100%;min-width:84px;height:24px;padding:2px 4px;border:1px solid var(--soft);border-radius:3px;background:var(--field);color:var(--bright);font-size:9.5px">${dmgOptions(a.dmgType)}</select></td><td class="del"><button type="button" data-act="batk-del" data-id="${b.id}" data-i="${i}" title="Удалить атаку">×</button></td></tr>`).join('');
  };

  bestTabBody = function (b) {
    ensureBestFields(b);
    const abil = AB.map((a) => `<div class="babil"><label>${a.n.slice(0, 3)}</label><input type="number" min="1" max="30" data-type="num" data-bind="best.${b.id}.abilities.${a.id}" value="${b.abilities[a.id]}"><div class="mod" data-bmod="${a.id}">${fm(mod(b.abilities[a.id]))}</div></div>`).join('');
    return `<div class="bstat-grid">
      <div class="field"><span class="lbl">Тип</span><input class="inp" data-bind="best.${b.id}.type" value="${h(b.type)}"></div>
      <div class="field"><span class="lbl">Скорость, фт</span><input class="inp" type="number" min="0" step="5" data-type="num" data-bind="best.${b.id}.speed" value="${b.speed}"></div>
      <div class="field"><span class="lbl">КД</span><input class="inp" type="number" min="1" data-type="num" data-bind="best.${b.id}.ac" value="${b.ac}"></div>
      <div class="field"><span class="lbl">ХП сейчас</span><input class="inp" type="number" min="0" data-type="num" data-bind="best.${b.id}.hpCur" value="${b.hpCur}"></div>
      <div class="field"><span class="lbl">ХП макс</span><input class="inp" type="number" min="1" data-type="num" data-bind="best.${b.id}.hpMax" value="${b.hpMax}"></div></div>
      <span class="lbl" style="margin-bottom:5px">Характеристики</span><div class="babil-grid">${abil}</div>
      <span class="lbl" style="margin-bottom:5px">Атаки</span>
      <div class="tbl-scroll"><table class="tbl weapons"><thead><tr><th>Название</th><th>Бонус</th><th>Урон</th><th>Тип урона</th><th></th></tr></thead><tbody id="batk-list">${bestAtkRows(b)}</tbody></table></div>
      <button type="button" class="tbtn sm" data-act="batk-add" data-id="${b.id}" style="margin:6px 0 12px">${ic('plus')} Атака</button>
      <span class="lbl" style="margin-bottom:5px">Способности и умения · стоимость и заряды</span>
      <div class="tbl-scroll"><table class="tbl"><thead><tr><th style="width:24%">Название</th><th>Описание</th><th style="width:90px">Стоимость</th><th style="width:52px">Заряды</th><th style="width:24px"></th></tr></thead><tbody id="btrait-list">${bestTraitRows(b)}</tbody></table></div>
      <button type="button" class="tbtn sm" data-act="btrait-add" data-id="${b.id}" style="margin:6px 0 12px">${ic('plus')} Способность</button>
      <div class="field" style="margin-bottom:10px"><span class="lbl">Тайны и заметки мастера · не видны игрокам</span><textarea data-bind="best.${b.id}.fullDesc" spellcheck="false">${h(b.fullDesc)}</textarea></div>
      <div class="field"><span class="lbl">Описание для игроков</span><textarea data-bind="best.${b.id}.publicDesc" spellcheck="false">${h(b.publicDesc)}</textarea></div>
      ${bestDefensesHTML(b)}
      ${bestAttitudeHTML(b)}`;
  };

  openBest = function (id, isNew) {
    const b = bestById(id);
    if (!b) return;
    if (ensureBestFields(b)) save();
    UI.bestId = id;
    const icons = ['ghost', 'wolf', 'skull', 'witch', 'feather', 'mug', 'staff', 'sword'];
    const iconNames = { ghost: 'Призрак', wolf: 'Волк', skull: 'Череп', witch: 'Ведьма', feather: 'Перо', mug: 'Кружка', staff: 'Посох', sword: 'Клинок' };
    openModal({
      title: isNew ? 'Новая карточка — редактирование' : 'Редактирование: ' + b.name, size: 900,
      body: `<div class="best-grid"><div class="best-left">
        <span class="ava" id="best-sigil" style="width:100%;aspect-ratio:1">${b.img ? `<img src="${b.img}" alt="">` : ic(b.portrait.icon)}</span>
        <div style="display:flex;gap:8px;align-items:center">${imgPick('best.' + b.id, b.img, 64)}<span class="muted" style="font-size:10px">Картинка моба / НПС.<br>Клик по рамке — загрузить.</span></div>
        <div class="field"><span class="lbl">Сигил (если нет картинки)</span><select class="inp" data-bind="best.${b.id}.portrait.icon">${icons.map((i) => `<option value="${i}" ${b.portrait.icon === i ? 'selected' : ''}>${iconNames[i]}</option>`).join('')}</select></div>
        <div class="field"><span class="lbl">Кто это</span><select class="inp" data-bind="best.${b.id}.kind"><option ${b.kind === 'Существо' ? 'selected' : ''}>Существо</option><option ${b.kind === 'НПС' ? 'selected' : ''}>НПС</option></select></div>
        <div class="field"><span class="lbl">Опасность (CR)</span><input class="inp num" data-bind="best.${b.id}.cr" value="${h(b.cr)}"></div>
        <div class="locked-note" style="margin-top:2px">${ic('eye')} <span>Защиты, отношение и типы урона сохраняются сразу вместе с остальными правками карточки.</span></div>
      </div>
      <div style="min-width:0"><input class="q-title" data-bind="best.${b.id}.name" value="${h(b.name)}" ${isNew ? 'autofocus' : ''}>
        <div id="best-tabbody">${bestTabBody(b)}</div></div></div>`,
      footer: `<button type="button" class="tbtn" data-act="best-to-combat" data-id="${b.id}">${ic('swords')} В текущую сцену</button><span class="muted" style="font-size:10px">Правки сохраняются сразу</span><button type="button" class="tbtn primary" data-act="modal-close">${ic('check')} Готово</button>`,
    });
  };

  /* ==================== 3. ФРАКЦИИ ==================== */

  function facShortName(name) {
    return str(name).split(' ')[0] || str(name);
  }

  function scrFactionsMaster() {
    ensureMasterState();
    const factions = asArr(state.factions);
    factions.forEach((f) => {
      f.visibleTo = asArr(f.visibleTo);
      f.members = asArr(f.members);
      f.members.forEach((m) => { m.players = asArr(m.players); });
    });
    let f = facById(UI.facId) || factions[0] || null;
    if (f) UI.facId = f.id;
    const chars = asArr(state.chars);

    const list = factions.map((x) => {
      const vis = asArr(x.visibleTo);
      const cls = x.known ? 'on' : (vis.length ? 'amber' : 'red');
      const label = x.known ? 'известна всем' : (vis.length ? 'только избранным' : 'скрыта');
      const names = vis.map((id) => facShortName((charById(id) || {}).name || id)).join(', ');
      return `<button type="button" class="fac-item ${f && x.id === f.id ? 'on' : ''}" data-act="fac-select" data-id="${x.id}" title="${x.known ? 'Фракция известна всем игрокам' : (vis.length ? 'Фракция известна только: ' + h(names) : 'Фракция скрыта от игроков')}">${x.img ? ava('', 'fac-ava', x.img) : ava('flag', 'fac-ava')}<b>${h(x.name)}</b><span class="chip ${cls}">${ic(x.known ? 'eye' : (vis.length ? 'eye-off' : 'ban'))} ${label}</span></button>`;
    }).join('');

    let membersHTML = '';
    let visHTML = '';
    let infoHTML = '';
    let candidatesHTML = '';

    if (f) {
      const known = !!f.known;
      const vis = asArr(f.visibleTo);
      const members = asArr(f.members);

      membersHTML = members.map((m) => {
        const b = bestById(m.npc);
        if (!b) return '';
        const pls = asArr(m.players);
        const att = (b.attitude && typeof b.attitude === 'object') ? b.attitude : {};
        const playerChips = chars.map((c) => {
          const on = pls.includes(c.id);
          return `<button type="button" class="pchar-chip ${on ? 'on' : ''}" data-act="fac-mem-player" data-fac="${f.id}" data-npc="${m.npc}" data-char="${c.id}" title="${on ? 'НПС виден герою' : 'НПС скрыт от героя'}: ${h(c.name)}">${h(facShortName(c.name))}${on ? ' ✓' : ''}</button>`;
        }).join('');
        const attBadges = chars.map((c) => {
          let v = Number(att[c.id]);
          if (!Number.isFinite(v)) v = 0;
          v = clamp(Math.round(v), -100, 100);
          return `<span class="charbadge" title="Отношение к ${h(c.name)}: ${v}">${h(facShortName(c.name))} ${DD.attitudeBadge(v)}</span>`;
        }).join('');
        return `<div class="mem-row" style="flex-wrap:wrap" data-fac-member="${m.npc}">
          ${ava((b.portrait && b.portrait.icon) || 'skull', '', b.img)}
          <div class="mn"><b>${h(b.name)}</b><span>${h(b.type)} · CR ${h(b.cr)} · ${h(b.kind)}</span></div>
          <button type="button" class="tbtn sm eye-btn ${m.open ? 'on' : ''}" data-act="fac-member-eye" data-fac="${f.id}" data-npc="${m.npc}" title="${m.open ? 'НПС открыт всем игрокам — нажмите, чтобы скрыть' : 'НПС скрыт от всех, кроме отмеченных героев — нажмите, чтобы открыть всем'}">${ic(m.open ? 'eye' : 'eye-off')} всем</button>
          <button type="button" class="tbtn sm danger" data-act="fac-member-del" data-fac="${f.id}" data-npc="${m.npc}" title="Убрать НПС из фракции">${ic('trash')}</button>
          <div class="vis-row" style="flex-basis:100%"><span class="vlabel">Виден героям:</span>${playerChips || '<span class="muted" style="font-size:9px">героев нет</span>'}<span class="muted" style="font-size:9px;margin-left:auto">${m.open ? 'открыт всем' : (pls.length ? 'только отмеченным' : 'скрыт от всех')}</span></div>
          <div class="vis-row" style="flex-basis:100%"><span class="vlabel">Отношение:</span>${attBadges || '<span class="muted" style="font-size:9px">героев нет</span>'}<button type="button" class="tbtn sm" data-act="best-open" data-id="${m.npc}" style="margin-left:auto;padding:2px 6px;font-size:9px" title="Открыть карточку НПС и изменить отношение">${ic('edit')} отношение</button></div>
        </div>`;
      }).join('');
      if (!members.length) membersHTML = '<div class="q-empty">Во фракции пока никого нет — добавьте НПС из бестиария ниже.</div>';

      const visChips = chars.map((c) => {
        const on = vis.includes(c.id);
        return `<button type="button" class="pchar-chip ${on ? 'on' : ''}" data-act="fac-vis-player" data-fac="${f.id}" data-char="${c.id}" title="${on ? 'Фракция известна этому герою' : 'Фракция скрыта от этого героя'}: ${h(c.name)}">${h(facShortName(c.name))}${on ? ' ✓' : ''}</button>`;
      }).join('');

      visHTML = `<div class="blk" style="padding:9px;margin-bottom:9px" data-fac-vis>
        <span class="lbl" style="margin-bottom:5px">${ic('eye')} Кому известна фракция</span>
        <label class="switch"><input type="checkbox" data-type="bool" data-bind="factions.${f.id}.known" ${known ? 'checked' : ''}><i></i><b>Открыть фракцию для игроков (известна всем)</b></label>
        <div class="vis-row" style="margin:6px 0 0"><span class="vlabel">Или только выбранным героям:</span>${visChips || '<span class="muted" style="font-size:9px">героев нет</span>'}</div>
        <div class="locked-note" style="margin-top:7px">${ic('shield')} <span>${known
          ? 'Сейчас фракция <b>известна всем игрокам</b>. Персональные отметки сохраняются и сработают, если снять общую известность.'
          : (vis.length
            ? 'Фракция <b>скрыта от всех, кроме отмеченных героев</b> — остальные игроки её не увидят, сервер вырежет её из их state.'
            : 'Фракция <b>скрыта от игроков</b>: не попадёт в их state, пока вы не откроете её всем или выбранным героям.')}</span></div>
      </div>`;

      const candidates = asArr(state.bestiary).filter((b) => !members.some((m) => m.npc === b.id));
      candidatesHTML = `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><select class="inp" id="facAddSel" style="flex:1;min-width:160px">${candidates.map((b) => `<option value="${b.id}">${h(b.name)} · ${h(b.kind)}</option>`).join('') || '<option value="">Все НПС уже во фракции</option>'}</select><button type="button" class="tbtn" data-act="fac-add" data-fac="${f.id}">${ic('plus')} Добавить НПС</button></div>`;

      infoHTML = `<div style="padding:9px;display:flex;flex-direction:column;gap:9px">
        <div style="display:flex;gap:9px;align-items:flex-start">${imgPick('factions.' + f.id, f.img, 72)}<div class="field" style="flex:1"><span class="lbl">Эмблема фракции</span><span class="muted" style="font-size:10px">Клик по рамке — загрузить картинку.</span></div></div>
        <div class="field"><span class="lbl">Название</span><input class="inp" data-bind="factions.${f.id}.name" value="${h(f.name)}"></div>
        <div class="q-two"><div class="field"><span class="lbl">Страна</span><input class="inp" data-bind="factions.${f.id}.country" value="${h(f.country)}"></div>
        <div class="field"><span class="lbl">Город</span><input class="inp" data-bind="factions.${f.id}.city" value="${h(f.city)}"></div></div>
        <div class="field"><span class="lbl">Цели · только мастер</span><textarea data-bind="factions.${f.id}.goals" spellcheck="false">${h(f.goals)}</textarea></div>
        <div class="field"><span class="lbl">Информация · видят игроки, если фракция им известна</span><textarea data-bind="factions.${f.id}.info" spellcheck="false">${h(f.info)}</textarea></div>
      </div>`;
    }

    return `<section class="sheet">${scrHead('Фракции', 'Слева — перечень фракций с известностью, в центре — НПС фракции, их видимость и отношение к героям. Скрытая фракция или НПС не попадают игроку: сервер вырезает их из state.', `<button type="button" class="tbtn primary" data-act="fac-create">${ic('plus')} Создать фракцию</button>`)}
      <div class="fac-grid">
        <div class="blk" style="padding:0"><div class="blk-head">${ic('flag')}<b>Перечень фракций</b><span class="count">${factions.length}</span></div>
          <div style="padding:6px">${list || '<div class="q-empty">Фракций пока нет.</div>'}</div>
          <div class="q-list-foot"><button type="button" class="tbtn wide" data-act="fac-create">${ic('plus')} Создать фракцию</button></div>
          <div style="padding:0 9px 9px"><div class="locked-note" style="margin:0">${ic('eye-off')} <span>Скрытые фракции и скрытые НПС игроки не видят. Видимость: «известна всем» / только отмеченным героям; НПС — «всем» или отмеченным героям.</span></div></div>
        </div>
        <div class="blk" style="padding:0">
          <div class="blk-head">${ic('users')}<b>${f ? h(f.name) : 'Фракция не выбрана'}</b>${f ? `<span class="chip ${f.known ? 'on' : (asArr(f.visibleTo).length ? 'amber' : 'red')}" style="margin-left:auto">${f.known ? 'известна всем' : (asArr(f.visibleTo).length ? 'только избранным' : 'скрыта')}</span>` : ''}</div>
          ${f ? `<div style="padding:9px;display:flex;flex-direction:column;gap:9px">
            ${visHTML}
            <div><span class="lbl" style="margin-bottom:5px">НПС во фракции · видимость и отношение</span>${membersHTML}</div>
            ${candidatesHTML}
            <div class="locked-note" style="margin:0">${ic('eye-off')} <span>НПС с кнопкой «всем» (глаз) виден всем игрокам. Иначе — только отмеченным героям. Отношение к героям меняется в карточке НПС (кнопка «отношение»).</span></div>
          </div>` : '<div class="void-box" style="margin:9px"><b>Фракция не выбрана</b>Создайте фракцию или выберите из списка слева.</div>'}
        </div>
        <div class="blk" style="padding:0"><div class="blk-head">${ic('pin')}<b>Информация о фракции</b></div>
          ${f ? infoHTML : '<div class="void-box" style="margin:9px">Нет данных.</div>'}
        </div>
      </div></section>`;
  }
  SCREENS.factions = scrFactionsMaster;

  openFactionForm = function () {
    UI.tmp.faction = null;
    const bests = asArr(state.bestiary);
    openModal({
      title: 'Создание фракции', size: 640,
      body: `<form data-form="faction" id="form-faction-master"><div class="form-grid">
        <div class="field full"><span class="lbl">Название фракции</span><input class="inp" name="name" required maxlength="70" placeholder="Например: Орден Святой Агнессы" autofocus></div>
        <div class="field"><span class="lbl">Страна обитания</span><input class="inp" name="country" maxlength="40" value="Вестмарш"></div>
        <div class="field"><span class="lbl">Город обитания</span><input class="inp" name="city" maxlength="40" placeholder="Ольховый Дол"></div>
        <div class="field full"><span class="lbl">Информация · видят игроки, если открыта</span><textarea name="info" rows="3" placeholder="Что известно об этой фракции в мире…"></textarea></div>
        <div class="field full"><span class="lbl">Цели · только мастер</span><textarea name="goals" rows="2" placeholder="Чего фракция добивается на самом деле…"></textarea></div>
        <div class="field full"><span class="lbl">Эмблема фракции</span>${tmpPick('faction', 72)}</div>
        <div class="field full"><span class="lbl">Члены фракции · добавить НПС</span>${bests.length ? `<div class="char-pick">${bests.map((b) => `<label>${ava((b.portrait && b.portrait.icon) || 'skull', '', b.img)}<input type="checkbox" name="member" value="${b.id}"><span>${h(b.name)}</span></label>`).join('')}</div>` : '<div class="q-empty">В бестиарии пока нет НПС — создайте карточки в бестиарии, затем добавьте их во фракцию.</div>'}</div>
        <div class="field full"><label class="switch"><input type="checkbox" name="known"><i></i><b>Открытая для игроков фракция (известна всем)</b></label></div>
        <div class="field full"><div class="locked-note">${ic('eye')} <span>Новые участники по умолчанию <b>скрыты от игроков</b>. Известность фракции и видимость каждому герою настраиваются на экране фракций. Скрытые данные сервер не отдаёт игрокам.</span></div></div>
      </div></form>`,
      footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button><button type="submit" class="tbtn primary" form="form-faction-master">${ic('plus')} Создать фракцию</button>`,
    });
  };

  function actFacMemPlayer(btn) {
    const f = facById(btn.dataset.fac);
    const m = f && asArr(f.members).find((x) => x.npc === btn.dataset.npc);
    if (!f || !m) return;
    m.players = asArr(m.players);
    const cid = btn.dataset.char;
    const c = charById(cid);
    const nm = c ? c.name : cid;
    const on = m.players.includes(cid);
    if (on) m.players = m.players.filter((x) => x !== cid); else m.players.push(cid);
    save(); render();
    const bname = (bestById(m.npc) || {}).name || 'НПС';
    if (on) toast(`НПС «${h(bname)}» скрыт от героя ${h(nm)}.${m.open ? ' (Но он открыт всем — снимите «всем», чтобы скрыть.)' : ''}`);
    else toast(`НПС «${h(bname)}» теперь виден герою ${h(nm)}${m.open ? ' (и всем остальным — он открыт всем)' : ' (только ему)'}.`);
  }

  function actFacVisPlayer(btn) {
    const f = facById(btn.dataset.fac);
    if (!f) return;
    f.visibleTo = asArr(f.visibleTo);
    const cid = btn.dataset.char;
    const c = charById(cid);
    const nm = c ? c.name : cid;
    const on = f.visibleTo.includes(cid);
    if (on) f.visibleTo = f.visibleTo.filter((x) => x !== cid); else f.visibleTo.push(cid);
    save(); render();
    if (f.known) toast(`Отметка для ${h(nm)} сохранена. Фракция сейчас открыта всем; снимите «Открыть фракцию», чтобы скрыть её от остальных.`);
    else if (on) toast(`Фракция больше не видна герою ${h(nm)}.`);
    else toast(`Фракция теперь известна только отмеченным героям (в т.ч. ${h(nm)}).`);
  }

  function actFacAdd(btn) {
    const f = facById(btn.dataset.fac);
    const sel = document.getElementById('facAddSel');
    if (!f || !sel || !sel.value) return;
    f.members = asArr(f.members);
    if (f.members.some((m) => m.npc === sel.value)) return;
    f.members.push({ npc: sel.value, open: false, players: [] });
    const b = bestById(sel.value);
    save(); render();
    toast(`НПС «${h((b && b.name) || '')}» добавлен во фракцию и скрыт от игроков. Отметьте героев, кому он виден, или откройте его всем.`);
  }

  /* ==================== 4. КВЕСТЫ ==================== */

  function ensureQuestFields(q) {
    if (!q) return;
    if (q.reward == null) q.reward = '';
    if (!q.charInfo || typeof q.charInfo !== 'object' || Array.isArray(q.charInfo)) q.charInfo = {};
    Object.keys(q.charInfo).forEach((k) => { if (typeof q.charInfo[k] !== 'string') q.charInfo[k] = str(q.charInfo[k]); });
    if (!Array.isArray(q.charIds)) q.charIds = [];
    if (typeof q.secretHidden !== 'boolean') q.secretHidden = q.secretHidden !== false;
  }

  questNotesHTML = function (q) {
    if (!q) return `<div class="blk-head">${ic('book')}<b>Описание квеста</b></div><div class="q-notes"><div class="q-empty">Выберите квест.</div></div>`;
    ensureQuestFields(q);
    const chars = asArr(state.chars);
    const charFields = chars.map((c) => {
      const personalNote = q.scope === 'personal' ? (q.charIds.includes(c.id) ? '' : ' · квест этому герою не выдан') : '';
      return `<div class="field"><span class="lbl">Личная информация для ${h(c.name)} <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">· видна только этому игроку${personalNote}</span></span><textarea data-bind="quests.${q.id}.charInfo.${c.id}" spellcheck="false" placeholder="Что знает или чувствует именно ${h(facShortName(c.name))}…">${h(q.charInfo[c.id] || '')}</textarea></div>`;
    }).join('');
    return `<div class="blk-head">${ic('book')}<b>Описание квеста</b></div>
    <div class="q-notes">
      <div class="field"><span class="lbl">Открытое для игроков</span><textarea data-bind="quests.${q.id}.publicDesc" spellcheck="false">${h(q.publicDesc)}</textarea></div>
      <div class="field"><span class="lbl">Скрытое от игроков · заметки мастера</span><textarea data-bind="quests.${q.id}.secretDesc" spellcheck="false" style="min-height:140px">${h(q.secretDesc)}</textarea></div>
      <label class="switch" style="position:relative;align-self:flex-start"><input type="checkbox" data-type="bool" data-bind="quests.${q.id}.secretHidden" ${q.secretHidden ? 'checked' : ''} style="position:absolute;left:0;top:0;width:32px;height:17px;opacity:0;margin:0;cursor:pointer;z-index:2"><i></i><b>Скрывать заметки от игроков</b></label>
      <div class="field"><span class="lbl">${ic('coins')} Награда</span><textarea data-bind="quests.${q.id}.reward" spellcheck="false" placeholder="Что получат герои: монеты, предметы, услуги…" style="min-height:54px">${h(q.reward)}</textarea></div>
      <div class="divider-line"></div>
      <div><span class="lbl" style="margin-bottom:2px">${ic('user')} Личная информация · индивидуально для каждого героя</span>
        <div class="muted" style="font-size:9px;margin-bottom:7px">${q.scope === 'personal' ? 'Личный квест: игрок увидит только свою запись (и только если квест ему выдан).' : 'Общий квест: каждый игрок увидит только свою запись; в превью мастера показаны все.'} Сервер вырезает чужие записи из state игрока.</div>
        ${charFields || '<div class="q-empty">В отряде нет героев — личную информацию писать некому.</div>'}
      </div>
      <div><span class="lbl" style="margin-bottom:5px">Глазами игрока</span><div id="q-preview">${questPreviewHTML(q)}</div></div>
    </div>`;
  };

  questPreviewHTML = function (q) {
    if (!q) return '';
    ensureQuestFields(q);
    if (!q.issued) return `<div class="void-box"><b>Квест не выдан</b>Игроки о нём не знают. Нажмите «Выдать квест игрокам».</div>`;
    const chars = asArr(state.chars);
    let info = [];
    if (q.scope === 'personal') {
      info = q.charIds.map((cid) => ({ c: charById(cid), t: q.charInfo[cid] })).filter((x) => x.c && trimS(x.t));
    } else {
      info = chars.map((c) => ({ c, t: q.charInfo[c.id] })).filter((x) => trimS(x.t));
    }
    const infoHTML = info.map((x) => `<div class="qpv-charinfo" style="margin-top:6px;padding:6px 8px;border-left:2px solid #e4c26a;background:rgba(228,194,106,.05);color:#e3d6ad;font-size:10px;line-height:1.5"><b>Личная информация · ${h(x.c.name)}</b><div style="white-space:pre-wrap;margin-top:2px">${h(x.t)}</div></div>`).join('');
    return `<div class="qpv"><h4>${h(q.title)}</h4><div class="where">${h(q.giver)} · ${h(q.country)}, ${h(q.city)}</div><p>${h(q.publicDesc) || 'Открытое описание пока не написано.'}</p>
      ${q.tasks.length ? `<div class="qpv-tasks">${q.tasks.map((t) => `<div class="qpv-task ${t.state}">${ic(t.state === 'done' ? 'check' : t.state === 'failed' ? 'x' : 'spark')}<span>${h(t.text)}</span></div>`).join('')}</div>` : ''}
      ${trimS(q.reward) ? `<div style="margin-top:7px;padding:6px 8px;border:1px dashed #4f456e;border-radius:3px;background:rgba(164,149,241,.05);color:#c9c0fa;font-size:10px;line-height:1.5;white-space:pre-wrap"><b>Награда:</b> ${h(q.reward)}</div>` : ''}
      ${infoHTML}
      ${!q.secretHidden && q.secretDesc ? `<div class="qpv-secret"><b>Заметки мастера · открыты игрокам</b>${h(q.secretDesc)}</div>` : ''}</div>`;
  };

  /* ==================== 5. ЛАВКИ ==================== */

  const SHOP_ICONS = [
    ['box', 'Ящик / товары'], ['coins', 'Монеты / цены'], ['flask', 'Зелья и алхимия'], ['sword', 'Оружие'],
    ['shield', 'Доспехи'], ['scroll', 'Свитки и книги'], ['mug', 'Таверна'], ['staff', 'Магия'], ['feather', 'Диковинки'],
  ];

  function shopIconOptions(selected) {
    const cur = selected || 'box';
    const list = SHOP_ICONS.slice();
    if (!list.some((x) => x[0] === cur)) list.push([cur, cur]);
    return list.map(([id, label]) => `<option value="${h(id)}" ${cur === id ? 'selected' : ''}>${h(label)}</option>`).join('');
  }

  function shopClockLabel() {
    const cl = state.shopClock || {};
    const interval = Math.max(1, Number(cl.intervalHours) || 24);
    const auto = cl.autoRestock !== false;
    const lastAt = Number(cl.lastRestockAt) || 0;
    return {
      auto,
      interval,
      lastAt,
      lastText: lastAt ? fmtDateTime(lastAt) : '—',
      next: auto && lastAt ? fmtDateTime(lastAt + interval * 3600000) : '',
    };
  }

  function shopDayChips() {
    return `<span class="pill-note">${ic('d20')} Игровой день: <b>${state.gameDay || 1}</b></span>`;
  }

  function scrShopMaster() {
    ensureMasterState();
    const shops = asArr(state.shops);
    if (!shops.length) {
      UI.shopTpl = null;
      return `<section class="sheet">${scrHead('Лавка · мастер', 'Лавок пока нет. Создайте первую — покупатели увидят её сразу после сохранения.', `<button type="button" class="tbtn primary" data-act="shop-new">${ic('plus')} Новая лавка</button>`)}
        <div class="void-box"><b>Лавок нет</b>Нажмите «Новая лавка», задайте название и иконку — затем добавьте товары. Игроки увидят лавку в своём разделе «Лавка». Авторесток каждые 24 ч работает и для пустой лавки.</div>
        <div style="margin-top:9px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">${shopDayChips()}<span class="muted" style="font-size:10px">${ic('reset')} Авторесток: каждые 24 ч (сервер восстанавливает наличие до total).</span></div>
      </section>`;
    }
    let s = shopById(UI.shopTpl) || shops[0];
    UI.shopTpl = s.id;
    s.items = asArr(s.items);
    const cl = shopClockLabel();

    const tpls = shops.map((t) => `<button type="button" class="tpl ${t.id === s.id ? 'on' : ''}" data-act="shop-tpl" data-id="${t.id}">${ava(t.icon || 'box')}<span class="tname">${h(t.name)}</span><span class="tcount">${asArr(t.items).length}</span></button>`).join('');

    return `<section class="sheet">${scrHead('Лавка · мастер', 'Слева — список лавок. Для выбранной: описание, агрегат наличия, товары и цены. Покупки игроков сразу уменьшают сток; авторесток и «Следующий игровой день» восстанавливают его через сервер.', `<span style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap">${shopDayChips()}<button type="button" class="tbtn primary" data-act="shop-new">${ic('plus')} Новая лавка</button></span>`)}
      <div class="shop-grid">
        <div class="blk" style="padding:0">
          <div class="blk-head">${ic('box')}<b>Лавки</b><span class="count">${shops.length}</span></div>
          <div class="tpl-list">${tpls}</div>
          <div class="q-list-foot"><button type="button" class="tbtn wide" data-act="shop-new">${ic('plus')} Новая лавка</button></div>
          <div style="padding:0 9px 9px"><div class="locked-note" style="margin:0">${ic('reset')} <span>${cl.auto ? `<b>Авторесток каждые ${cl.interval} ч</b> — сервер сам восстанавливает наличие до total, если с последнего рестока (${h(cl.lastText)}) прошло ${cl.interval} ч${cl.next ? `; следующий — после ${h(cl.next)}` : ''}.` : '<b>Авторесток выключен</b> — сток восстанавливается только вручную кнопкой «Следующий игровой день».'}</span></div></div>
        </div>

        <div class="blk" style="padding:0">
          <div class="pool-head" style="align-items:flex-start;flex-wrap:wrap">
            <span id="shop-ava">${ava(s.icon || 'box')}</span>
            <div style="flex:1;min-width:180px">
              <input class="inp" data-shop-field="name" data-id="${s.id}" value="${h(s.name)}" placeholder="Название лавки" maxlength="60" title="Название лавки" style="font-size:14px;font-weight:700;color:var(--bright);border-color:transparent;background:transparent;padding-left:0;height:28px">
              <div class="agg" id="pool-agg">${shopAgg(s)}</div>
            </div>
            <span class="pill-note" style="margin-left:auto">${ic('d20')} День ${state.gameDay || 1}</span>
          </div>
          <div style="padding:8px 9px;display:flex;flex-direction:column;gap:8px">
            <textarea class="inp" data-shop-field="description" data-id="${s.id}" rows="2" placeholder="Описание лавки для игроков: чем торгуют, где находится…" style="min-height:52px">${h(s.description || '')}</textarea>
            <div style="display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap">
              <label class="field" style="min-width:150px;flex:1;max-width:240px"><span class="lbl">Иконка</span><select class="inp" data-shop-field="icon" data-id="${s.id}">${shopIconOptions(s.icon || 'box')}</select></label>
              <span style="flex:1"></span>
              <button type="button" class="tbtn primary" data-act="item-add">${ic('plus')} Добавить товар</button>
              <button type="button" class="tbtn" data-act="shop-randomize" title="Случайно пересобрать наличие в пределах total (сервер)">${ic('d20')} Пересобрать ассортимент</button>
              <button type="button" class="tbtn" data-act="shop-next-day" title="+1 игровой день: сток восстановлен, пассивная пустота начислена (сервер)">${ic('moon')} Следующий игровой день</button>
              <button type="button" class="tbtn danger" data-act="shop-del" data-id="${s.id}" title="Удалить лавку">${ic('trash')} Удалить лавку</button>
            </div>
            <div class="locked-note" style="margin:0">${ic('shield')} <span>Покупки игроков уменьшают «Доступно» и не могут превысить total. <b>Авторесток каждые ${cl.interval} ч</b> ${cl.auto ? 'включён' : 'выключен'}: сервер сам возвращает наличие до total при обращении к state. «Следующий игровой день» двигает день, восстанавливает сток и начисляет пассивную пустоту героям.</span></div>
          </div>
          <div class="pool-rows" id="pool-rows">${s.items.map((it) => itemRow(s, it)).join('') || '<div class="void-box" style="margin:9px"><b>Пул пуст</b>Нажмите «Добавить товар» — товар появится в лавке и станет доступен игрокам для покупки.</div>'}</div>
        </div>
      </div></section>`;
  }
  SCREENS.shop = scrShopMaster;

  function openShopNew() {
    openModal({
      title: 'Новая лавка', size: 520,
      body: `<form data-master-form="shop-new" id="mf-shop-new"><div class="form-grid">
        <div class="field full"><span class="lbl">Название лавки</span><input class="inp" name="name" required maxlength="60" placeholder="Например: Лавка травника" autofocus></div>
        <div class="field full"><span class="lbl">Иконка</span><select class="inp" name="icon">${shopIconOptions('box')}</select></div>
        <div class="field full"><span class="lbl">Описание для игроков</span><textarea name="description" rows="3" placeholder="Чем торгуют, где находится…"></textarea></div>
        <div class="field full"><div class="locked-note">${ic('coins')} <span>Лавка сразу появится у игроков. Товары добавляются после создания; пустой пул покупок не предложит.</span></div></div>
      </div></form>`,
      footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button><button type="submit" class="tbtn primary" form="mf-shop-new">${ic('plus')} Создать лавку</button>`,
    });
  }

  function applyShopField(el, normalize) {
    const s = shopById(el.dataset.id);
    if (!s) return false;
    const field = el.dataset.shopField;
    if (field === 'name') {
      s.name = str(el.value);
      const tpl = Array.from(document.querySelectorAll('#screen .tpl')).find((b) => b.dataset.id === s.id);
      if (tpl) { const nm = tpl.querySelector('.tname'); if (nm) nm.textContent = s.name; }
      save();
      return true;
    }
    if (field === 'description') { s.description = str(el.value); save(); return true; }
    if (field === 'icon') {
      if (normalize) { s.icon = el.value || 'box'; save(); render(); }
      return true;
    }
    return false;
  }

  function actShopRandomize(btn) {
    const s = shopById(UI.shopTpl);
    if (!s) return toast('Сначала выберите лавку.', 'danger');
    const sid = s.id, sname = s.name;
    runBusy(btn, async () => {
      await flushSave();
      const res = await roomPost('randomize-shop', { shopId: sid });
      await applyOrPull(res);
      toast(`Ассортимент лавки «${h(sname)}» пересобран случайно: наличие в пределах total, цены и товары сохранены.`);
    });
  }

  function actShopNextDay(btn) {
    runBusy(btn, async () => {
      await flushSave();
      const res = await roomPost('next-day', { days: 1 });
      await applyOrPull(res);
      const day = (res && res.gameDay != null) ? res.gameDay : (state.gameDay || '?');
      toast(`Наступил игровой день ${h(day)}: сток лавок восстановлен, пассивная пустота начислена героям.`);
    });
  }

  function actShopDel(btn) {
    const id = btn.dataset.id;
    const s = shopById(id);
    if (!s) return;
    if (btn.dataset.armed) {
      const idx = state.shops.findIndex((x) => x.id === id);
      if (idx < 0) return;
      state.shops.splice(idx, 1);
      UI.shopTpl = state.shops[Math.min(idx, state.shops.length - 1)]?.id || null;
      save(); render();
      toast(`Лавка «${h(s.name)}» удалена.`, 'danger');
      return;
    }
    btn.dataset.armed = '1';
    btn.classList.add('armed');
    const old = btn.innerHTML;
    btn.innerHTML = ic('trash') + ' Точно удалить?';
    setTimeout(() => {
      if (btn.isConnected && btn.dataset.armed) {
        delete btn.dataset.armed;
        btn.classList.remove('armed');
        btn.innerHTML = old;
      }
    }, 2800);
  }

  /* ==================== 6. СОБЫТИЯ (через сервер) ==================== */

  function legacyTriggerEvent(catId) {
    const pool = catId ? state.events.list.filter((e) => e.cat === catId) : state.events.list;
    if (!pool.length) return toast(catId ? 'В этой категории пока нет событий.' : 'Пул событий пуст.');
    const ev = pool[Math.floor(Math.random() * pool.length)];
    state.events.last = { evId: ev.id, mode: catId ? 'cat' : 'random' };
    render(); save();
    const cat = state.events.cats.find((c) => c.id === ev.cat) || state.events.cats[0];
    toast(`Выпало событие: «${h(ev.title)}»${cat ? ' (' + h(cat.name) + ')' : ''}.`);
  }

  let eventBusy = false;
  triggerEvent = function (catId) {
    if (eventBusy) return;
    if (!window.DndAPI || !DndAPI.sync || !DndAPI.sync.ready || !DndAPI.sync.roomId) { legacyTriggerEvent(catId); return; }
    eventBusy = true;
    (async () => {
      try {
        await flushSave();
        const body = {};
        if (catId) body.categoryId = catId;
        const res = await roomPost('event-draw', body);
        await applyOrPull(res);
        const evs = asArr(state.events && state.events.list);
        const last = state.events && state.events.last;
        let ev = null;
        if (res && res.event) {
          const rid2 = res.event.id || res.event.evId;
          ev = evs.find((e) => e.id === rid2) || evs.find((e) => e.title === res.event.title) || res.event;
        }
        if (!ev && last) {
          const lid = last.evId || last.eventId || last.id;
          ev = evs.find((e) => e.id === lid) || null;
        }
        let title = ev && (ev.title || ev.name);
        if (!title && last) title = last.title || null;
        let catName = '';
        if (ev && ev.cat) { const cat = asArr(state.events.cats).find((c) => c.id === ev.cat); catName = cat ? cat.name : ''; }
        toast(title ? `Выпало событие: «${h(title)}»${catName ? ' (' + h(catName) + ')' : ''}.` : 'Событие вытянуто — смотрите «Книгу событий».');
      } catch (e) {
        console.error('[master] event-draw', e);
        toast('Не удалось вытянуть событие: ' + h((e && e.message) || e), 'danger');
      } finally { eventBusy = false; }
    })();
  };

  /* ==================== 7. ПУСТОТА ==================== */

  function ensureVoidEnt(id) {
    const e = voidEnt(id);
    if (typeof e.pct !== 'number' || !Number.isFinite(e.pct)) e.pct = Number(e.pct) || 0;
    e.pct = clamp(Math.round(e.pct), 0, 100);
    if (typeof e.shownPct !== 'number' || !Number.isFinite(e.shownPct)) e.shownPct = e.pct;
    e.shownPct = clamp(Math.round(e.shownPct), 0, 100);
    if (!Array.isArray(e.quests)) e.quests = [];
    return e;
  }

  function voidAssignedHTML(entId) {
    const e = ensureVoidEnt(entId);
    const pool = asArr(state.void && state.void.pool);
    const qs = e.quests.map((id) => pool.find((p) => p.id === id)).filter(Boolean);
    if (!qs.length) return '<div class="void-box" style="padding:10px"><b>Побочки не назначены</b>Игрок не увидит ничего, кроме процента.</div>';
    return qs.map((q) => `<div class="voidq"><b>${h(q.title)}</b><p>${h(q.desc)}</p></div>`).join('');
  }

  function voidPreviewHTML(entId) {
    const e = ensureVoidEnt(entId);
    const src = charById(entId) || bestById(entId) || {};
    const pool = asArr(state.void && state.void.pool);
    const qs = e.quests.map((id) => pool.find((p) => p.id === id)).filter(Boolean);
    return `<div class="pv-quest">${h(src.name || 'Носитель')} · взгляд игрока</div>
      <div class="pv-bar"><i style="width:${e.shownPct}%"></i></div>
      <div class="pv-pct num">${e.shownPct}% заражения</div>
      ${qs.length ? qs.map((q) => `<div class="voidq"><b>${h(q.title)}</b><p>${h(q.desc)}</p></div>`).join('') : '<div class="pv-void">Пустота молчит… пока.</div>'}
      <div class="muted" style="font-size:9px;margin-top:6px">Игрок не видит истинное значение pct — сервер отдаёт ему только shownPct и назначенные побочки.</div>`;
  }

  function refreshVoidPreview(entId) {
    const id = entId || UI.voidEnt;
    if (!id) return;
    const pv = document.getElementById('void-preview');
    if (pv) pv.innerHTML = voidPreviewHTML(id);
    const asg = document.getElementById('void-assigned');
    if (asg) asg.innerHTML = voidAssignedHTML(id);
  }

  function scrVoidMaster() {
    ensureMasterState();
    if (!state.void || typeof state.void !== 'object') state.void = { pool: [], ent: {}, settings: { perDay: 3, castBase: 2, escalation: 2 }, castLog: [], processedCasts: [] };
    state.void.pool = asArr(state.void.pool);
    state.void.ent = (state.void.ent && typeof state.void.ent === 'object') ? state.void.ent : {};
    const chars = asArr(state.chars);
    const bests = asArr(state.bestiary);
    const groups = [
      ['Герои (PC)', chars.map((c) => ({ id: c.id, name: c.name, icon: (c.portrait && c.portrait.icon) || 'user', img: c.img }))],
      ['НПС', bests.filter((b) => b.kind === 'НПС').map((b) => ({ id: b.id, name: b.name, icon: (b.portrait && b.portrait.icon) || 'user', img: b.img }))],
      ['Существа', bests.filter((b) => b.kind !== 'НПС').map((b) => ({ id: b.id, name: b.name, icon: (b.portrait && b.portrait.icon) || 'skull', img: b.img }))],
    ];
    const carriers = [].concat(...groups.map((g) => g[1]));
    let entId = UI.voidEnt;
    if (!carriers.some((x) => x.id === entId)) entId = carriers[0] ? carriers[0].id : null;
    UI.voidEnt = entId;

    const list = groups.map(([g, arr]) => `<div class="q-sec"><div class="q-sec-t">${g}<span>${arr.length}</span></div>${arr.map((x) => {
      const e = ensureVoidEnt(x.id);
      return `<button type="button" class="q-item ${entId === x.id ? 'on' : ''}" data-act="void-ent" data-id="${x.id}"><span class="q-glyph">${x.img ? `<img src="${x.img}" alt="">` : ic(x.icon)}</span><span class="q-info"><b>${h(x.name)}</b><span class="q-tags"><span class="chip red">истина ${e.pct}%</span><span class="chip" data-void-shown-chip="${h(x.id)}">игроку ${e.shownPct}%</span></span></span></button>`;
    }).join('') || '<div class="q-empty">Пусто.</div>'}</div>`).join('');

    const pool = state.void.pool.map((p) => `<div class="task-item"><span class="task-glyph" style="border-color:var(--red);color:var(--red-hi)">${ic('void')}</span>
      <span style="flex:1;min-width:0"><b style="display:block;color:var(--bright);font-size:10.5px">${h(p.title)}</b><span style="color:var(--muted);font-size:9.5px">${h(p.desc)}</span></span>
      <button type="button" class="tbtn sm" data-act="pool-edit" data-id="${p.id}" title="Изменить">${ic('edit')}</button>
      <button type="button" class="tbtn sm danger" data-act="pool-del" data-id="${p.id}" title="Удалить">×</button></div>`).join('');

    const entObj = entId ? (charById(entId) || bestById(entId)) : null;
    let right;
    if (!entId || !entObj) {
      right = `<div class="blk" style="padding:0"><div class="blk-head">${ic('void')}<b>Носитель не выбран</b></div><div class="void-box" style="margin:9px"><b>Некуда начислять заражение</b>В отряде нет героев и в бестиарии нет НПС/существ. Создайте героя или карточку в бестиарии — затем вернитесь сюда.</div></div>`;
    } else {
      const e = ensureVoidEnt(entId);
      const quick = (act, kind, v) => `<button type="button" class="tbtn sm" data-act="${act}" data-ent="${entId}" data-v="${v}">${v}%</button>`;
      right = `<div class="blk" style="padding:0">
        <div class="blk-head">${ic('void')}<b>${h(entObj.name)}</b><span class="chip" style="margin-left:auto">${entObj.kind ? h(entObj.kind) : 'Герой'}</span></div>
        <div style="padding:9px;display:flex;flex-direction:column;gap:10px">
          <div class="locked-note" style="margin:0">${ic('eye')} <span><b>Игрок видит значение shownPct</b> — истинное значение pct ему не отправляется сервером: при отдаче state игроку сервер подменяет pct на shownPct и оставляет только назначенные побочки. Настраивайте «Истинное заражение» (мастер) и «Показывается игроку» раздельно.</span></div>
          <div class="slider-row">
            <div class="lab"><span>${ic('void')} Истинное заражение · мастер</span><output data-void-real-out="${entId}">${e.pct}%</output></div>
            <div class="rng" data-void-rng="real" style="--p:${e.pct}%;--c:var(--red)"><div class="rng-track"></div><div class="rng-fill"></div><div class="rng-thumb"></div><input type="range" min="0" max="100" step="1" value="${e.pct}" data-void-real="${entId}" data-ent="${entId}" aria-label="Истинное заражение (мастер)"></div>
            <div class="cp-chips" style="margin-top:5px">${[0, 25, 50, 75, 100].map((x) => quick('void-real-set', 'real', x)).join('')}</div>
          </div>
          <div class="slider-row">
            <div class="lab"><span>${ic('eye')} Показывается игроку</span><output data-void-shown-out="${entId}">${e.shownPct}%</output></div>
            <div class="rng" data-void-rng="shown" style="--p:${e.shownPct}%;--c:var(--accent)"><div class="rng-track"></div><div class="rng-fill"></div><div class="rng-thumb"></div><input type="range" min="0" max="100" step="1" value="${e.shownPct}" data-void-shown="${entId}" data-ent="${entId}" aria-label="Заражение, показываемое игроку"></div>
            <div class="cp-chips" style="margin-top:5px">${[0, 25, 50, 75, 100].map((x) => quick('void-shown-set', 'shown', x)).join('')}</div>
          </div>
          <div><span class="lbl" style="margin-bottom:4px">Назначенные побочки</span><div id="void-assigned">${voidAssignedHTML(entId)}</div></div>
          <div><span class="lbl" style="margin-bottom:5px">Назначить побочки из пула</span><div style="display:flex;flex-wrap:wrap;gap:3px 12px">${state.void.pool.map((p) => `<label class="prof-item"><input type="checkbox" data-voidquest="${p.id}" data-ent="${entId}" ${e.quests.includes(p.id) ? 'checked' : ''}>${h(p.title)}</label>`).join('') || '<span class="muted" style="font-size:10px">Пул пуст — добавьте побочки слева.</span>'}</div></div>
          <div><span class="lbl" style="margin-bottom:5px">${ic('eye')} Глазами игрока</span><div class="blk" id="void-preview" style="padding:9px;background:var(--field)">${voidPreviewHTML(entId)}</div></div>
        </div>
      </div>`;
    }

    return `<section class="sheet">${scrHead('Пустота', 'Слева — кого редактируем и пул побочек. Справа — два ползунка: истинное заражение (видит только мастер) и значение, которое показывается игроку; ниже — назначенные побочки и предпросмотр «Глазами игрока».', `<button type="button" class="tbtn primary" data-act="pool-add">${ic('plus')} Побочка в пул</button>`)}
      <div class="shop-grid">
        <div class="col">
          <div class="blk" style="padding:0"><div class="blk-head">${ic('users')}<b>Кого редактируем</b><span class="count">${carriers.length}</span></div><div style="padding:6px;max-height:340px;overflow-y:auto">${list}</div></div>
          <div class="blk" style="padding:0;margin-top:10px"><div class="blk-head">${ic('void')}<b>Пул побочек пустоты</b><span class="count">${state.void.pool.length}</span></div><div style="padding:6px">${pool || '<div class="q-empty">Пул пуст.</div>'}</div><div class="q-list-foot"><button type="button" class="tbtn wide" data-act="pool-add">${ic('plus')} Добавить в пул</button></div></div>
        </div>
        ${right}
      </div></section>`;
  }
  SCREENS.void = scrVoidMaster;

  function onVoidSlider(el) {
    const id = el.dataset.ent || el.dataset.voidReal || el.dataset.voidShown || UI.voidEnt;
    if (!id) return;
    const e = ensureVoidEnt(id);
    const isReal = el.hasAttribute('data-void-real');
    const v = clamp(Math.round(Number(el.value) || 0), 0, 100);
    if (isReal) e.pct = v; else e.shownPct = v;
    const out = document.querySelector('[data-void-' + (isReal ? 'real' : 'shown') + '-out]');
    if (out) out.textContent = v + '%';
    const rng = el.closest('.rng');
    if (rng) rng.style.setProperty('--p', v + '%');
    Array.from(document.querySelectorAll('#screen [data-act="void-ent"]')).forEach((b) => {
      if (b.dataset.id !== id) return;
      const chips = b.querySelectorAll('.q-tags .chip');
      if (chips[0]) chips[0].textContent = 'истина ' + e.pct + '%';
      const sc = b.querySelector('[data-void-shown-chip]');
      if (sc) sc.textContent = 'игроку ' + e.shownPct + '%';
    });
    if (!isReal) refreshVoidPreview(id);
    save();
  }

  function actVoidQuick(btn, shown) {
    const id = btn.dataset.ent || UI.voidEnt;
    if (!id) return;
    const e = ensureVoidEnt(id);
    const v = clamp(Math.round(Number(btn.dataset.v) || 0), 0, 100);
    if (shown) e.shownPct = v; else e.pct = v;
    const range = document.querySelector(shown ? '[data-void-shown]' : '[data-void-real]');
    if (range) { range.value = String(v); onVoidSlider(range); }
    else { save(); refreshVoidPreview(id); }
  }

  /* ==================== 8. СОКРОВИЩНИЦЫ / ЛУТ ==================== */

  function lootKindLabel(kind) {
    return kind === 'quest' ? 'Награда за квест' : kind === 'event' ? 'Награда за событие' : 'Сундук';
  }
  function lootKindIcon(kind) {
    return kind === 'quest' ? 'quest' : kind === 'event' ? 'spark' : 'box';
  }

  function coinStr(c) {
    const o = c || {};
    const parts = [];
    const gp = Math.max(0, Math.round(Number(o.gp) || 0));
    const sp = Math.max(0, Math.round(Number(o.sp) || 0));
    const cp = Math.max(0, Math.round(Number(o.cp) || 0));
    if (gp) parts.push(gp + ' зм');
    if (sp) parts.push(sp + ' см');
    if (cp) parts.push(cp + ' мм');
    return parts.join(' · ');
  }

  function lootEntryCoins(e) {
    if (!e || !e.coins || typeof e.coins !== 'object') return null;
    const gp = Math.max(0, Math.round(Number(e.coins.gp) || 0));
    const sp = Math.max(0, Math.round(Number(e.coins.sp) || 0));
    const cp = Math.max(0, Math.round(Number(e.coins.cp) || 0));
    return (gp || sp || cp) ? { gp, sp, cp } : null;
  }

  function lootResultHTML(last) {
    if (!last) {
      return `<div class="blk" style="padding:9px;margin-top:9px" id="loot-result"><div class="blk-head" style="margin:-9px -9px 8px;padding:7px 9px">${ic('d20')}<b>Результат</b></div><div class="muted" style="font-size:10px;line-height:1.5">Розыгрыш ещё не проводился. Нажмите «Бросить пул» — выпавшие награды и монеты появятся здесь.</div></div>`;
    }
    const pool = asArr(state.lootPools).find((p) => p.id === last.poolId);
    const res = asArr(last.results);
    const tot = last.totalCoins || {};
    const coinTotal = coinStr(tot);
    return `<div class="blk" style="padding:9px;margin-top:9px" id="loot-result"><div class="blk-head" style="margin:-9px -9px 8px;padding:7px 9px">${ic('d20')}<b>Результат</b><span class="chip" style="margin-left:auto">${ic('box')} ${h(pool ? pool.name : 'пул удалён')}</span></div>
      ${res.length ? `<div class="loot-result" style="margin-top:0"><ul>${res.map((r) => `<li><b>${h(r.name)}</b> × ${Math.max(1, Math.round(Number(r.qty) || 1))}${lootEntryCoins(r) ? ` <span class="muted">· ${coinStr(lootEntryCoins(r))}</span>` : ''}</li>`).join('')}</ul>
        ${coinTotal ? `<div style="margin-top:7px;font-size:10.5px;color:#e4d9b0">${ic('coins')} <b>Монеты:</b> ${coinTotal}</div>` : ''}
        <div class="muted" style="font-size:9px;margin-top:6px">${fmtDateTime(last.at)}${last.awarded ? ` · выдано: ${h(last.awarded.name || 'герой')}` : ' · ещё не выдано'}</div></div>`
        : `<div class="void-box" style="margin:0"><b>Ничего не выпало</b>Все шансы не сработали. Бросьте пул ещё раз или повысьте шансы наград.</div>`}
    </div>`;
  }

  function scrLoot() {
    ensureMasterState();
    const pools = asArr(state.lootPools);
    pools.forEach((lp) => { lp.entries = asArr(lp.entries); });
    let lp = pools.find((x) => x.id === UI.lootPool) || pools[0] || null;
    UI.lootPool = lp ? lp.id : null;
    const chars = asArr(state.chars);
    if (!chars.some((c) => c.id === UI.lootChar)) UI.lootChar = chars[0] ? chars[0].id : null;
    const last = state.loot && state.loot.last ? state.loot.last : null;

    const poolRows = pools.map((p) => `<div class="loot-pool-row" data-pool="${p.id}" style="display:flex;gap:4px;align-items:stretch;margin-bottom:4px">
        <button type="button" class="q-item ${lp && p.id === lp.id ? 'on' : ''}" data-act="loot-pool" data-id="${p.id}" style="margin-bottom:0;flex:1;min-width:0">
          <span class="q-glyph">${ic(lootKindIcon(p.kind))}</span>
          <span class="q-info"><b data-loot-pool-name>${h(p.name)}</b><span class="q-tags"><span class="chip">${h(lootKindLabel(p.kind))}</span><span class="chip">${p.entries.length} наград</span></span></span>
        </button>
        <button type="button" class="tbtn sm danger" data-act="loot-pool-del" data-id="${p.id}" title="Удалить сокровищницу" style="flex:none">${ic('trash')}</button>
      </div>`).join('');

    let right = '';
    if (!lp) {
      right = `<div class="blk" style="padding:0"><div class="blk-head">${ic('box')}<b>Сокровищница не выбрана</b></div><div style="padding:9px"><div class="void-box"><b>Пулов наград пока нет</b>Создайте сокровищницу, добавьте награды с количеством и шансами (0..1), при желании — монеты. Затем «Бросить пул» и «Выдать герою».</div></div>${lootResultHTML(last)}</div>`;
    } else {
      const entries = asArr(lp.entries);
      const rows = entries.map((e) => {
        const c = e.coins || { gp: 0, sp: 0, cp: 0 };
        const chance = clamp(Number.isFinite(Number(e.chance)) ? Number(e.chance) : 1, 0, 1);
        return `<tr data-loot-entry="${e.id}">
          <td><input data-bind="lootPools.${lp.id}.entries.${e.id}.name" value="${h(e.name)}" placeholder="Название награды" maxlength="80"></td>
          <td><input type="number" min="1" max="999" step="1" data-type="num" data-bind="lootPools.${lp.id}.entries.${e.id}.qty" value="${Math.max(1, Math.round(Number(e.qty) || 1))}" title="Количество"></td>
          <td><div style="display:flex;align-items:center;gap:3px;padding:0 3px"><input type="number" min="0" max="1" step="0.05" data-type="num" data-bind="lootPools.${lp.id}.entries.${e.id}.chance" value="${chance}" title="Шанс выпадения от 0 до 1 (0.35 = 35%)"><span class="muted" data-loot-chance-pct="${e.id}" style="font-size:8.5px;min-width:32px;text-align:right">${Math.round(chance * 100)}%</span></div></td>
          <td><input type="number" min="0" step="1" data-type="num" data-bind="lootPools.${lp.id}.entries.${e.id}.coins.gp" value="${Math.max(0, Math.round(Number(c.gp) || 0))}" title="Золотые монеты"></td>
          <td><input type="number" min="0" step="1" data-type="num" data-bind="lootPools.${lp.id}.entries.${e.id}.coins.sp" value="${Math.max(0, Math.round(Number(c.sp) || 0))}" title="Серебряные монеты"></td>
          <td><input type="number" min="0" step="1" data-type="num" data-bind="lootPools.${lp.id}.entries.${e.id}.coins.cp" value="${Math.max(0, Math.round(Number(c.cp) || 0))}" title="Медные монеты"></td>
          <td class="del"><button type="button" data-act="loot-del-entry" data-pool="${lp.id}" data-entry="${e.id}" title="Удалить награду">×</button></td>
        </tr>`;
      }).join('');

      const canAward = !!(last && asArr(last.results).length && !last.awarded && chars.length);
      const awardHint = !last || !asArr(last.results).length
        ? 'Сначала бросьте пул — выдать нечего.'
        : (last.awarded ? `Уже выдано: ${h(last.awarded.name || 'герой')}. Новый бросок пула сбросит отметку.` : 'Предметы попадут в инвентарь, монеты — в кошелёк выбранного героя.');

      right = `<div class="blk" style="padding:0">
        <div class="pool-head" style="align-items:flex-start">
          <span>${ava(lootKindIcon(lp.kind))}</span>
          <div style="flex:1;min-width:180px">
            <input class="inp" data-bind="lootPools.${lp.id}.name" value="${h(lp.name)}" placeholder="Название сокровищницы" maxlength="80" style="font-size:14px;font-weight:700;color:var(--bright);border-color:transparent;background:transparent;padding-left:0;height:28px">
            <div class="agg">Наград в пуле: <b style="color:var(--bright)">${entries.length}</b> · шанс каждой — независимый бросок</div>
          </div>
          <label class="field" style="min-width:170px;margin-left:auto"><span class="lbl">Тип пула</span><select class="inp" data-bind="lootPools.${lp.id}.kind"><option value="chest" ${lp.kind === 'chest' ? 'selected' : ''}>Сундук · chest</option><option value="quest" ${lp.kind === 'quest' ? 'selected' : ''}>Награда за квест · quest</option><option value="event" ${lp.kind === 'event' ? 'selected' : ''}>Награда за событие · event</option></select></label>
        </div>
        <div style="padding:8px 9px;display:flex;flex-direction:column;gap:8px">
          <textarea class="inp" data-bind="lootPools.${lp.id}.description" rows="2" placeholder="Описание сокровищницы для мастера: где лежит, когда выдаётся…" style="min-height:48px">${h(lp.description || '')}</textarea>
          <div class="tbl-scroll"><table class="tbl" style="min-width:740px"><thead><tr><th style="width:28%">Награда</th><th style="width:58px">Кол-во</th><th style="width:104px">Шанс 0..1</th><th style="width:64px">ЗМ</th><th style="width:64px">СМ</th><th style="width:64px">ММ</th><th style="width:26px"></th></tr></thead><tbody>${rows || `<tr><td colspan="7"><div class="q-empty" style="padding:16px">Наград пока нет — нажмите «Добавить награду».</div></td></tr>`}</tbody></table></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button type="button" class="tbtn" data-act="loot-add-entry">${ic('plus')} Добавить награду</button>
            <button type="button" class="tbtn primary" data-act="loot-roll">${ic('d20')} Бросить пул</button>
            <span class="muted" style="font-size:9.5px">Каждая запись бросается отдельно с шансом chance: 0 — никогда, 1 — всегда. Монеты из выпавших записей суммируются.</span>
          </div>
        </div>
        ${lootResultHTML(last)}
        <div style="padding:9px;border-top:1px solid var(--soft)">
          <span class="lbl" style="margin-bottom:5px">${ic('user')} Выдать герою</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <select class="inp" data-loot-char style="max-width:280px" ${chars.length ? '' : 'disabled'}>${chars.map((c) => `<option value="${c.id}" ${c.id === UI.lootChar ? 'selected' : ''}>${h(c.name)} · ${c.level} ур. · ${c.hpCur}/${c.hpMax} ХП</option>`).join('') || '<option value="">В отряде нет героев</option>'}</select>
            <button type="button" class="tbtn primary" data-act="loot-award" ${canAward ? '' : 'disabled'}>${ic('coins')} Выдать герою</button>
            <span class="muted" style="font-size:9.5px">${awardHint}</span>
          </div>
          ${!chars.length ? '<div class="locked-note" style="margin:7px 0 0">' + ic('users') + ' <span>В отряде нет героев — создайте героя на экране «Персонажи», чтобы было кому выдать добычу.</span></div>' : ''}
        </div>
      </div>`;
    }

    return `<section class="sheet">${scrHead('Сокровищницы', 'Пул наград для сундуков, квестов и событий: предметы с количеством и шансом, монеты. Бросьте пул, затем выдайте выпавшее выбранному герою — предметы уйдут в инвентарь, монеты в кошелёк.', `<button type="button" class="tbtn primary" data-act="loot-new">${ic('plus')} Новая сокровищница</button>`)}
      <div class="loot-grid">
        <div class="blk" style="padding:0"><div class="blk-head">${ic('box')}<b>Пулы наград</b><span class="count">${pools.length}</span></div>
          <div style="padding:6px">${poolRows || '<div class="q-empty">Пулов пока нет.</div>'}</div>
          <div class="q-list-foot"><button type="button" class="tbtn wide" data-act="loot-new">${ic('plus')} Новая сокровищница</button></div>
          <div style="padding:0 9px 9px"><div class="locked-note" style="margin:0">${ic('eye-off')} <span>Пулы и результаты видит только мастер. Игроки получают лишь выданные предметы и монеты.</span></div></div>
        </div>
        ${right}
      </div></section>`;
  }
  SCREENS.loot = scrLoot;

  function openLootNew() {
    openModal({
      title: 'Новая сокровищница', size: 500,
      body: `<form data-master-form="loot-new" id="mf-loot-new"><div class="form-grid">
        <div class="field full"><span class="lbl">Название пула наград</span><input class="inp" name="name" required maxlength="70" placeholder="Например: Сундук в подвале таверны" autofocus></div>
        <div class="field full"><span class="lbl">Тип</span><select class="inp" name="kind"><option value="chest">Сундук · chest</option><option value="quest">Награда за квест · quest</option><option value="event">Награда за событие · event</option></select></div>
        <div class="field full"><div class="locked-note">${ic('box')} <span>Пул создаётся пустым: затем добавьте награды, укажите количество, шанс 0..1 и монеты (если есть). Игроки пулы не видят.</span></div></div>
      </div></form>`,
      footer: `<button type="button" class="tbtn" data-act="modal-close">Отмена</button><button type="submit" class="tbtn primary" form="mf-loot-new">${ic('plus')} Создать пул</button>`,
    });
  }

  function applyLootBind(el, normalize) {
    const path = el.dataset.bind || '';
    if (!path.startsWith('lootPools.')) return false;
    const seg = path.split('.');
    const lp = asArr(state.lootPools).find((x) => x.id === seg[1]);
    if (!lp) return false;
    let target = lp, key = seg[seg.length - 1];
    if (seg[2] === 'entries') {
      const entry = asArr(lp.entries).find((e) => e.id === seg[3]);
      if (!entry) return false;
      if (seg[4] === 'coins') {
        if (!entry.coins || typeof entry.coins !== 'object') entry.coins = { gp: 0, sp: 0, cp: 0 };
        target = entry.coins; key = seg[5];
      } else { target = entry; key = seg[4]; }
    } else if (seg.length !== 3) return false;

    const ty = el.dataset.type;
    let v;
    if (ty === 'bool') v = !!el.checked;
    else if (ty === 'num') {
      v = parseFloat(el.value);
      if (!Number.isFinite(v)) v = 0;
      if (key === 'qty') v = clamp(Math.round(v), 1, 999);
      else if (key === 'chance') v = clamp(Math.round(v * 100) / 100, 0, 1);
      else if (key === 'gp' || key === 'sp' || key === 'cp') v = Math.max(0, Math.round(v));
    } else {
      v = str(el.value);
      if (key === 'kind') v = ['chest', 'quest', 'event'].includes(v) ? v : 'chest';
    }
    target[key] = v;

    if (normalize && ty === 'num' && String(el.value) !== String(v)) el.value = String(v);

    if (key === 'chance') {
      const row = el.closest('[data-loot-entry]');
      const pctEl = row ? row.querySelector('[data-loot-chance-pct]') : null;
      if (pctEl) pctEl.textContent = Math.round(Number(v) * 100) + '%';
    }
    if (key === 'name' && seg[2] !== 'entries') {
      Array.from(document.querySelectorAll('#screen .loot-pool-row')).forEach((row) => {
        if (row.dataset.pool !== lp.id) return;
        const nm = row.querySelector('[data-loot-pool-name]');
        if (nm) nm.textContent = lp.name;
      });
    }
    return true;
  }

  function lootRoll(btn) {
    const lp = asArr(state.lootPools).find((x) => x.id === UI.lootPool);
    if (!lp) return toast('Сначала выберите сокровищницу.', 'danger');
    if (mBusy) return;
    const results = [];
    const total = { gp: 0, sp: 0, cp: 0 };
    asArr(lp.entries).forEach((e) => {
      const chance = clamp(Number.isFinite(Number(e.chance)) ? Number(e.chance) : 1, 0, 1);
      if (chance <= 0) return;
      if (Math.random() >= chance) return;
      const qty = Math.max(1, Math.round(Number(e.qty) || 1));
      const coins = lootEntryCoins(e);
      const nm = trimS(e.name) || (coins ? 'Монеты' : 'Награда');
      results.push({ name: nm, qty, coins });
      if (coins) { total.gp += coins.gp; total.sp += coins.sp; total.cp += coins.cp; }
    });
    state.loot = state.loot && typeof state.loot === 'object' ? state.loot : { last: null };
    state.loot.last = { poolId: lp.id, at: Date.now(), results, totalCoins: total };
    save(); render();
    if (!results.length) toast('Пул разыгран — ничего не выпало. Попробуйте ещё раз или проверьте шансы.', '');
    else {
      const cs = coinStr(total);
      toast(`Пул «${h(lp.name)}» разыгран: наград — ${results.length}${cs ? ', монеты: ' + cs : ''}. Проверьте блок «Результат» и выдайте герою.`);
    }
  }

  function lootAward(btn) {
    const last = state.loot && state.loot.last;
    if (!last || !asArr(last.results).length) return toast('Сначала разыграйте пул — выдать нечего.', 'danger');
    if (last.awarded) return toast(`Награда уже выдана: ${h(last.awarded.name || 'герой')}. Бросьте пул заново, чтобы выдать ещё.`);
    const c = charById(UI.lootChar) || asArr(state.chars)[0];
    if (!c) return toast('В отряде нет героев — создайте героя на экране «Персонажи».', 'danger');
    c.inventory = asArr(c.inventory);
    if (!c.coins || typeof c.coins !== 'object') c.coins = { cp: 0, sp: 0, gp: 0, ep: 0, pp: 0 };
    const added = [];
    asArr(last.results).forEach((r) => {
      const nm = trimS(r.name);
      if (!nm) return;
      const q = Math.max(1, Math.round(Number(r.qty) || 1));
      const line = q > 1 ? `${nm} × ${q}` : nm;
      c.inventory.push(line);
      added.push(line);
    });
    const t = last.totalCoins || {};
    c.coins.gp = Math.max(0, Number(c.coins.gp) || 0) + Math.max(0, Math.round(Number(t.gp) || 0));
    c.coins.sp = Math.max(0, Number(c.coins.sp) || 0) + Math.max(0, Math.round(Number(t.sp) || 0));
    c.coins.cp = Math.max(0, Number(c.coins.cp) || 0) + Math.max(0, Math.round(Number(t.cp) || 0));
    last.awarded = { charId: c.id, name: c.name, at: Date.now() };
    save(); render();
    const cs = coinStr(t);
    toast(`Награда выдана: ${h(c.name)} — ${added.length ? h(added.join(', ')) : 'предметов нет'}${cs ? '; монеты: ' + cs : ''}.`);
  }

  function actLootDelPool(btn) {
    const id = btn.dataset.id;
    const lp = asArr(state.lootPools).find((x) => x.id === id);
    if (!lp) return;
    if (btn.dataset.armed) {
      const idx = state.lootPools.findIndex((x) => x.id === id);
      if (idx < 0) return;
      state.lootPools.splice(idx, 1);
      if (UI.lootPool === id) UI.lootPool = state.lootPools[Math.min(idx, state.lootPools.length - 1)]?.id || null;
      save(); render();
      toast(`Сокровищница «${h(lp.name)}» удалена.`, 'danger');
      return;
    }
    btn.dataset.armed = '1';
    btn.classList.add('armed');
    btn.innerHTML = 'Точно?';
    const old = ic('trash');
    setTimeout(() => {
      if (btn.isConnected && btn.dataset.armed) {
        delete btn.dataset.armed;
        btn.classList.remove('armed');
        btn.innerHTML = old;
      }
    }, 2800);
  }

  /* ==================== 9. БОЙ: ИНИЦИАТИВА ==================== */

  sceneBar = function () {
    const c = state.combat;
    const ord = asArr(c.order).map((id) => tokById(id)).filter(Boolean);
    const cur = curTok();
    const queue = ord.length
      ? ord.map((t, i) => `<span style="white-space:nowrap">${i + 1}. ${h(t.name)}${t.hp <= 0 ? ' †' : ''} <span class="num">(${t.init})</span></span>`).join(' → ')
      : 'пока никого — добавьте участников';
    return `<div class="scene-bar">${ic('map')}<span class="lbl" style="margin:0">Сцены боя</span>
      <select data-scene>${asArr(state.scenes).map((s) => `<option value="${s.id}" ${s.id === state.activeScene ? 'selected' : ''}>${h(s.name)} · ${s.map.cols}×${s.map.rows} · ${s.tokens.length} фишек${s.started ? ' · бой идёт' : ''}</option>`).join('')}</select>
      <button type="button" class="tbtn sm" data-act="scene-new">${ic('plus')} Новая</button>
      <button type="button" class="tbtn sm" data-act="scene-dup">${ic('copy')} Дублировать</button>
      <button type="button" class="tbtn sm" data-act="scene-rename">${ic('edit')} Имя</button>
      <button type="button" class="tbtn sm danger" data-act="scene-del">${ic('trash')}</button>
      <span style="flex:1"></span>
      <button type="button" class="tbtn sm ${UI.mapEdit ? 'on' : ''}" data-act="map-edit">${ic('map')} Редактор карты</button>
      <button type="button" class="tbtn sm" data-act="combat-add">${ic('plus')} Участник</button>
      <button type="button" class="tbtn sm" data-act="roll-init" title="Бросить инициативу для всех участников: d20 + модификатор (Ловкость для НПС/существ, поле «Инициатива» для героев). Очередь сортируется по убыванию, бой начинается с первого.">${ic('d20')} Инициатива</button>
      ${state.combat.started ? `<button type="button" class="tbtn sm" data-act="combat-reset">${ic('reset')} Сброс</button>` : `<button type="button" class="tbtn sm primary" data-act="combat-start">${ic('play')} Начать бой</button>`}
      <div class="muted" style="flex-basis:100%;font-size:9px;line-height:1.5;display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap">
        ${ic('d20')} <span style="flex:1;min-width:240px"><b>Очередь хода:</b> ${queue}. ${c.started ? `Сейчас ходит: <b>${h((cur && cur.name) || '—')}</b>${c.over ? ' · бой окончен' : ''}.` : 'Бой не начат.'} «Инициатива» бросает d20 + модификатор всем участникам, сортирует очередь по убыванию, сбрасывает действие/движение и начинает бой с первого.</span>
      </div>
    </div>`;
  };

  function initBonus(t) {
    const r = (typeof refOf === 'function') ? refOf(t) : null;
    if (r) {
      if (str(t.ref).startsWith('char:')) {
        const v = Number(r.init);
        return Number.isFinite(v) ? Math.round(v) : 0;
      }
      const dex = r.abilities ? Number(r.abilities.dex) : 10;
      return mod(Number.isFinite(dex) ? dex : 10);
    }
    const v2 = Number(t.init);
    return Number.isFinite(v2) ? Math.round(v2) : 0;
  }

  async function actRollInit(btn) {
    await runBusy(btn, async () => {
      await flushSave();
      const c = state.combat;
      if (!c || !asArr(c.tokens).length) { toast('Сначала добавьте участников в сцену.', 'danger'); return; }
      // Броски d20 (crypto) + модификатор: PC — поле «Инициатива» листа, НПС/существа — модификатор Ловкости.
      // Все изменения (init, order, combat.log, diceLog) применяются атомарно и уходят одним save(),
      // поэтому очередь и журнал бросков в БД всегда согласованы.
      const results = [];
      c.tokens.forEach((t) => {
        const bonus = initBonus(t);
        const d20 = rollDie(20);
        const total = d20 + bonus;
        t.init = total;
        results.push({ name: t.name, d20, bonus, total });
      });
      const sorted = c.tokens.slice().sort((a, b) => (Number(b.init) || 0) - (Number(a.init) || 0));
      c.order = sorted.map((t) => t.id);
      c.turnIndex = 0; c.started = true; c.over = null; c.round = 1;
      c.tokens.forEach((t) => { t.act = { a: false, b: false, r: false }; t.moveUsed = 0; });
      const first = sorted[0];
      UI.selected = first ? first.id : null; UI.target = null;

      if (!Array.isArray(state.diceLog)) state.diceLog = [];
      const at = Date.now();
      results.forEach((r, i) => {
        state.diceLog.unshift({
          id: uid('init'), at: at + i, sides: 20, roll: r.d20, mod: r.bonus, total: r.total,
          kind: 'initiative', label: 'Инициатива — ' + r.name, actorName: 'мастер',
        });
      });
      if (state.diceLog.length > 150) state.diceLog.length = 150;

      if (typeof logLine === 'function') {
        logLine(`— Инициатива переброшена: ${h(c.name)} —`, 'lg-round');
        results.forEach((r) => logLine(`Инициатива: ${h(r.name)} — d20 ${r.d20} ${fm(r.bonus)} = ${r.total}`, 'lg-turn'));
        if (first) logLine(`Ход: ${h(first.name)}`, 'lg-turn');
      }
      render();
      toast(first ? `Инициатива брошена. Первым ходит ${h(first.name)} — ${first.init}.` : 'Инициатива брошена.');
      save();
    });
  }

  /* ==================== ОБРАБОТЧИКИ ФОРМ ==================== */

  async function handleMasterSubmit(kind, f) {
    const fd = new FormData(f);
    const subBtn = document.querySelector('.modal-foot button[type="submit"]');
    if (kind === 'char-new') {
      const name = trimS(fd.get('name'));
      const className = trimS(fd.get('className'));
      const race = trimS(fd.get('race'));
      const ownerId = trimS(fd.get('ownerId'));
      if (!name) return toast('Введите имя героя.', 'danger');
      await runBusy(subBtn, async () => {
        await flushSave();
        const payload = { name, className, race };
        if (ownerId) payload.ownerId = ownerId;
        const res = await roomPost('characters', payload);
        const ch = res && res.character;
        closeModal();
        state.screen = 'chars';
        await applyOrPull(res);
        toast(`Герой «${h((ch && ch.name) || name)}» добавлен в отряд. Откройте «Лист», чтобы заполнить характеристики и снаряжение.`);
      });
      return;
    }
    if (kind === 'shop-new') {
      const name = trimS(fd.get('name'));
      if (!name) return toast('Введите название лавки.', 'danger');
      await runBusy(subBtn, async () => {
        state.shops = asArr(state.shops);
        const s = {
          id: uid('t'), name, icon: str(fd.get('icon')) || 'box',
          description: trimS(fd.get('description')), restockMode: 'full', items: [],
        };
        state.shops.push(s);
        UI.shopTpl = s.id;
        closeModal();
        save();
        toast(`Лавка «${h(name)}» создана. Добавьте товары — игроки увидят её сразу.`);
      });
      return;
    }
    if (kind === 'loot-new') {
      const name = trimS(fd.get('name'));
      if (!name) return toast('Введите название сокровищницы.', 'danger');
      await runBusy(subBtn, async () => {
        state.lootPools = asArr(state.lootPools);
        const kindVal = ['chest', 'quest', 'event'].includes(str(fd.get('kind'))) ? str(fd.get('kind')) : 'chest';
        const lp = { id: uid('lp'), name, kind: kindVal, description: '', entries: [] };
        state.lootPools.push(lp);
        UI.lootPool = lp.id;
        closeModal();
        save();
        toast(`Сокровищница «${h(name)}» создана. Добавьте награды и бросьте пул.`);
      });
      return;
    }
  }

  // Наши формы (data-master-form) + пост-обработка форм прототипа (data-form),
  // которые обрабатывает app.js: гарантируем поля reward/charInfo и visibleTo/players.
  document.addEventListener('submit', async function (e) {
    const f = e.target;
    if (!f || !f.dataset) return;
    if (f.dataset.masterForm) {
      e.preventDefault();
      e.stopPropagation();
      try { await handleMasterSubmit(f.dataset.masterForm, f); }
      catch (err) { console.error('[master] form', err); toast('Ошибка: ' + h((err && err.message) || err), 'danger'); }
      return;
    }
    const kind = f.dataset.form;
    if (kind === 'quest') {
      const q = questById(UI.questId);
      if (q) { ensureQuestFields(q); save(); }
    } else if (kind === 'faction') {
      const fac = facById(UI.facId);
      if (fac) { fac.visibleTo = asArr(fac.visibleTo); asArr(fac.members).forEach((m) => { m.players = asArr(m.players); }); save(); }
    } else if (kind === 'pool') {
      // Побочка могла быть удалена/добавлена — перерисуем экран пустоты, чтобы preview и чекбоксы были актуальны.
      if (state.screen === 'void') { ensureMasterState(); }
    }
  });

  /* ==================== КЛИКИ: совместимость и перехваты ==================== */

  document.addEventListener('click', function (e) {
    // Совместимость прототипа: кнопки submit в .modal-foot без атрибута form
    // (квесты, фракции, товары, события, побочки, сцены, комнаты) отправляют форму из .modal-body.
    const sub = e.target.closest ? e.target.closest('.modal-foot button[type="submit"]') : null;
    if (sub && !sub.hasAttribute('form')) {
      const modal = sub.closest('.modal');
      const form = modal ? modal.querySelector('.modal-body form') : null;
      if (form) {
        e.preventDefault();
        e.stopPropagation();
        try {
          if (typeof form.requestSubmit === 'function') form.requestSubmit();
          else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        } catch (err) { toast('Не удалось отправить форму: ' + h((err && err.message) || err), 'danger'); }
        return;
      }
    }
    const btn = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'best-new') {
      e.preventDefault(); e.stopImmediatePropagation(); createBest(); return;
    }
    if (act === 'batk-add') {
      e.preventDefault(); e.stopImmediatePropagation();
      const b = bestById(btn.dataset.id); if (!b) return;
      ensureBestFields(b);
      b.attacks.push({ name: 'Атака', bonus: '+0', dmg: '1d6', dmgType: '' });
      const tb = document.getElementById('batk-list'); if (tb) tb.innerHTML = bestAtkRows(b);
      save(); return;
    }
    if (act === 'btrait-add') {
      e.preventDefault(); e.stopImmediatePropagation();
      const b = bestById(btn.dataset.id); if (!b) return;
      ensureBestFields(b);
      b.traits.push({ n: 'Способность', desc: '', cost: '', uses: 0, dmgType: '' });
      const tb = document.getElementById('btrait-list'); if (tb) tb.innerHTML = bestTraitRows(b);
      save(); return;
    }
    if (act === 'fac-add') {
      e.preventDefault(); e.stopImmediatePropagation(); actFacAdd(btn); return;
    }
  }, true);

  /* ==================== КЛИКИ: новые действия мастера ==================== */

  document.addEventListener('click', function (e) {
    const btn = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    const act = btn.dataset.act;
    switch (act) {
      case 'level-up': doLevelUp(btn); break;
      case 'char-toggle-edit': actToggleEdit(btn); break;
      case 'char-new': openCharNew(); break;
      case 'gen-npc': actGenNpc(btn); break;
      case 'fac-mem-player': actFacMemPlayer(btn); break;
      case 'fac-vis-player': actFacVisPlayer(btn); break;
      case 'shop-new': openShopNew(); break;
      case 'shop-del': actShopDel(btn); break;
      case 'shop-randomize': actShopRandomize(btn); break;
      case 'shop-next-day': actShopNextDay(btn); break;
      case 'roll-init': actRollInit(btn); break;
      case 'loot-new': openLootNew(); break;
      case 'loot-pool': UI.lootPool = btn.dataset.id; render(); break;
      case 'loot-pool-del': actLootDelPool(btn); break;
      case 'loot-add-entry': {
        const lp = asArr(state.lootPools).find((x) => x.id === UI.lootPool);
        if (!lp) break;
        lp.entries = asArr(lp.entries);
        const entry = { id: uid('le'), name: 'Новая награда', icon: 'coins', qty: 1, chance: 1, coins: null };
        lp.entries.push(entry);
        save(); render();
        requestAnimationFrame(() => {
          const row = Array.from(document.querySelectorAll('#screen [data-loot-entry]')).find((r) => r.dataset.lootEntry === entry.id);
          const inp = row ? row.querySelector('input') : null;
          if (inp) { inp.focus(); if (inp.select) inp.select(); }
        });
        break;
      }
      case 'loot-del-entry': {
        const lp = asArr(state.lootPools).find((x) => x.id === btn.dataset.pool);
        if (!lp) break;
        lp.entries = asArr(lp.entries).filter((x) => x.id !== btn.dataset.entry);
        save(); render();
        toast('Награда удалена из пула.');
        break;
      }
      case 'loot-roll': lootRoll(btn); break;
      case 'loot-award': lootAward(btn); break;
      case 'void-real-set': actVoidQuick(btn, false); break;
      case 'void-shown-set': actVoidQuick(btn, true); break;
      default: break;
    }
  });

  /* ==================== INPUT / CHANGE ==================== */

  function applyBestDef(el) {
    const b = bestById(el.dataset.id);
    if (!b) return;
    if (ensureBestFields(b) && !b.defenses) b.defenses = { resist: [], immune: [], vulnerable: [], flat: 0 };
    const f = el.dataset.bestDef;
    if (f === 'flat') b.defenses.flat = Math.max(0, parseInt(el.value, 10) || 0);
    else b.defenses[f] = str(el.value).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    const blk = el.closest('[data-best-defs]');
    const chips = blk ? blk.querySelector('[data-best-defchips]') : null;
    if (chips) chips.innerHTML = DD.chips(b.defenses, true);
    save();
  }

  function applyBestAtt(el) {
    const b = bestById(el.dataset.id);
    if (!b) return;
    if (!b.attitude || typeof b.attitude !== 'object') b.attitude = {};
    const cid = el.dataset.bestAtt;
    const v = clamp(Math.round(Number(el.value) || 0), -100, 100);
    b.attitude[cid] = v;
    const row = el.closest('.att-row');
    if (row) {
      const val = row.querySelector('[data-att-val]');
      if (val) val.textContent = (v > 0 ? '+' : '') + v;
      const badge = row.querySelector('[data-att-badge]');
      if (badge) badge.innerHTML = DD.attitudeBadge(v);
    }
    save();
  }

  document.addEventListener('input', function (e) {
    const el = e.target;
    if (!el || !el.matches) return;
    if (el.matches('[data-best-def]')) { applyBestDef(el); return; }
    if (el.matches('[data-best-att]')) { applyBestAtt(el); return; }
    if (el.matches('[data-void-real], [data-void-shown]')) { onVoidSlider(el); return; }
    if (el.matches('[data-shop-field]')) { applyShopField(el, false); return; }
    if (el.matches('[data-loot-char]')) { UI.lootChar = el.value; return; }
    if (el.matches('[data-bind^="lootPools."]')) {
      if (applyLootBind(el, false)) save();
      return;
    }
  });

  document.addEventListener('change', function (e) {
    const el = e.target;
    if (!el || !el.matches) return;
    if (el.matches('[data-voidquest]')) {
      // app.js уже переключил ent.quests и сохранил; обновляем только предпросмотр.
      refreshVoidPreview(el.dataset.ent || UI.voidEnt);
      return;
    }
    if (el.matches('[data-best-def]')) { applyBestDef(el); return; }
    if (el.matches('[data-best-att]')) { applyBestAtt(el); return; }
    if (el.matches('[data-void-real], [data-void-shown]')) { onVoidSlider(el); return; }
    if (el.matches('[data-shop-field]')) { applyShopField(el, true); return; }
    if (el.matches('[data-loot-char]')) { UI.lootChar = el.value; return; }
    if (el.matches('[data-bind^="lootPools."]')) {
      const ok = applyLootBind(el, true);
      if (ok) {
        const path = el.dataset.bind || '';
        save();
        if (path.endsWith('.kind')) render();
      }
      return;
    }
  });

  /* ==================== НАВИГАЦИЯ И ИНИЦИАЛИЗАЦИЯ ==================== */

  // Мастерский экран «Превью игрока»: штатный scrPlayerPreview из app.js падает на пустом отряде
  // (state.chars[0].id). Оборачиваем: без героев — понятное пустое состояние, с героями — оригинал.
  const origPlayerPreview = (typeof scrPlayerPreview === 'function') ? scrPlayerPreview : null;
  SCREENS.player = function () {
    if (!asArr(state.chars).length) {
      return `<section class="sheet">${scrHead('Лист игрока · превью мастера', 'Превью появится, когда в отряде будет хотя бы один герой.')}
        <div class="void-box"><b>В отряде пока нет героев</b>Создайте героя на экране «Персонажи» — здесь появится его лист 1 в 1 с загрузкой портрета, прогресс кампании, побочки пустоты и то, что видит игрок.</div>
        <div style="margin-top:9px"><button type="button" class="tbtn primary" data-act="nav" data-screen="chars">${ic('users')} Перейти к отряду</button></div>
      </section>`;
    }
    if (origPlayerPreview) return origPlayerPreview();
    return '';
  };

  (function setupMasterNav() {
    try {
      const desired = [
        ['chars', 'Персонажи', 'users'],
        ['best', 'Бестиарий', 'skull'],
        ['factions', 'Фракции', 'flag'],
        ['quests', 'Квесты', 'quest'],
        ['shop', 'Лавка', 'coins'],
        ['events', 'События', 'scroll'],
        ['loot', 'Сокровищницы', 'box'],
        ['void', 'Пустота', 'void'],
        ['player', 'Превью игрока', 'book'],
        ['combat', 'Бой', 'swords'],
        ['changelog', 'Журнал', 'scroll'],
      ];
      const known = new Set(desired.map((x) => x[0]));
      const extra = asArr(typeof NAV !== 'undefined' ? NAV : []).filter((x) => x && !known.has(x[0]) && x[0] !== 'rooms');
      if (typeof NAV !== 'undefined' && Array.isArray(NAV)) {
        NAV.length = 0;
        desired.forEach((x) => NAV.push(x));
        extra.forEach((x) => NAV.push(x));
      }
    } catch (err) { console.warn('[master] nav setup failed', err); }
  })();

  if (UI.lootPool === undefined) UI.lootPool = null;
  if (UI.lootChar === undefined) UI.lootChar = null;

})();
