/* Квесты — страница в оформлении player-site/Quests.html, работающая с единым состоянием комнаты.
   Мастер редактирует и сохраняет в /api/rooms/{room}/state; игрок получает только разрешённые сервером данные и смотрит их. */
'use strict';
const QP = {
  state: null, version: 0, role: 'player', roomId: '', charId: null,
  selectedId: null, dirty: false, saving: false, saveTimer: null, polling: false,
  initialized: false, flashTimer: null, baseStatus: ''
};
const QP_EL = function (id) { return document.getElementById(id); };
function QP_ESC(s) {
  return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
function QP_IS_MASTER() { return QP.role === 'master'; }
function QP_UID(prefix) { return (prefix || 'q') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function QP_STATUS(text, tone) {
  const el = QP_EL('saveHint'); if (!el) return;
  el.textContent = text;
  el.className = tone || '';
}
function QP_FLASH(text) {
  QP_STATUS(text, 'status-warn');
  clearTimeout(QP.flashTimer);
  QP.flashTimer = setTimeout(function () { QP_STATUS(QP_IS_MASTER() ? 'Сохранено' : 'Только просмотр'); }, 2400);
}
async function QP_API(path, opts) {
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

function QP_KIND(q) { return q && q.kind === 'side' ? 'side' : 'main'; }
function QP_SCOPE(q) { return q && q.scope === 'personal' ? 'personal' : 'shared'; }
function QP_TASK_DONE(t) { return !!(t && t.state === 'done'); }
function QP_CURRENT() {
  if (!QP.state || !Array.isArray(QP.state.quests)) return null;
  return QP.state.quests.find(function (q) { return q.id === QP.selectedId; }) || null;
}
function QP_CHAR_NAME(id) {
  const ch = QP.state && Array.isArray(QP.state.chars) ? QP.state.chars.find(function (c) { return c.id === id; }) : null;
  return ch ? ch.name : id;
}
function QP_OWN_NOTE(q) {
  if (!q) return '';
  if (QP_IS_MASTER()) return q.secretDesc || '';
  const ci = q.charInfo && typeof q.charInfo === 'object' && !Array.isArray(q.charInfo) ? q.charInfo : {};
  if (QP.charId && ci[QP.charId] !== undefined) return String(ci[QP.charId] || '');
  return q.secretDesc || '';
}

function QP_NORMALIZE_STATE() {
  if (!QP.state || typeof QP.state !== 'object') QP.state = {};
  if (!Array.isArray(QP.state.quests)) QP.state.quests = [];
  if (!Array.isArray(QP.state.chars)) QP.state.chars = [];
  QP.state.quests.forEach(function (q) {
    if (!q || typeof q !== 'object') return;
    if (!Array.isArray(q.tasks)) q.tasks = [];
    q.tasks.forEach(function (t) {
      if (!t.id) t.id = QP_UID('qt');
      if (t.state !== 'done' && t.state !== 'open') t.state = t.done ? 'done' : 'open';
      if (typeof t.text !== 'string') t.text = '';
    });
    if (!Array.isArray(q.charIds)) q.charIds = [];
  });
}
function QP_ENSURE_SELECTION() {
  const qs = QP.state.quests;
  if (!qs.some(function (q) { return q.id === QP.selectedId; })) QP.selectedId = qs.length ? qs[0].id : null;
}

/* Поля карточки, которых не было в локальной версии, но которые есть в единой базе. */
function QP_INSTALL_EXTRA_CONTROLS() {
  if (document.getElementById('questStatus')) return;
  const scope = QP_EL('questScope');
  const row = scope ? scope.closest('.row2') : null;
  if (row) {
    row.insertAdjacentHTML('afterend',
      '<div class="row2 quest-extra-row">' +
      '<label class="field"><span class="lbl">Статус квеста</span>' +
      '<select class="inp" id="questStatus" onchange="setQuestStatus(this.value)">' +
      '<option value="active">Активен</option><option value="done">Выполнен</option>' +
      '<option value="failed">Провален</option><option value="cancelled">Отменён</option></select></label>' +
      '<label class="field"><span class="lbl">Кому личный квест</span>' +
      '<select class="inp" id="questAssignee" onchange="setQuestAssignee(this.value)"></select></label>' +
      '</div>');
  }
  const desc = QP_EL('questDescription');
  const descLabel = desc ? desc.closest('label') : null;
  if (descLabel) {
    descLabel.insertAdjacentHTML('afterend',
      '<div class="row2 quest-extra-row">' +
      '<label class="field"><span class="lbl">Награда</span>' +
      '<input class="inp" id="questReward" maxlength="240" autocomplete="off" placeholder="Что получит отряд" oninput="setQuestExtra(\'reward\', this.value)"></label>' +
      '<div class="quest-flags"><label class="quest-flag"><input type="checkbox" id="questIssued" onchange="setQuestFlag(\'issued\', this.checked)"> <span>Выдан игрокам</span></label>' +
      '<label class="quest-flag"><input type="checkbox" id="questSecretHidden" onchange="setQuestFlag(\'secretHidden\', this.checked)"> <span>Скрывать тайные заметки от игроков</span></label></div>' +
      '</div>');
  }
}

function QP_APPLY_ROLE() {
  const master = QP_IS_MASTER();
  document.body.classList.toggle('role-master', master);
  document.body.classList.toggle('role-player', !master);
  const addBtn = document.querySelector('.add-btn');
  if (addBtn) addBtn.style.display = master ? '' : 'none';
  const del = document.querySelector('.delete-link');
  if (del) del.style.display = master ? '' : 'none';
  const notesLabel = document.querySelector('.notes-field .lbl');
  if (notesLabel) notesLabel.textContent = master ? 'Тайные заметки мастера' : 'Личные заметки';
  const notes = QP_EL('questNotes');
  if (notes) {
    notes.placeholder = master ? 'Что известно только мастеру…' : 'Что знает об этом квесте ваш герой…';
    notes.readOnly = !master;
    notes.classList.toggle('readonly', !master);
  }
  const ids = ['questTitle', 'questCustomer', 'questCountry', 'questCity', 'questDescription', 'questReward'];
  ids.forEach(function (id) {
    const el = QP_EL(id); if (!el) return;
    el.readOnly = !master; el.classList.toggle('readonly', !master);
  });
  ['questType', 'questScope', 'questStatus', 'questAssignee', 'questIssued', 'questSecretHidden'].forEach(function (id) {
    const el = QP_EL(id); if (!el) return; el.disabled = !master;
  });
  const taskInput = QP_EL('questTaskInput'); if (taskInput) taskInput.disabled = !master;
  const addForm = document.querySelector('.task-add'); if (addForm) addForm.style.display = master ? '' : 'none';
  const caption = document.querySelector('.story-panel .panel-head .sub');
  if (caption) caption.textContent = master ? 'Изменения сохраняются в базу автоматически' : 'Только просмотр — изменять квесты может мастер';
}

function questItemHtml(q) {
  const tasks = Array.isArray(q.tasks) ? q.tasks : [];
  const total = tasks.length;
  const done = tasks.filter(QP_TASK_DONE).length;
  const scope = QP_SCOPE(q) === 'shared' ? 'Общий' : 'Личный';
  const steps = total ? done + ' / ' + total : 'нет заданий';
  return '<button type="button" class="quest-item' + (q.id === QP.selectedId ? ' active' : '') + '" onclick="selectQuest(\'' + QP_ESC(q.id) + '\')">' +
    '<span class="quest-name">' + QP_ESC(q.title || 'Без названия') + '</span>' +
    '<span class="quest-meta"><span class="quest-mark ' + (QP_SCOPE(q) === 'shared' ? 'shared' : 'personal') + '">' + scope + '</span>' +
    '<span class="quest-steps">' + steps + '</span></span></button>';
}
function questGroupHtml(title, items) {
  const body = items.length ? items.map(questItemHtml).join('') : '<div class="group-empty">Пока пусто</div>';
  return '<div class="quest-group"><div class="group-title"><span>' + title + '</span><span class="counter">' + items.length + '</span></div>' + body + '</div>';
}
function renderQuestList() {
  const box = QP_EL('questList'); if (!box) return;
  const top = box.scrollTop;
  const quests = QP.state && Array.isArray(QP.state.quests) ? QP.state.quests : [];
  const main = quests.filter(function (q) { return QP_KIND(q) !== 'side'; });
  const side = quests.filter(function (q) { return QP_KIND(q) === 'side'; });
  QP_EL('questTotal').textContent = quests.length;
  box.innerHTML = questGroupHtml('Основные', main) + questGroupHtml('Побочные', side);
  box.scrollTop = top;
}
function renderQuestTasks() {
  const q = QP_CURRENT(); if (!q) return;
  const tasks = q.tasks || [];
  const done = tasks.filter(QP_TASK_DONE).length;
  QP_EL('taskProgress').textContent = tasks.length ? done + ' из ' + tasks.length : 'нет заданий';
  QP_EL('questTaskList').innerHTML = tasks.length
    ? tasks.map(function (t) {
        return '<div class="task-item' + (QP_TASK_DONE(t) ? ' done' : '') + '">' +
          '<label><input type="checkbox"' + (QP_TASK_DONE(t) ? ' checked' : '') + (QP_IS_MASTER() ? '' : ' disabled') +
          ' onchange="toggleQuestTask(\'' + QP_ESC(t.id) + '\')"><span>' + QP_ESC(t.text) + '</span></label>' +
          (QP_IS_MASTER() ? '<button class="task-del" type="button" onclick="removeQuestTask(\'' + QP_ESC(t.id) + '\')" title="Удалить задание" aria-label="Удалить задание">×</button>' : '') +
          '</div>';
      }).join('')
    : '<div class="task-empty">' + (QP_IS_MASTER() ? 'Добавьте первое задание — оно появится в списке.' : 'В этом квесте пока нет заданий.') + '</div>';
}
function renderDetails() {
  const q = QP_CURRENT();
  QP_EL('detailsEmpty').classList.toggle('hidden', !!q);
  QP_EL('detailsBody').classList.toggle('hidden', !q);
  QP_EL('storyEmpty').classList.toggle('hidden', !!q);
  QP_EL('storyBody').classList.toggle('hidden', !q);
  if (!q) return;
  QP_EL('questTitle').value = q.title || '';
  QP_EL('questType').value = QP_KIND(q);
  QP_EL('questScope').value = QP_SCOPE(q);
  QP_EL('questCustomer').value = q.giver || '';
  QP_EL('questCountry').value = q.country || '';
  QP_EL('questCity').value = q.city || '';
  QP_EL('questDescription').value = q.publicDesc || '';
  QP_EL('questNotes').value = QP_OWN_NOTE(q);
  QP_EL('questTaskInput').value = '';
  QP_EL('questStatus').value = (['active', 'done', 'failed', 'cancelled'].indexOf(q.status) >= 0 ? q.status : 'active');
  QP_EL('questReward').value = q.reward || '';
  QP_EL('questIssued').checked = q.issued !== false;
  QP_EL('questSecretHidden').checked = q.secretHidden !== false;

  const sel = QP_EL('questAssignee');
  const chars = Array.isArray(QP.state.chars) ? QP.state.chars : [];
  sel.innerHTML = chars.map(function (c) { return '<option value="' + QP_ESC(c.id) + '">' + QP_ESC(c.name || c.id) + '</option>'; }).join('') || '<option value="">Нет героев в комнате</option>';
  const own = Array.isArray(q.charIds) && q.charIds.length ? q.charIds[0] : '';
  if (own && chars.some(function (c) { return c.id === own; })) sel.value = own;
  const personal = QP_SCOPE(q) === 'personal';
  if (sel) sel.disabled = !QP_IS_MASTER() || !personal;
  sel.closest('label').style.opacity = personal ? '' : '0.55';
  document.querySelectorAll('#detailsBody .field, #detailsBody .tasks-block').forEach(function (el) { /* no-op: оставляем исходное оформление */ });
  renderQuestTasks();
  QP_APPLY_ROLE();
}
function QP_RENDER_ALL() {
  if (!QP.state) return;
  QP_ENSURE_SELECTION();
  renderQuestList();
  renderDetails();
}

function selectQuest(id) {
  if (!QP.state || !QP.state.quests.some(function (q) { return q.id === id; })) return;
  QP.selectedId = id;
  renderQuestList();
  renderDetails();
}
function setStatusUI(text, tone) { QP_STATUS(text, tone); }
function QP_SAVE_SOON() {
  if (!QP_IS_MASTER()) { QP_FLASH('Только мастер может изменять квесты.'); return; }
  QP.dirty = true;
  QP_STATUS('Сохранение…');
  clearTimeout(QP.saveTimer);
  QP.saveTimer = setTimeout(QP_FLUSH, 350);
}
async function QP_FLUSH() {
  if (!QP_IS_MASTER() || QP.saving || !QP.dirty) return;
  QP.saving = true; QP.dirty = false;
  clearTimeout(QP.saveTimer); QP.saveTimer = null;
  const snapshot = JSON.parse(JSON.stringify(QP.state));
  delete snapshot.session;
  try {
    const res = await QP_API('/api/rooms/' + encodeURIComponent(QP.roomId) + '/state', {
      method: 'PUT', body: JSON.stringify({ state: snapshot, version: QP.version })
    });
    QP.version = res.version;
    QP_STATUS('Сохранено');
  } catch (e) {
    if (e.status === 409 && e.data && e.data.state) {
      QP.state = e.data.state; QP.version = e.data.version;
      QP_NORMALIZE_STATE(); QP_ENSURE_SELECTION(); QP_RENDER_ALL();
      QP_STATUS('Загружена свежая версия из другого окна', 'status-warn');
    } else {
      QP.dirty = true;
      QP_STATUS('Ошибка сохранения: ' + (e.message || 'сеть'), 'status-warn');
      clearTimeout(QP.saveTimer); QP.saveTimer = setTimeout(QP_FLUSH, 2500);
    }
  } finally {
    QP.saving = false;
    if (QP.dirty && !QP.saveTimer) QP.saveTimer = setTimeout(QP_FLUSH, 500);
  }
}
async function QP_POLL() {
  if (!QP.initialized || QP.polling || QP.saving || QP.dirty || document.hidden) return;
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  QP.polling = true;
  try {
    const res = await QP_API('/api/rooms/' + encodeURIComponent(QP.roomId) + '/state');
    if (!QP.dirty && !QP.saving && res.version !== QP.version) {
      QP.state = res.state; QP.version = res.version; QP.role = res.role || QP.role;
      if (res.role !== 'master') QP.charId = res.charId || QP.charId;
      QP_NORMALIZE_STATE(); QP_ENSURE_SELECTION(); QP_RENDER_ALL();
      QP_STATUS(QP_IS_MASTER() ? 'Сохранено' : 'Только просмотр');
    }
  } catch (e) { /* сетевые сбои переживём — следующий опрос повторит */ }
  finally { QP.polling = false; }
}

function newQuest() {
  if (!QP_IS_MASTER()) { QP_FLASH('Только мастер может создавать квесты.'); return; }
  const chars = Array.isArray(QP.state.chars) ? QP.state.chars : [];
  const first = chars.length ? chars[0].id : null;
  const q = {
    id: QP_UID('q'), title: '', kind: 'main', scope: first ? 'personal' : 'common', charIds: first ? [first] : [],
    img: null, giver: '', country: '', city: '', tasks: [], publicDesc: '', secretDesc: '',
    status: 'active', issued: true, secretHidden: true, reward: '', charInfo: {}
  };
  QP.state.quests.unshift(q);
  QP.selectedId = q.id;
  QP_SAVE_SOON(); QP_RENDER_ALL();
  setTimeout(function () { const t = QP_EL('questTitle'); if (t) t.focus(); }, 0);
}
function deleteQuest() {
  if (!QP_IS_MASTER()) { QP_FLASH('Только мастер может удалять квесты.'); return; }
  const q = QP_CURRENT(); if (!q) return;
  if (!confirm('Удалить квест «' + (q.title || 'Без названия') + '»?')) return;
  QP.state.quests = QP.state.quests.filter(function (item) { return item.id !== q.id; });
  QP_ENSURE_SELECTION(); QP_SAVE_SOON(); QP_RENDER_ALL();
}
function setField(field, value) {
  if (!QP_IS_MASTER()) return;
  const q = QP_CURRENT(); if (!q) return;
  if (field === 'type') q.kind = value === 'side' ? 'side' : 'main';
  else if (field === 'scope') {
    q.scope = value === 'personal' ? 'personal' : 'common';
    if (q.scope === 'personal' && (!Array.isArray(q.charIds) || !q.charIds.length)) {
      const chars = Array.isArray(QP.state.chars) ? QP.state.chars : [];
      if (chars.length) q.charIds = [chars[0].id];
    }
  }
  else if (field === 'customer') q.giver = value;
  else if (field === 'description') q.publicDesc = value;
  else if (field === 'notes') q.secretDesc = value;
  else q[field] = value;
  QP_SAVE_SOON();
  renderQuestList();
  if (field === 'scope' || field === 'type') renderDetails();
}
function setQuestStatus(value) {
  if (!QP_IS_MASTER()) return;
  const q = QP_CURRENT(); if (!q) return;
  q.status = ['active', 'done', 'failed', 'cancelled'].indexOf(value) >= 0 ? value : 'active';
  QP_SAVE_SOON(); renderQuestList();
}
function setQuestAssignee(id) {
  if (!QP_IS_MASTER()) return;
  const q = QP_CURRENT(); if (!q) return;
  q.charIds = id ? [id] : [];
  QP_SAVE_SOON();
}
function setQuestExtra(field, value) {
  if (!QP_IS_MASTER()) return;
  const q = QP_CURRENT(); if (!q) return;
  if (field === 'reward') q.reward = value;
  QP_SAVE_SOON();
}
function setQuestFlag(name, value) {
  if (!QP_IS_MASTER()) return;
  const q = QP_CURRENT(); if (!q) return;
  if (name === 'issued' || name === 'secretHidden') q[name] = !!value;
  QP_SAVE_SOON(); renderQuestList();
}
function addQuestTask(event) {
  if (event) event.preventDefault();
  if (!QP_IS_MASTER()) { QP_FLASH('Только мастер может изменять задания.'); return; }
  const q = QP_CURRENT(); if (!q) return;
  const input = QP_EL('questTaskInput'); const text = input.value.trim(); if (!text) return;
  q.tasks.push({ id: QP_UID('qt'), text: text, state: 'open' });
  input.value = '';
  QP_SAVE_SOON(); renderQuestTasks(); renderQuestList(); input.focus();
}
function toggleQuestTask(id) {
  if (!QP_IS_MASTER()) return;
  const q = QP_CURRENT(); if (!q) return;
  const t = q.tasks.find(function (x) { return x.id === id; }); if (!t) return;
  t.state = QP_TASK_DONE(t) ? 'open' : 'done';
  QP_SAVE_SOON(); renderQuestTasks(); renderQuestList();
}
function removeQuestTask(id) {
  if (!QP_IS_MASTER()) return;
  const q = QP_CURRENT(); if (!q) return;
  q.tasks = q.tasks.filter(function (t) { return t.id !== id; });
  QP_SAVE_SOON(); renderQuestTasks(); renderQuestList();
}

async function initQuests() {
  QP_INSTALL_EXTRA_CONTROLS();
  QP_STATUS('Загрузка…');
  try {
    const me = await QP_API('/api/auth/me');
    if (!me || !me.authenticated || !me.session || !me.session.roomId) { location.href = '/'; return; }
    QP.roomId = me.session.roomId; QP.role = me.session.role === 'master' ? 'master' : 'player';
    QP.charId = me.session.characterId || null;
    const res = await QP_API('/api/rooms/' + encodeURIComponent(QP.roomId) + '/state');
    QP.state = res.state; QP.version = res.version; QP.role = res.role === 'master' ? 'master' : (res.role || QP.role);
    if (res.role !== 'master') QP.charId = res.charId || QP.charId;
    QP_NORMALIZE_STATE(); QP_ENSURE_SELECTION();
    QP.initialized = true;
    QP_RENDER_ALL();
    QP_STATUS(QP_IS_MASTER() ? 'Сохранено' : 'Только просмотр');
    setInterval(QP_POLL, 1700);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) QP_POLL(); });
  } catch (e) {
    QP_STATUS('Ошибка загрузки: ' + (e.message || 'сервер недоступен'), 'status-warn');
    QP_EL('detailsEmpty').classList.remove('hidden');
    QP_EL('detailsEmpty').innerHTML = '<h2>Не удалось загрузить квесты</h2><p>' + QP_ESC(e.message || 'Проверьте, что сервер запущен.') + '</p>';
  }
}
initQuests();
