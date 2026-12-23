/* Фракции — страница в оформлении player-site/Factions.html, работающая с единым состоянием комнаты.
   Мастер редактирует фракции, НПС и их видимость; игрок видит только то, что разрешил сервер, и ничего не меняет. */
'use strict';
const FP = {
  state: null, version: 0, role: 'player', roomId: '', charId: null,
  selectedFactionId: null, selectedNpcId: null,
  dirty: false, saving: false, saveTimer: null, polling: false, initialized: false, cacheTick: 0
};
function fpEl(id) { return document.getElementById(id); }
function fpEsc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
function fpMaster() { return FP.role === 'master'; }
function fpUid(prefix) { return (prefix || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function fpStatus(text, tone) {
  const el = fpEl('saveHint'); if (!el) return;
  el.textContent = text; el.className = tone || '';
}
function fpToast(text) {
  const t = fpEl('toast'); if (!t) return;
  t.textContent = text; t.classList.add('show');
  clearTimeout(fpToast._t); fpToast._t = setTimeout(function () { t.classList.remove('show'); }, 2200);
}
async function fpApi(path, opts) {
  opts = opts || {};
  const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
  if (opts.body !== undefined) { init.body = opts.body; init.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, init);
  const raw = await res.text();
  let data = null; try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
  if (res.status === 401) { location.href = '/'; throw new Error('Сессия истекла — войдите снова.'); }
  if (!res.ok) {
    const err = new Error((data && (data.error || data.message || data.title)) || ('Ошибка сервера ' + res.status));
    err.status = res.status; err.data = data; throw err;
  }
  return data;
}

function fpNormalize() {
  if (!FP.state || typeof FP.state !== 'object') FP.state = {};
  if (!Array.isArray(FP.state.factions)) FP.state.factions = [];
  if (!Array.isArray(FP.state.bestiary)) FP.state.bestiary = [];
  if (!Array.isArray(FP.state.chars)) FP.state.chars = [];
  FP.state.factions.forEach(function (f) {
    if (!Array.isArray(f.members)) f.members = [];
    if (!Array.isArray(f.visibleTo)) f.visibleTo = [];
    f.members.forEach(function (m) { if (!Array.isArray(m.players)) m.players = []; });
  });
}
function fpFaction() {
  if (!FP.state) return null;
  return FP.state.factions.find(function (f) { return f.id === FP.selectedFactionId; }) || null;
}
function fpNpc(id) {
  if (!FP.state) return null;
  return FP.state.bestiary.find(function (b) { return b.id === id; }) || null;
}
function fpCurrentMember() {
  const f = fpFaction(); if (!f) return null;
  return f.members.find(function (m) { return m.npc === FP.selectedNpcId; }) || null;
}
function fpCurrentNpc() { const m = fpCurrentMember(); return m ? fpNpc(m.npc) : null; }
function fpNpcLabel(b, fallback) {
  if (!b) return fallback || 'НПС';
  return [b.kind || b.type || 'НПС', b.type && b.kind ? b.type : ''].filter(Boolean).join(' · ');
}
function fpNpcName(b, fallbackId) {
  if (!b) return 'Неизвестный НПС (' + fallbackId + ')';
  return b.name || 'Без имени';
}
function fpCharName(id) {
  const c = FP.state && Array.isArray(FP.state.chars) ? FP.state.chars.find(function (x) { return x.id === id; }) : null;
  return c ? (c.name || id) : id;
}

/* -------- дополнительные поля (название/страна/город/публичное/тайное описание, видимость) -------- */
function fpInstallExtraControls() {
  if (fpEl('factionName')) return;
  const main = document.querySelector('.factions-main');
  const npcInfo = main ? main.querySelector('.npc-info') : null;
  if (main) {
    main.insertAdjacentHTML('afterbegin',
      '<div class="blk faction-info" id="factionInfoBlock">' +
      '<span class="lbl">Фракция</span>' +
      '<div class="npc-name-row"><input class="inp" id="factionName" maxlength="100" placeholder="Название фракции" autocomplete="off" oninput="fpOnFactionInput()"></div>' +
      '<div class="fp-two"><input class="inp" id="factionCountry" maxlength="80" placeholder="Страна / регион" oninput="fpOnFactionInput()" autocomplete="off"><input class="inp" id="factionCity" maxlength="80" placeholder="Город / место" oninput="fpOnFactionInput()" autocomplete="off"></div>' +
      '<span class="lbl fp-lbl">Открытое описание — видят игроки, которым фракция известна</span>' +
      '<textarea id="factionInfo" placeholder="Что игроки знают о фракции…" oninput="fpOnFactionInput()"></textarea>' +
      '<div id="factionMasterBlock"><span class="lbl fp-lbl">Тайные цели фракции — видит только мастер</span>' +
      '<textarea id="factionGoals" placeholder="Цели, планы и тайны фракции…" oninput="fpOnFactionInput()"></textarea>' +
      '<div class="fp-vis-head"><span class="lbl">Кому известна фракция</span><label class="fp-check"><input type="checkbox" id="factionKnown" onchange="fpToggleKnown(this.checked)"> <span>Открыта всем игрокам</span></label></div>' +
      '<div class="fp-chars" id="factionVisibleTo"></div></div>' +
      '</div>');
  }
  if (npcInfo) {
    const nameRow = npcInfo.querySelector('.npc-name-row');
    if (nameRow) nameRow.insertAdjacentHTML('afterend',
      '<div class="fp-npc-extra-row"><input class="inp" id="npcRole" maxlength="80" placeholder="Тип / роль НПС" autocomplete="off" oninput="updateNpc(); save();"></div>');
    const infoField = fpEl('npcInfo');
    if (infoField) infoField.insertAdjacentHTML('beforebegin', '<span class="lbl fp-lbl" id="npcPublicLbl">Открытое описание НПС — видят игроки</span>');
    const divider = npcInfo.querySelector('.npc-divider');
    if (divider) {
      divider.insertAdjacentHTML('beforebegin',
        '<div id="npcFullWrap"><span class="lbl fp-lbl">Тайное описание НПС — видит только мастер</span>' +
        '<textarea id="npcFull" placeholder="Тайные сведения о НПС…" oninput="updateNpc(); save();"></textarea></div>');
    }
    const divText = divider ? divider.querySelector('span') : null;
    if (divText) divText.textContent = 'Карточка НПС';
  }
  const list = document.querySelector('.factions-list .blk');
  if (list) {
    const hint = document.createElement('div'); hint.className = 'fp-list-hint'; hint.id = 'fpListHint';
    list.appendChild(hint);
  }
  // Всплывающее сообщение (toast) уже есть в разметке.
}
function fpApplyRole() {
  const master = fpMaster();
  document.body.classList.toggle('role-master', master);
  document.body.classList.toggle('role-player', !master);
  const addForm = document.querySelector('.faction-add'); if (addForm) addForm.style.display = master ? '' : 'none';
  const npcForm = document.querySelector('.npc-list-head'); if (npcForm) npcForm.style.display = master ? '' : 'none';
  const masterBlock = fpEl('factionMasterBlock'); if (masterBlock) masterBlock.style.display = master ? '' : 'none';
  const fullWrap = fpEl('npcFullWrap'); if (fullWrap) fullWrap.style.display = master ? '' : 'none';
  const listHint = fpEl('fpListHint');
  if (listHint) listHint.textContent = master ? 'Мастер видит все фракции, включая скрытые.' : 'Игрок видит только известные ему фракции и открытых НПС.';
  const title = document.querySelector('.toolbar .title'); if (title) title.textContent = 'Фракции';
  ['factionName', 'factionCountry', 'factionCity', 'factionInfo', 'factionGoals', 'factionKnown'].forEach(function (id) { const el = fpEl(id); if (el) el.disabled = !master; });
  ['npcName', 'npcRole', 'npcInfo', 'npcFull'].forEach(function (id) { const el = fpEl(id); if (el) el.readOnly = !master; });
  document.querySelectorAll('#factionVisibleTo input').forEach(function (cb) { cb.disabled = !master; });
  [['factionInfo', true], ['factionGoals', false], ['npcInfo', true], ['npcFull', false]].forEach(function (pair) {
    const el = fpEl(pair[0]); if (el) el.classList.toggle('readonly', !master);
  });
  fpStatus(master ? 'Сохранено' : 'Только просмотр');
}

/* -------- рендер -------- */
function fpRenderFactions() {
  const box = fpEl('factionItems'); if (!box) return;
  const factions = FP.state.factions || [];
  if (!factions.length) { box.innerHTML = '<div class="faction-empty">Нет фракций</div>'; return; }
  box.innerHTML = factions.map(function (f) {
    const count = (f.members || []).length;
    const badges = [];
    if (fpMaster()) {
      if (f.known === false) {
        const vis = Array.isArray(f.visibleTo) ? f.visibleTo : [];
        badges.push('<span class="fp-badge secret">' + (vis.length ? 'скрыта · ' + vis.map(fpCharName).map(fpEsc).join(', ') : 'скрыта') + '</span>');
      }
    }
    return '<div class="faction-item' + (f.id === FP.selectedFactionId ? ' active' : '') + '" onclick="selectFaction(\'' + fpEsc(f.id) + '\')">' +
      '<span class="fp-faction-name"><span class="name">' + fpEsc(f.name || 'Без названия') + '</span>' + badges.join('') + '</span>' +
      (fpMaster() ? '<button class="del" type="button" title="Удалить фракцию" aria-label="Удалить фракцию" onclick="event.stopPropagation(); delFaction(\'' + fpEsc(f.id) + '\')">×</button>' : '') +
      '<span class="fp-faction-count">' + count + ' НПС</span></div>';
  }).join('');
}
function fpRenderFactionInfo() {
  const f = fpFaction(); const master = fpMaster();
  const nameEl = fpEl('factionName'), countryEl = fpEl('factionCountry'), cityEl = fpEl('factionCity');
  const infoEl = fpEl('factionInfo'), goalsEl = fpEl('factionGoals'), knownEl = fpEl('factionKnown'), visEl = fpEl('factionVisibleTo');
  if (!f) {
    [nameEl, countryEl, cityEl, infoEl, goalsEl].forEach(function (el) { if (el) { el.value = ''; el.disabled = true; } });
    if (knownEl) { knownEl.checked = false; knownEl.disabled = true; }
    if (visEl) visEl.innerHTML = '<span class="fp-muted">Нет выбранной фракции</span>';
    return;
  }
  if (nameEl) nameEl.value = f.name || '';
  if (countryEl) countryEl.value = f.country || '';
  if (cityEl) cityEl.value = f.city || '';
  if (infoEl) infoEl.value = f.info || '';
  if (goalsEl) goalsEl.value = master ? (f.goals || '') : '';
  if (knownEl) knownEl.checked = f.known !== false;
  if (visEl) {
    const chars = FP.state.chars || [];
    const vis = Array.isArray(f.visibleTo) ? f.visibleTo : [];
    visEl.innerHTML = chars.map(function (c) {
      const on = vis.indexOf(c.id) >= 0;
      return '<label class="fp-check' + (f.known !== false ? ' dim' : '') + '"><input type="checkbox"' + (on ? ' checked' : '') +
        (master && f.known === false ? '' : ' disabled') + ' onchange="fpToggleVisibleTo(\'' + fpEsc(c.id) + '\', this.checked)"> <span>' + fpEsc(c.name || c.id) + '</span></label>';
    }).join('') || '<span class="fp-muted">В комнате нет героев</span>';
  }
  fpApplyRole();
}
function fpRenderNpcs() {
  const f = fpFaction();
  const box = fpEl('npcRows'); if (!box) return;
  const members = f && Array.isArray(f.members) ? f.members : [];
  if (!f) { box.innerHTML = '<div class="npc-empty">Сначала выберите или создайте фракцию.</div>'; return; }
  if (!members.length) { box.innerHTML = '<div class="npc-empty">' + (fpMaster() ? 'В этой фракции пока нет НПС — добавьте первого в форме выше.' : 'Открытых НПС в этой фракции нет.') + '</div>'; return; }
  box.innerHTML = members.map(function (m) {
    const b = fpNpc(m.npc); const fallback = m.name || m.npc;
    const badges = [];
    if (fpMaster()) {
      const players = Array.isArray(m.players) ? m.players : [];
      if (m.open === false) badges.push('<span class="fp-badge secret">скрыт' + (players.length ? ' · ' + players.map(fpCharName).map(fpEsc).join(', ') : '') + '</span>');
    }
    return '<div class="npc-row' + (m.npc === FP.selectedNpcId ? ' active' : '') + '" onclick="selectNpc(\'' + fpEsc(m.npc) + '\')">' +
      '<div class="fp-npc-main"><span class="name">' + fpEsc(fpNpcName(b, fallback)) + '</span>' +
      '<span class="role">' + fpEsc(b ? fpNpcLabel(b) : 'НПС') + '</span>' + badges.join('') + '</div>' +
      (fpMaster() ? '<button class="del" type="button" title="Убрать НПС из фракции" aria-label="Убрать НПС из фракции" onclick="event.stopPropagation(); delNpc(\'' + fpEsc(m.npc) + '\')">×</button>' : '') +
      '</div>';
  }).join('');
}
function fpRenderNpcInfo() {
  const f = fpFaction(); const member = fpCurrentMember(); const b = fpCurrentNpc(); const master = fpMaster();
  const name = fpEl('npcName'), role = fpEl('npcRole'), info = fpEl('npcInfo'), full = fpEl('npcFull');
  if (!f || !member || !b) {
    [name, role, info, full].forEach(function (el) { if (el) { el.value = ''; el.disabled = true; } });
    return;
  }
  name.disabled = false; role.disabled = false; info.disabled = false; full.disabled = false;
  name.value = b.name || '';
  role.value = b.kind || b.type || 'НПС';
  info.value = master ? (b.publicDesc || '') : (b.publicDesc || b.fullDesc || '');
  full.value = master ? (b.fullDesc || '') : '';
  fpApplyRole();
  // У мастера открытое описание редактируется здесь; у игрока это просто текст для чтения.
  if (info) info.readOnly = !master;
  if (full) full.readOnly = !master;
}
function fpRenderAll() {
  if (!FP.state) return;
  const fs = FP.state.factions || [];
  if (!fs.some(function (f) { return f.id === FP.selectedFactionId; })) {
    FP.selectedFactionId = fs.length ? fs[0].id : null;
    FP.selectedNpcId = null;
  }
  const f = fpFaction();
  if (f) {
    if (!f.members.some(function (m) { return m.npc === FP.selectedNpcId; })) {
      FP.selectedNpcId = f.members.length ? f.members[0].npc : null;
    }
  } else FP.selectedNpcId = null;
  fpRenderFactions();
  fpRenderFactionInfo();
  fpRenderNpcs();
  fpRenderNpcInfo();
}

/* -------- взаимодействие -------- */
function fpMessageOnly() { fpToast('Изменять фракции может только мастер.'); }
function fpOnFactionInput() {
  if (!fpMaster()) return;
  const f = fpFaction(); if (!f) return;
  f.name = fpEl('factionName').value;
  f.country = fpEl('factionCountry').value;
  f.city = fpEl('factionCity').value;
  f.info = fpEl('factionInfo').value;
  f.goals = fpEl('factionGoals').value;
  fpRenderFactions();
  // вернуть выделение, если ввод имени перерисовал список
  save();
}
function fpToggleKnown(checked) {
  if (!fpMaster()) return;
  const f = fpFaction(); if (!f) return;
  f.known = !!checked;
  if (!Array.isArray(f.visibleTo)) f.visibleTo = [];
  save(); fpRenderFactionInfo(); fpRenderFactions();
}
function fpToggleVisibleTo(charId, checked) {
  if (!fpMaster()) return;
  const f = fpFaction(); if (!f) return;
  if (!Array.isArray(f.visibleTo)) f.visibleTo = [];
  f.visibleTo = f.visibleTo.filter(function (id) { return id !== charId; });
  if (checked) f.visibleTo.push(charId);
  save(); fpRenderFactions();
}
function selectFaction(id) {
  FP.selectedFactionId = id; FP.selectedNpcId = null;
  const f = fpFaction();
  FP.selectedNpcId = f && f.members.length ? f.members[0].npc : null;
  fpRenderAll();
}
function selectNpc(id) { FP.selectedNpcId = id; fpRenderNpcs(); fpRenderNpcInfo(); }
function addFaction(event) {
  if (event) event.preventDefault();
  if (!fpMaster()) { fpMessageOnly(); return; }
  const input = fpEl('newFactionInput'); const name = input.value.trim(); if (!name) return;
  const f = { id: fpUid('f'), name: name, img: null, known: true, country: '', city: '', goals: '', info: '', members: [], visibleTo: [] };
  FP.state.factions.push(f);
  input.value = '';
  FP.selectedFactionId = f.id; FP.selectedNpcId = null;
  save(); fpRenderAll();
}
function delFaction(id) {
  if (!fpMaster()) { fpMessageOnly(); return; }
  const f = FP.state.factions.find(function (x) { return x.id === id; }); if (!f) return;
  if (!confirm('Удалить фракцию «' + (f.name || 'Без названия') + '»? Записи НПС в бестиарии останутся.')) return;
  FP.state.factions = FP.state.factions.filter(function (x) { return x.id !== id; });
  if (FP.selectedFactionId === id) FP.selectedFactionId = null;
  save(); fpRenderAll();
}
function addNpc(event) {
  if (event) event.preventDefault();
  if (!fpMaster()) { fpMessageOnly(); return; }
  const f = fpFaction(); if (!f) { fpToast('Сначала создайте или выберите фракцию.'); return; }
  const nameEl = fpEl('newNpcName'), roleEl = fpEl('newNpcRole');
  const name = nameEl.value.trim(); if (!name) return;
  const role = roleEl.value.trim() || 'НПС';
  const id = fpUid('b');
  const b = {
    id: id, name: name, kind: role, type: 'Гуманоид', cr: '0', hpMax: 10, hpCur: 10, ac: 10, speed: 30,
    portrait: { icon: 'mug' }, img: null, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    attacks: [], traits: [], fullDesc: '', publicDesc: '', attitude: {}, defenses: { resist: [], immune: [], vulnerable: [], flat: 0 }
  };
  FP.state.bestiary.push(b);
  f.members.push({ npc: id, open: true, players: [] });
  FP.selectedNpcId = id;
  nameEl.value = ''; roleEl.value = '';
  save(); fpRenderAll();
  const input = fpEl('npcFull'); if (input) input.focus();
}
function delNpc(id) {
  if (!fpMaster()) { fpMessageOnly(); return; }
  const f = fpFaction(); if (!f) return;
  const m = f.members.find(function (x) { return x.npc === id; }); if (!m) return;
  const b = fpNpc(id);
  if (!confirm('Убрать «' + (b ? b.name : id) + '» из этой фракции? Запись в бестиарии сохранится.')) return;
  f.members = f.members.filter(function (x) { return x.npc !== id; });
  if (FP.selectedNpcId === id) FP.selectedNpcId = null;
  save(); fpRenderAll();
}
/* Вызывается из oninput в исходной разметке. */
function updateNpc() {
  if (!fpMaster()) return;
  const b = fpCurrentNpc(); if (!b) return;
  const name = fpEl('npcName'), role = fpEl('npcRole'), info = fpEl('npcInfo'), full = fpEl('npcFull');
  if (name) b.name = name.value;
  if (role) b.kind = role.value.trim() || 'НПС';
  if (info) b.publicDesc = info.value;
  if (full) b.fullDesc = full.value;
  const row = document.querySelector('#npcRows .npc-row.active');
  if (row) {
    const nm = row.querySelector('.name'); if (nm) nm.textContent = b.name || 'Без имени';
    const rl = row.querySelector('.role'); if (rl) rl.textContent = fpNpcLabel(b);
  }
}

/* -------- сохранение и синхронизация -------- */
function fpSnapshot() { const s = JSON.parse(JSON.stringify(FP.state)); delete s.session; return s; }
async function fpFlush() {
  if (!fpMaster() || FP.saving || !FP.dirty) return;
  FP.saving = true; FP.dirty = false;
  clearTimeout(FP.saveTimer); FP.saveTimer = null;
  try {
    const res = await fpApi('/api/rooms/' + encodeURIComponent(FP.roomId) + '/state', { method: 'PUT', body: JSON.stringify({ state: fpSnapshot(), version: FP.version }) });
    FP.version = res.version;
    if (!FP.dirty) fpStatus('Сохранено');
  } catch (e) {
    if (e.status === 409 && e.data && e.data.state) {
      FP.state = e.data.state; FP.version = e.data.version;
      fpNormalize(); fpRenderAll(); fpStatus('Данные обновлены из другого окна', 'status-warn');
    } else {
      FP.dirty = true; fpStatus('Ошибка сохранения: ' + (e.message || 'сеть'), 'status-warn');
      clearTimeout(FP.saveTimer); FP.saveTimer = setTimeout(fpFlush, 2500);
    }
  } finally { FP.saving = false; if (FP.dirty && !FP.saveTimer) FP.saveTimer = setTimeout(fpFlush, 400); }
}
/* Совместимость с oninput="...; save()" из исходной разметки. */
function save() {
  if (!fpMaster()) return;
  FP.dirty = true; fpStatus('Сохранение…');
  clearTimeout(FP.saveTimer); FP.saveTimer = setTimeout(fpFlush, 400);
}
async function fpPoll() {
  if (!FP.initialized || FP.polling || FP.saving || FP.dirty || document.hidden) return;
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  FP.polling = true;
  try {
    const res = await fpApi('/api/rooms/' + encodeURIComponent(FP.roomId) + '/state');
    if (!FP.dirty && !FP.saving && res.version !== FP.version) {
      FP.state = res.state; FP.version = res.version;
      FP.role = res.role === 'master' ? 'master' : (res.role || FP.role);
      if (res.role !== 'master') FP.charId = res.charId || FP.charId;
      fpNormalize(); fpRenderAll(); fpStatus(fpMaster() ? 'Сохранено' : 'Только просмотр');
    }
  } catch (e) { /* повторит следующий опрос */ }
  finally { FP.polling = false; }
}

async function fpInit() {
  fpInstallExtraControls();
  fpStatus('Загрузка…');
  try {
    const me = await fpApi('/api/auth/me');
    if (!me || !me.authenticated || !me.session || !me.session.roomId) { location.href = '/'; return; }
    FP.roomId = me.session.roomId; FP.role = me.session.role === 'master' ? 'master' : 'player';
    FP.charId = me.session.characterId || null;
    const res = await fpApi('/api/rooms/' + encodeURIComponent(FP.roomId) + '/state');
    FP.state = res.state; FP.version = res.version;
    if (res.role !== 'master') FP.charId = res.charId || FP.charId;
    FP.role = res.role === 'master' ? 'master' : (res.role || FP.role);
    fpNormalize(); FP.initialized = true; fpRenderAll(); fpApplyRole();
    fpStatus(fpMaster() ? 'Сохранено' : 'Только просмотр');
    setInterval(fpPoll, 1700);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) fpPoll(); });
  } catch (e) {
    fpStatus('Ошибка загрузки: ' + (e.message || 'сервер недоступен'), 'status-warn');
    const main = document.querySelector('.factions-main');
    if (main) main.insertAdjacentHTML('afterbegin', '<div class="blk"><b>Не удалось загрузить фракции.</b><div class="fp-muted">' + fpEsc(e.message || '') + '</div></div>');
  }
}
fpInit();
