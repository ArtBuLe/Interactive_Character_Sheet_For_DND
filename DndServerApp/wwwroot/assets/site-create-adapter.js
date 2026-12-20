/* Создание персонажа на полном листе Site (D&D 2024).
   Страница открывается игроком без героя из зала комнат: /site-create.html?room=ID
   Пока игрок заполняет лист, всё хранится в черновике localStorage (ничего не уходит
   на сервер и не попадает в общую комнату). По кнопке «Открыть лист и войти»:
   роль игрока → создание персонажа → загрузка состояния → перенос всех полей листа
   в запись персонажа → сохранение → игровой лист. */
(function () {
  'use strict';
  var qs = new URLSearchParams(location.search);
  var ROOM = String(qs.get('room') || '').trim();
  if (!ROOM) { location.replace('/'); return; }

  var JSONH = { 'Content-Type': 'application/json' };
  var DRAFT_PREFIX = 'dnd2-create-draft:v1:';
  var me = null;
  var draftKey = DRAFT_PREFIX + ROOM + ':anon';
  var busy = false;
  var stickyText = '';
  var stickyUntil = 0;

  var ready = (async function () {
    try {
      var r = await fetch('/api/auth/me', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
      var j = await r.json().catch(function () { return null; });
      if (j && j.authenticated && j.user && j.user.id) {
        me = j.user;
        draftKey = DRAFT_PREFIX + ROOM + ':' + me.id;
      } else {
        location.replace('/');
      }
    } catch (e) { /* сеть недоступна — страница покажет ошибку при сохранении */ }
  })();

  function readDraft() {
    try {
      var raw = localStorage.getItem(draftKey);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && typeof d === 'object') return d;
      }
    } catch (e) {}
    return {};
  }

  function writeDraft(payload) {
    var base = payload && typeof payload === 'object' ? payload : {};
    var rec = {
      sheet: base.sheet && typeof base.sheet === 'object' ? base.sheet : {},
      portrait: typeof base.portrait === 'string' ? base.portrait : '',
      spellState: base.spellState && typeof base.spellState === 'object' ? base.spellState : { prepared: [], notes: {} },
      diceLog: Array.isArray(base.diceLog) ? base.diceLog : [],
      savedAt: Date.now()
    };
    try { localStorage.setItem(draftKey, JSON.stringify(rec)); return true; } catch (e) {}
    try { rec.portrait = ''; localStorage.setItem(draftKey, JSON.stringify(rec)); return true; } catch (e2) {}
    return false;
  }

  /* Совместимый DndApi для оригинального Site.html: тот же контракт, но данные идут в черновик. */
  window.DndApi = {
    get: async function (path) {
      await ready;
      if (String(path).indexOf('/api/sheet') !== 0) throw new Error('Недоступный адрес');
      var d = readDraft();
      return {
        characterId: '', roomId: ROOM, characterName: (d.sheet && d.sheet.name) || '',
        sheet: d.sheet && typeof d.sheet === 'object' ? d.sheet : {},
        portrait: typeof d.portrait === 'string' ? d.portrait : '',
        spellState: d.spellState && typeof d.spellState === 'object' ? d.spellState : { prepared: [], notes: {} },
        diceLog: Array.isArray(d.diceLog) ? d.diceLog : []
      };
    },
    put: async function (path, payload) {
      await ready;
      if (String(path).indexOf('/api/sheet') !== 0) throw new Error('Недоступный адрес');
      writeDraft(payload);
      return { ok: true };
    },
    post: async function (path, payload) {
      await ready;
      if (String(path).indexOf('/api/session/character') === 0) return { ok: true };
      throw new Error('Недоступный адрес');
    }
  };

  async function call(path, method, body) {
    var opts = { method: method || 'GET', credentials: 'same-origin', headers: { 'Accept': 'application/json' } };
    if (body !== undefined) { opts.headers = Object.assign({}, JSONH, opts.headers); opts.body = JSON.stringify(body); }
    var res = await fetch(path, opts);
    var txt = await res.text();
    var data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch (e) {}
    if (res.status === 401) { location.replace('/'); throw new Error('Сессия истекла — войдите заново.'); }
    if (!res.ok) {
      var msg = (data && (data.error || data.message || data.title)) || ('Ошибка сервера (' + res.status + ')');
      var err = new Error(msg); err.status = res.status; err.data = data; throw err;
    }
    return data;
  }

  /* ---------- Перенос анкеты Site → запись персонажа DndServerApp ---------- */
  function buildLegacyPatch(sheet, extras) {
    var S = function (k, max) {
      var v = sheet[k] == null ? '' : String(sheet[k]).trim();
      return max ? v.slice(0, max) : v;
    };
    var N = function (v, d) {
      var n = parseInt(String(v == null ? '' : v).replace(',', '.'), 10);
      return isFinite(n) ? n : d;
    };
    var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
    var out = {};

    out.name = S('name', 80) || 'Новый герой';
    out.race = S('race', 60) || 'Человек';
    out.cls = S('class', 60) || 'Искатель приключений';
    out.subclass = S('subclass', 80);
    out.background = S('background', 80);
    out.align = S('alignment', 60) || 'Нейтральный';
    out.level = clamp(N(sheet.level, 1), 1, 20);
    out.xp = Math.max(0, N(sheet.xp, 0));
    out.prof = clamp(N(sheet.prof, 2), 1, 12);

    var AB = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
    var SKILLS = {
      str: ['Атлетика'],
      dex: ['Акробатика', 'Ловкость рук', 'Скрытность'],
      con: [],
      int: ['Анализ', 'История', 'Магия', 'Природа', 'Религия'],
      wis: ['Восприятие', 'Выживание', 'Медицина', 'Проницательность', 'Уход за животными'],
      cha: ['Выступление', 'Запугивание', 'Обман', 'Убеждение']
    };
    out.abilities = {};
    out.saveProfs = [];
    out.skillProfs = [];
    out.expertise = [];
    AB.forEach(function (id) {
      out.abilities[id] = clamp(N(sheet['ab-' + id], 10), 1, 30);
      if (sheet['save-' + id]) out.saveProfs.push(id);
      (SKILLS[id] || []).forEach(function (skill) {
        var v = sheet['sk-' + id + '-' + skill];
        if (v === 2) { out.expertise.push(skill); out.skillProfs.push(skill); }
        else if (v) { out.skillProfs.push(skill); }
      });
    });

    var hpMax = Math.max(1, N(sheet.hpmax, 10));
    out.hpMax = hpMax;
    out.hpCur = clamp(N(sheet.hp, hpMax), 0, hpMax);
    out.hpTemp = Math.max(0, N(sheet.hptemp, 0));
    out.ac = clamp(N(sheet.ac, 10), 0, 40);
    out.shield = !!sheet.shield;
    out.speed = Math.max(0, N(sheet.speed, 30));
    out.init = N(sheet.init, 0);
    out.conditions = S('conditions', 120);
    out.size = ['tiny', 'small', 'medium', 'large', 'huge'].indexOf(sheet.size) >= 0 ? sheet.size : 'medium';
    out.exh = clamp(N(sheet.exhApplied, 0), 0, 6);
    out.inspiration = !!sheet.insp;
    out.deathS = {
      s: ['deathSucc1', 'deathSucc2', 'deathSucc3'].filter(function (k) { return !!sheet[k]; }).length,
      f: ['deathFail1', 'deathFail2', 'deathFail3'].filter(function (k) { return !!sheet[k]; }).length
    };
    var die = S('die') || 'd8';
    if (['d6', 'd8', 'd10', 'd12'].indexOf(die) < 0) die = 'd8';
    out.die = die;
    // В Site кости хитов вводятся вручную и по умолчанию стоят 1/1. Для героя выше 1 уровня
    // общее число костей хитов не может быть меньше уровня (одна кость за каждый уровень).
    out.diemax = Math.max(N(sheet.dicenow, 1), N(sheet.diemax, 1), out.level);
    out.dicenow = clamp(N(sheet.dicenow, 1), 0, out.diemax);
    out.hitDice = String(out.diemax) + die;

    out.profA1 = !!sheet.a1; out.profA2 = !!sheet.a2; out.profA3 = !!sheet.a3; out.profA4 = !!sheet.a4;
    out.profW1 = !!sheet.w1; out.profW2 = !!sheet.w2; out.profW3 = !!sheet.w3;
    var tools = S('tools', 500);
    out.languages = S('tools', 500) || 'Общий';

    out.features = S('feat', 4000);
    out.traits = S('traits', 4000);
    out.ideals = '';
    out.bonds = '';
    out.flaws = '';
    out.goals = S('goals', 4000);
    out.look = S('look', 4000);
    out.bio = S('bg', 8000);
    out.equipment = S('equip', 6000);
    out.atkText = S('atk', 4000);
    var notes = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'].map(function (k) { return S(k, 4000); }).filter(Boolean);
    out.notes = notes.join('\n\n');

    // Таблица оружия Site (3 строки) → структурные атаки игрового листа.
    var attacks = [];
    for (var i = 0; i < 3; i++) {
      var nm = S('w' + i + 'n', 80);
      if (!nm) continue;
      var note = S('w' + i + 't', 200);
      attacks.push({ name: nm, bonus: S('w' + i + 'b', 30) || '+0', dmg: S('w' + i + 'd', 40), dmgType: '', note: note });
    }
    if (attacks.length) out.attacks = attacks;

    out.att = [1, 2, 3].map(function (n) {
      return { on: !!sheet['att' + n], name: S('att' + n + 'name', 80) };
    });

    var coins = {};
    ['cp', 'sp', 'gp', 'ep', 'pp'].forEach(function (c) { coins[c] = Math.max(0, N(sheet[c], 0)); });
    out.coins = coins;

    var slots = [];
    for (var s = 1; s <= 9; s++) slots.push(Math.max(0, N(sheet['slot' + s], 0)));
    var abil = S('spellability', 10);
    var spellList = [];
    try {
      var defs = (0, eval)('SPELLS');
      var prepared = (extras.spellState && Array.isArray(extras.spellState.prepared)) ? extras.spellState.prepared : [];
      var notesMap = (extras.spellState && extras.spellState.notes) || {};
      if (Array.isArray(defs)) {
        defs.forEach(function (sp) {
          if (prepared.indexOf(sp.id) < 0) return;
          spellList.push({
            lvl: N(sp.level, 0), name: String(sp.name || '').slice(0, 80),
            time: String(sp.time || '').slice(0, 60), range: String(sp.range || '').slice(0, 60),
            k: !!sp.concentration, r: !!sp.ritual, m: !!sp.material,
            note: String(notesMap[sp.id] || sp.upcast || '').slice(0, 500)
          });
        });
      }
    } catch (e) {}
    out.spells = {
      ability: ['str', 'dex', 'con', 'int', 'wis', 'cha'].indexOf(abil) >= 0 ? abil : '',
      slots: slots, list: spellList
    };

    var portrait = extras && typeof extras.portrait === 'string' ? extras.portrait : '';
    if (portrait.indexOf('data:image/') === 0 && portrait.length < 2500000) out.img = portrait;

    return out;
  }

  /* ---------- Завершение: создать героя в БД и сохранить полный лист ---------- */
  async function finish() {
    await ready;
    if (!me) { location.replace('/'); return; }
    if (busy) return;
    var sheet = {};
    try { sheet = window.collectSheetData ? window.collectSheetData() : {}; } catch (e) {}
    var name = String(sheet.name || '').trim();
    var hint = document.getElementById('saveHint');
    if (!name) {
      window.dndCreateStatus('Укажите имя персонажа', true, 5000);
      var ni = document.querySelector('[data-k="name"]');
      if (ni) {
        ni.classList.add('create-required');
        try { ni.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
        setTimeout(function () { ni.focus(); }, 60);
        setTimeout(function () { ni.classList.remove('create-required'); }, 2500);
      }
      return;
    }
    busy = true;
    var btn = document.getElementById('createFinishBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Сохраняем героя…'; }
    window.dndCreateStatus('Сохраняем героя в комнату…', false, 60000);
    var extras = { portrait: '', spellState: { prepared: [], notes: {} }, diceLog: [] };
    try { extras.portrait = (0, eval)('portraitData') || ''; } catch (e) {}
    try { extras.spellState = (0, eval)('spellState') || extras.spellState; } catch (e) {}
    try { extras.diceLog = (0, eval)('diceLog') || []; } catch (e) {}
    try { serverOnline = false; } catch (e) {}
    var enc = encodeURIComponent(ROOM);
    try {
      try {
        await call('/api/rooms/' + enc + '/role', 'POST', { role: 'player' });
      } catch (e) {
        if (e.status === 403) throw new Error('Вы больше не участник этой комнаты. Вернитесь в зал комнат и войдите снова.');
        throw e;
      }
      var created = await call('/api/rooms/' + enc + '/characters', 'POST', { name: name });
      var character = created && created.character;
      var id = character && character.id;
      if (!id) throw new Error('Сервер не вернул созданного персонажа.');
      await call('/api/rooms/' + enc + '/role', 'POST', { role: 'player', characterId: id });
      var snap = await call('/api/rooms/' + enc + '/state', 'GET');
      var state = snap && snap.state;
      if (!state || !Array.isArray(state.chars)) throw new Error('Не удалось загрузить состояние комнаты.');
      var ch = null;
      for (var i = 0; i < state.chars.length; i++) if (state.chars[i] && state.chars[i].id === id) { ch = state.chars[i]; break; }
      if (!ch) throw new Error('Созданный герой не найден в комнате.');
      var patch = buildLegacyPatch(sheet, extras);
      Object.keys(patch).forEach(function (k) { ch[k] = patch[k]; });
      ch.legacySheet = { v: 1, sheet: sheet, spellState: extras.spellState, diceLog: extras.diceLog, savedAt: Date.now() };
      await call('/api/rooms/' + enc + '/state', 'PUT', { state: state, version: snap.version });
      try { localStorage.removeItem(draftKey); localStorage.removeItem('dnd-character'); } catch (e) {}
      try { sessionStorage.removeItem('dnd-show-lobby'); } catch (e) {}
      window.dndCreateStatus('Герой создан — открываем лист…', false, 60000);
      location.replace('/');
    } catch (err) {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Открыть лист и войти'; }
      window.dndCreateStatus(String(err && err.message ? err.message : err) || 'Не удалось сохранить героя', true, 60000);
      console.error('[site-create]', err);
    }
  }

  window.dndCreateFinish = finish;
  window.dndCreateBack = function () {
    try { sessionStorage.removeItem('dnd-show-lobby'); } catch (e) {}
    location.href = '/';
  };

  /* Подсказки сохранения Site («Сохранено», «Сохранение…») заменяем на честные «черновик». */
  function patchHints() {
    var hint = document.getElementById('saveHint');
    if (!hint) return;
    var fix = function () {
      // Наши сообщения (ошибка проверки, ход сохранения героя) не должны затираться
      // отложенным сохранением черновика из Site. Снимаем закрепление, как только
      // пользователь снова начал редактировать лист.
      if (Date.now() < stickyUntil) {
        if (hint.textContent !== stickyText) hint.textContent = stickyText;
        return;
      }
      if (hint.textContent === 'Сохранено') hint.textContent = 'Черновик сохранён';
      else if (hint.textContent === 'Сохранение…') hint.textContent = 'Сохраняем черновик…';
    };
    fix();
    try { new MutationObserver(fix).observe(hint, { childList: true, characterData: true, subtree: true }); } catch (e) {}
    var release = function () { stickyUntil = 0; stickyText = ''; };
    document.addEventListener('input', release, true);
    document.addEventListener('change', release, true);
    try {
      var sh = document.querySelector('[data-k="name"]');
      if (sh) sh.setAttribute('placeholder', 'Например, Айвен Сумрачный');
    } catch (e) {}
  }
  window.dndCreateStatus = function (text, isError, ttl) {
    var hint = document.getElementById('saveHint');
    stickyText = String(text || '');
    stickyUntil = Date.now() + (ttl || 5000);
    if (hint) {
      hint.textContent = stickyText;
      hint.classList.toggle('create-error', !!isError);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', patchHints);
  else patchHints();
})();
