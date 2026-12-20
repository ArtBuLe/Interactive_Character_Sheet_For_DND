/* features-player.js — игровые экраны и действия игрока:
   лист, отряд, квесты, фракции/отношения, лавка (покупка через сервер), бой, журнал.
   Загружается после app.js, auth-lobby.js, features-core.js и features-master.js.
   Пишет только в свои экраны/обработчики; PNAV/PSCREENS — существующие объекты прототипа.
   Сервер отдаёт игроку санитизированное состояние: чужие листы сжаты, скрытые квесты,
   фракции, НПС и истинная пустота не приходят — здесь мы не пытаемся их «достать». */
(function () {
  'use strict';

  const meOrNull = () => { try { return myChar() || null; } catch (_) { return null; } };

  function emptySheet(title, sub, head, text) {
    return `<section class="sheet">${scrHead(title, sub)}<div class="void-box"><b>${h(head)}</b>${h(text)}</div></section>`;
  }

  /* ==================== 1. Навигация игрока ==================== */
  // Перестраиваем массив на месте (он объявлен через const в app.js).
  // Только игровые вкладки: без мастерских «Бестиарий / События / Пустота / Персонажи».
  PNAV.length = 0;
  PNAV.push(
    ['sheet', 'Лист', 'book'],
    ['party', 'Отряд', 'users'],
    ['quests', 'Квесты', 'quest'],
    ['combat', 'Бой', 'swords'],
    ['factions', 'Фракции', 'flag'],
    ['shop', 'Лавка', 'coins'],
    ['changelog', 'Журнал', 'scroll']
  );

  /* ==================== 2. Лист персонажа ==================== */
  function playerSheetScreen() {
    const c = meOrNull();
    if (!c) {
      return emptySheet(
        'Лист персонажа',
        'Здесь должен быть ваш герой, но мастер ещё не назначил вам персонажа.',
        'Персонаж не выбран',
        'Мастер ещё не назначил вам персонажа (или список персонажей пуст). Обновите страницу позже или обратитесь к мастеру.'
      );
    }
    const editable = c.editAllowed !== false;

    // Пустота: для игрока сервер уже подставляет shownPct в pct. Подстрахуемся,
    // чтобы даже при неожиданном ответе на экран не попало истинное значение.
    const ve = voidEnt(c.id);
    const shownRaw = ve.shownPct != null ? ve.shownPct : ve.pct;
    const shown = Math.max(0, Math.min(100, Math.round(Number(shownRaw) || 0)));
    if (Number(ve.pct) !== shown) ve.pct = shown;

    const sub = editable
      ? 'Вы редактируете только свой лист. Изменения автоматически сохраняются в БД; уровень, опыт и монеты меняет мастер или покупки в лавке.'
      : 'Мастер заблокировал редактирование листа: характеристики, способности и заклинания доступны только для просмотра. Заметки, инвентарь и портрет остаются вашими.';

    // Баннер о блокировке/разрешении редактирования уже рисует features-core внутри sheetHTML
    // (lockBanner: «Лист заблокирован мастером…» / «Мастер разрешил редактирование листа…»),
    // поэтому здесь второй, дублирующий баннер не выводим.

    return `<section class="sheet">${scrHead('Лист персонажа', sub)}
      ${combatBanner()}
      ${sheetHTML(c)}
      <div class="void-approx" style="margin-top:12px">
        <div class="muted" style="display:flex;align-items:flex-start;gap:6px;font-size:10px;line-height:1.5;margin-bottom:6px">${ic('eye')}<span><b style="color:var(--bright)">Примерное развитие пустоты · как вы это ощущаете</b> — точное значение знает только мастер. Ваше ощущение: примерно ${shown}%.</span></div>
        ${voidBlock(c.id, false)}
      </div>
    </section>`;
  }

  /* ==================== 3. Отряд ==================== */
  // Приблизительная оценка состояния союзника: только hpBand / hpApproxPct / hpProx.
  function readApproxPct(c) {
    let pct = null;
    const a = c.hpApproxPct;
    if (a !== null && a !== undefined && a !== '' && Number.isFinite(Number(a))) pct = Number(a);
    if (pct === null) {
      const p = c.hpProx;
      let raw = p;
      if (p && typeof p === 'object') raw = p.pct !== undefined ? p.pct : (p.percent !== undefined ? p.percent : p.value);
      if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) {
        let n = Number(raw);
        if (n > 0 && n <= 1) n *= 100; // hpProx может прийти долей 0..1
        pct = n;
      }
    }
    if (pct === null) return null;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }

  function partyBand(c) {
    const pct = readApproxPct(c);
    let label = String(c.hpBand || '').trim();
    if (!label && typeof c.hpProx === 'string' && !Number.isFinite(Number(c.hpProx))) label = c.hpProx.trim();
    if (!label && pct !== null) label = pct <= 25 ? 'при смерти' : pct <= 50 ? 'ранен' : 'цел';
    return { label, pct };
  }

  function bandChipClass(label) {
    const l = String(label || '').toLowerCase();
    if (/при смерти|тяжел|мёртв|мертв|dead|dying/.test(l)) return 'red';
    if (/ранен|wound|injured/.test(l)) return 'amber';
    if (/цел|здоров|невредим|healthy|full/.test(l)) return 'green';
    return '';
  }

  function conditionChips(c) {
    const raw = Array.isArray(c.conditions) ? c.conditions : String(c.conditions || '').split(/[,;]/);
    const list = raw.map((x) => String(x == null ? '' : x).trim()).filter((x) => x && !/^(нет|none|-|—)$/i.test(x));
    if (!list.length) return '';
    return `<div class="party-tags">${list.map((x) => `<span class="chip amber" title="Состояние персонажа">${ic('spark')} ${h(x)}</span>`).join('')}</div>`;
  }

  function ownPartyCard(c) {
    const hpPct = c.hpMax > 0 ? c.hpCur / c.hpMax : 0;
    const sub = [h(c.race), h(c.cls), c.subclass ? h(c.subclass) : '', `${Number(c.level) || 1} ур.`].filter(Boolean).join(' · ');
    const hpChip = hpPct <= 0.25 ? 'red' : hpPct <= 0.5 ? 'amber' : 'green';
    return `<div class="party-card me" data-char="${h(c.id)}" data-self="1">
      ${ava((c.portrait && c.portrait.icon) || 'user', 'party-ava', c.img || null)}
      <div style="flex:1;min-width:0">
        <h3>${h(c.name)} <span class="chip on" title="Это ваш персонаж">вы</span></h3>
        <div class="sub">${sub || 'Описание героя пока пустое'}</div>
        <div class="party-tags"><span class="chip">${ic('shield')} КД <b class="num">${Number(c.ac) || 0}</b></span><span class="chip ${hpChip}">${ic('heart')} <b class="num">${c.hpCur}/${c.hpMax}</b> ХП</span></div>
        <div class="party-hp">
          <div class="party-hp-label"><span>Хиты</span><span class="num">${c.hpCur} / ${c.hpMax}</span></div>
          ${hpBar(c.hpCur, c.hpMax)}
        </div>
        ${conditionChips(c)}
        <div style="margin-top:9px"><button class="tbtn sm primary" data-act="pnav" data-screen="sheet">${ic('book')} Открыть лист</button></div>
      </div>
    </div>`;
  }

  function allyPartyCard(c) {
    const b = partyBand(c);
    const sub = [h(c.race), h(c.cls), c.subclass ? h(c.subclass) : '', `${Number(c.level) || 1} ур.`].filter(Boolean).join(' · ');
    const hasInfo = !!b.label || b.pct !== null;
    const band = b.label ? `<span class="chip ${bandChipClass(b.label)}" title="Приблизительное состояние союзника">${ic('heart')} ${h(b.label)}</span>` : '';
    const pctChip = b.pct !== null ? `<span class="chip" title="Примерный процент хитов">≈ ${b.pct}%</span>` : '';
    const bar = b.pct !== null
      ? hpBar(b.pct, 100)
      : (b.label ? '<div class="voidbar" title="Точные хиты скрыты"><i style="width:0%"></i></div>' : '');
    return `<div class="party-card" data-char="${h(c.id)}" data-ally="1">
      ${ava((c.portrait && c.portrait.icon) || 'user', 'party-ava', c.img || null)}
      <div style="flex:1;min-width:0">
        <h3>${h(c.name)}</h3>
        <div class="sub">${sub || 'Сведения скрыты'}</div>
        <div class="party-tags">${band}${pctChip}</div>
        <div class="party-hp">
          ${hasInfo
            ? `<div class="party-hp-label"><span>Состояние</span><span class="num">${b.pct !== null ? `≈ ${b.pct}%` : 'приблизительно'}</span></div>${bar}`
            : '<div class="muted" style="font-size:10px;padding:4px 0">состояние скрыто</div>'}
        </div>
        ${conditionChips(c)}
      </div>
    </div>`;
  }

  function partyScreen() {
    const chars = Array.isArray(state.chars) ? state.chars : [];
    const me = meOrNull();
    if (!chars.length || !me) {
      return emptySheet(
        'Отряд',
        'Здесь появятся герои вашего отряда.',
        'Персонажи не найдены',
        'Мастер ещё не назначил вам персонажа или в команде пока никого нет. Обновите страницу позже.'
      );
    }
    const mine = chars.find((c) => c.id === me.id) || null;
    const allies = chars.filter((c) => c.id !== me.id);
    return `<section class="sheet">${scrHead('Отряд', 'Ваш персонаж — точно, союзники — приблизительно: вы видите лишь примерную оценку их состояния, а не точные хиты и характеристики.')}
      ${combatBanner()}
      <div class="locked-note">${ic('eye')}<span><b>Состояние союзников приблизительное.</b> Точные хиты, заметки и характеристики товарищей скрыты — их ведёт мастер и сами игроки.</span></div>
      <div class="pq-section-title">${ic('user')} Вы</div>
      <div class="party-grid" id="partyMe">${mine ? ownPartyCard(mine) : '<div class="q-empty">Ваша карточка не найдена.</div>'}</div>
      <div class="pq-section-title" style="margin-top:14px">${ic('users')} Союзники <span class="chip">${allies.length}</span></div>
      <div class="party-grid" id="partyAllies">${allies.map(allyPartyCard).join('') || '<div class="q-empty">В отряде пока никого, кроме вас.</div>'}</div>
    </section>`;
  }

  /* ==================== 4. Квесты ==================== */
  // Порядок важен: (1) личные основные, (2) общие основные, (3) личные побочные, (4) общие побочные.
  const QUEST_GROUPS = [
    { key: 'main-personal', title: 'Личные основные', icon: 'user', test: (q, me) => q.kind === 'main' && q.scope === 'personal' && (q.charIds || []).includes(me.id) },
    { key: 'main-common', title: 'Общие основные', icon: 'users', test: (q, me) => q.kind === 'main' && q.scope !== 'personal' },
    { key: 'side-personal', title: 'Личные побочные', icon: 'user', test: (q, me) => q.kind !== 'main' && q.scope === 'personal' && (q.charIds || []).includes(me.id) },
    { key: 'side-common', title: 'Общие побочные', icon: 'users', test: (q, me) => q.kind !== 'main' && q.scope !== 'personal' },
  ];

  function questCard(q, me) {
    const st = qStat(q.status);
    const tasks = Array.isArray(q.tasks) ? q.tasks : [];
    const done = tasks.filter((t) => t.state === 'done').length;
    const failed = tasks.filter((t) => t.state === 'failed').length;
    const progress = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
    const statusChip = q.status === 'done' ? 'solid' : q.status === 'failed' ? 'red' : 'on';
    const where = [q.giver, [q.country, q.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    const info = q.charInfo && me && q.charInfo[me.id] != null ? String(q.charInfo[me.id]) : '';
    const barCls = done === tasks.length ? '' : (done === 0 ? 'low' : 'warn');
    const taskRows = tasks.map((t) => {
      const isDone = t.state === 'done';
      const isFailed = t.state === 'failed';
      const cls = isDone ? 'done' : isFailed ? 'failed' : '';
      const icon = isDone ? ic('check') : isFailed ? ic('x') : '';
      const title = isDone ? 'Выполнено — нажмите, чтобы вернуть в работу' : isFailed ? 'Провалено — нажмите, чтобы вернуть в работу' : 'Нажмите, чтобы отметить выполненным';
      return `<div class="qpv-task ${cls}">
        <button type="button" class="q-task-toggle ${cls}" data-act="pq-task" data-id="${h(q.id)}" data-task="${h(t.id)}" aria-pressed="${isDone ? 'true' : 'false'}" aria-label="${title}" title="${title}">${icon}</button>
        <span>${h(t.text)}</span>
      </div>`;
    }).join('');
    return `<div class="blk pq-card" data-quest="${h(q.id)}" data-status="${h(q.status)}">
      <div class="pq-head">
        ${q.img ? `<span class="pq-img"><img src="${h(q.img)}" alt=""></span>` : ''}
        <div style="flex:1;min-width:0">
          <div class="cp-chips" style="margin-bottom:5px"><span class="chip ${statusChip}">${ic(st[2])} ${h(st[1])}</span><span class="chip">${q.kind === 'main' ? 'Основной' : 'Побочный'}</span><span class="chip">${q.scope === 'personal' ? 'Личный' : 'Общий'}</span></div>
          <b>${h(q.title)}</b>
          <div class="where">${where ? `${ic('pin')} ${h(where)}` : 'Заказчик и место не указаны'}</div>
        </div>
      </div>
      <p>${h(q.publicDesc) || 'Мастер ещё не добавил открытое описание.'}</p>
      ${tasks.length ? `<div class="qpv-tasks">${taskRows}</div>` : '<div class="muted" style="font-size:9.5px">Заданий в квесте пока нет.</div>'}
      ${tasks.length ? `<div class="party-hp" style="margin-top:2px">
        <div class="party-hp-label"><span>Прогресс заданий</span><span class="num">${done} / ${tasks.length}${failed ? ` · провалено ${failed}` : ''}</span></div>
        <div class="hpbar ${barCls}"><i style="width:${progress}%"></i></div>
      </div>` : ''}
      ${q.reward ? `<div class="reward">${ic('coins')} <b>Награда:</b> ${h(q.reward)}</div>` : ''}
      ${info ? `<div class="charinfo"><b>${ic('user')} Личная информация${q.scope === 'common' ? ' для вас' : ''}</b><div>${h(info)}</div></div>` : ''}
      ${(!q.secretHidden && q.secretDesc) ? `<div class="qpv-secret"><b>Открытые заметки мастера</b>${h(q.secretDesc)}</div>` : ''}
    </div>`;
  }

  function questsScreen() {
    const me = meOrNull();
    if (!me) {
      return emptySheet(
        'Квесты',
        'Личные и общие задания отряда.',
        'Персонаж не выбран',
        'Квесты привязаны к вашему персонажу. Мастер ещё не назначил вам героя — как только это случится, задания появятся здесь.'
      );
    }
    // Показываем только то, что реально пришло от сервера (он уже отфильтровал невыданные и скрытые).
    const all = (Array.isArray(state.quests) ? state.quests : []).filter((q) => q && q.status !== 'cancelled');
    const groups = QUEST_GROUPS.map((g) => ({ key: g.key, title: g.title, icon: g.icon, list: all.filter((q) => g.test(q, me)) }));
    const shown = groups.reduce((n, g) => n + g.list.length, 0);
    const body = shown
      ? groups.filter((g) => g.list.length).map((g) => `<div class="pq-section" data-quest-group="${g.key}">
          <div class="pq-section-title">${ic(g.icon)} ${g.title} <span class="chip">${g.list.length}</span></div>
          <div class="pq-grid">${g.list.map((q) => questCard(q, me)).join('')}</div>
        </div>`).join('')
      : '<div class="void-box"><b>Квестов пока нет</b>Мастер ещё не выдал вам ни одного задания. Когда квест появится, он сразу отобразится здесь.</div>';
    return `<section class="sheet">${scrHead('Квесты', 'Личные и общие задания отряда: сначала основные, затем побочные. Отмечайте выполнение задач — в БД сохраняется только отметка, остальные поля квеста ведёт мастер.')}
      ${combatBanner()}
      <div class="locked-note">${ic('check')}<span><b>Отметка задания сохраняется в БД.</b> Нажмите на квадрат слева от задачи, чтобы отметить её выполненной; повторное нажатие вернёт задачу в работу.</span></div>
      <div class="pq-sorted">${body}</div>
    </section>`;
  }

  // Отметка задачи: меняем ТОЛЬКО task.state (open ⇄ done), ничего больше в квесте не трогаем.
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-act="pq-task"]') : null;
    if (!btn) return;
    e.preventDefault();
    const q = (state.quests || []).find((x) => String(x.id) === String(btn.dataset.id));
    if (!q) return toast('Квест не найден — возможно, мастер его изменил. Обновите экран.', 'danger');
    const t = (q.tasks || []).find((x) => String(x.id) === String(btn.dataset.task));
    if (!t) return toast('Задание не найдено — возможно, мастер изменил квест. Обновите экран.', 'danger');
    const next = t.state === 'open' ? 'done' : 'open';
    t.state = next;
    save();
    render();
    toast(next === 'done' ? 'Задание отмечено выполненным. Отметка сохраняется в БД.' : 'Задание возвращено в работу. Отметка сохраняется в БД.');
  });

  /* ==================== 5. Фракции и отношение НПС ==================== */
  function attitudeClass(label) {
    const l = String(label || '').trim().toLowerCase();
    if (l === 'враждебен' || /враждеб|ненавист|hostile/.test(l)) return 'hostile';
    if (l === 'насторожен' || /насторож|wary/.test(l)) return 'wary';
    if (l === 'дружелюбен' || /друж|friendly/.test(l)) return 'friendly';
    if (l === 'предан' || /предан|devoted/.test(l)) return 'devoted';
    return 'neutral';
  }

  // Та же шкала, что DndDefense.attitude, — на случай, если модуль защит недоступен.
  function localAttitude(raw) {
    const n = Number(raw) || 0;
    if (n <= -50) return { label: 'враждебен', cls: 'hostile' };
    if (n < 0) return { label: 'насторожен', cls: 'wary' };
    if (n < 30) return { label: 'нейтрален', cls: 'neutral' };
    if (n < 70) return { label: 'дружелюбен', cls: 'friendly' };
    return { label: 'предан', cls: 'devoted' };
  }

  // Сервер может прислать и attitudeLabel, и attitude{charId:число} — поддерживаем оба варианта.
  function npcAttitude(npc, me) {
    const dd = window.DndDefense || null;
    const id = me ? me.id : null;
    let raw = null;
    if (npc && npc.attitude && typeof npc.attitude === 'object') {
      if (id != null && Object.prototype.hasOwnProperty.call(npc.attitude, id)) raw = Number(npc.attitude[id]);
    } else if (npc && typeof npc.attitude === 'number') {
      raw = npc.attitude;
    }
    let info = null;
    if (raw !== null && Number.isFinite(raw)) {
      info = dd && typeof dd.attitude === 'function' ? dd.attitude(raw) : localAttitude(raw);
    }
    const serverLabel = npc && npc.attitudeLabel != null ? String(npc.attitudeLabel).trim() : '';
    // Если сервер прислал готовую подпись — берём её (и класс по ней), иначе считаем по числу через DndDefense.
    const label = serverLabel || (info ? info.label : '');
    if (!label) return { label: '', cls: '', html: '' };
    const cls = serverLabel ? attitudeClass(serverLabel) : (info && info.cls ? info.cls : 'neutral');
    return { label, cls, html: `<span class="att-label ${cls}">${h(label)}</span>` };
  }

  // Открытые лично вам участники фракции (open=true или players содержит вашего PC).
  function factionMembers(f, me) {
    const id = me ? me.id : null;
    const out = [];
    const seen = new Set();
    (Array.isArray(f && f.members) ? f.members : []).forEach((m) => {
      if (!m) return;
      const visible = m.open === true || (id != null && Array.isArray(m.players) && m.players.includes(id));
      if (!visible) return;
      const b = bestById(m.npc);
      if (b && !seen.has(b.id)) { seen.add(b.id); out.push(b); }
    });
    return out;
  }

  function factionsScreen() {
    const me = meOrNull();
    if (!me) {
      return emptySheet(
        'Фракции',
        'Известные вам фракции и те их члены, которых мастер открыл.',
        'Персонаж не выбран',
        'Известность фракций привязана к вашему персонажу. Мастер ещё не назначил вам героя.'
      );
    }
    const factions = Array.isArray(state.factions) ? state.factions : [];
    if (!factions.length) {
      return `<section class="sheet">${scrHead('Фракции', 'Известные вам фракции и те их члены, которых мастер открыл. Всё остальное — за ширмой.')}
        ${combatBanner()}
        <div class="void-box"><b>Фракции скрыты</b>Мастер ещё не открыл вам ни одной фракции. Всё остальное — за ширмой.</div>
      </section>`;
    }
    // state.factions уже отфильтрован сервером (known / visibleTo) — используем как есть.
    const f = factions.find((x) => x.id === UI.pFaction) || factions[0];
    UI.pFaction = f.id;
    const members = factionMembers(f, me);
    const npc = members.find((b) => b.id === UI.pNpc) || members[0] || null;
    UI.pNpc = npc ? npc.id : null;

    const list = factions.map((x) => {
      const n = factionMembers(x, me).length;
      return `<button type="button" class="fac-item ${x.id === f.id ? 'on' : ''}" data-act="pf-select" data-id="${h(x.id)}" aria-pressed="${x.id === f.id}">${x.img ? ava('', 'fac-ava', x.img) : ava('flag', 'fac-ava')}<b>${h(x.name)}</b><span class="chip" title="Открытых вам НПС">${n} НПС</span></button>`;
    }).join('');

    const place = [f.country, f.city].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
    const infoHTML = `<div class="blk" style="display:flex;gap:10px;align-items:flex-start">
      ${f.img ? ava('', '', f.img, 'width:64px;height:64px;flex:none') : ''}
      <div style="min-width:0">
        <span class="lbl" style="margin-bottom:5px">${ic('pin')} ${place ? h(place) : 'Местоположение неизвестно'}</span>
        <h3 style="color:var(--bright);font-size:16px;font-weight:700">${h(f.name)}</h3>
        <p style="color:var(--text);font-size:11px;margin-top:6px">${h(f.info) || 'Мастер ещё не добавил описание фракции.'}</p>
        <div class="muted" style="font-size:9px;margin-top:6px">${ic('eye')} Открыто вам: ${members.length} НПС. Скрытые члены и замыслы фракции остаются за ширмой.</div>
      </div>
    </div>`;

    let npcHTML;
    if (npc) {
      const att = npcAttitude(npc, me);
      npcHTML = `<div class="blk">
        <div class="blk-head" style="margin:-7px -7px 9px;padding:7px 8px">${ic('user')}<b>${h(npc.name)}</b><span class="chip" style="margin-left:auto">${h(npc.type || 'НПС')}</span></div>
        <div class="npc-card">
          ${ava((npc.portrait && npc.portrait.icon) || 'user', '', npc.img || null)}
          <div style="min-width:0">
            <span class="lbl" style="margin-bottom:5px">${ic('eye')} Открытая информация</span>
            <p>${h(npc.publicDesc) || 'Мастер ещё не добавил описание.'}</p>
            <div style="margin-top:10px">
              <span class="lbl" style="margin-bottom:4px">Примерное отношение</span>
              <div class="cp-chips" style="align-items:center">${att.html || '<span class="att-label neutral">неизвестно</span>'}<span class="muted" style="font-size:9px">Это примерное отношение — истинные чувства персонаж может скрывать.</span></div>
            </div>
          </div>
        </div>
      </div>`;
    } else {
      npcHTML = `<div class="void-box"><b>НПС не открыты</b>Мастер ещё не показал вам никого из этой фракции. Их отношение и подробности остаются за ширмой.</div>`;
    }

    const listHTML = `<div class="blk" style="padding:0">
      <div class="blk-head">${ic('users')}<b>Открытые НПС</b><span class="count">${members.length}</span></div>
      <div class="npc-strip">${members.map((b) => `<button type="button" class="npc-chip ${npc && b.id === npc.id ? 'on' : ''}" data-act="pn-select" data-id="${h(b.id)}">${ava((b.portrait && b.portrait.icon) || 'user', '', b.img || null)}<span>${h(b.name)}</span></button>`).join('') || '<span class="muted" style="font-size:10px">Пусто.</span>'}</div>
    </div>`;

    return `<section class="sheet">${scrHead('Фракции', 'Известные вам фракции и те их члены, которых мастер открыл. Всё остальное — за ширмой: скрытые НПС, их статы и замыслы фракции вам не показываются.')}
      ${combatBanner()}
      <div class="pfac-grid">
        <div class="blk" style="padding:0">
          <div class="blk-head">${ic('flag')}<b>Известные фракции</b><span class="count">${factions.length}</span></div>
          <div style="padding:6px">${list}</div>
        </div>
        <div class="col">
          ${infoHTML}
          ${npcHTML}
          ${listHTML}
        </div>
      </div>
    </section>`;
  }

  /* ==================== 6. Лавка: покупка через сервер ==================== */
  // Визуал pShop из app.js оставляем, но submit формы buy перехватываем в capture-фазе
  // и отправляем POST /api/rooms/{id}/buy; локальный «прототипный» списатель денег не срабатывает.
  function buyErrorText(err) {
    if (!err) return 'неизвестная ошибка';
    if (err.message) return String(err.message);
    if (err.data && err.data.error) return String(err.data.error);
    return 'неизвестная ошибка';
  }

  let buyBusy = false;
  document.addEventListener('submit', async (e) => {
    const form = e.target && e.target.closest ? e.target.closest('form[data-form="buy"]') : null;
    if (!form) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (buyBusy) return;
    const pick = UI.buyItem || {};
    const shopId = pick.shopId;
    const itemId = pick.itemId;
    const roomId = window.DndAPI && DndAPI.sync ? DndAPI.sync.roomId : null;
    if (!shopId || !itemId) return toast('Не удалось определить товар — откройте карточку товара заново.', 'danger');
    if (!roomId) return toast('Комната не выбрана — покупка недоступна.', 'danger');
    const shop = shopById(shopId);
    const it = shop && shop.items.find((i) => i.id === itemId);
    if (!it) return toast('Товар не найден — возможно, его уже раскупили. Обновите лавку.', 'danger');
    let qty = parseInt(form.querySelector('.stepper input') && form.querySelector('.stepper input').value, 10);
    if (!Number.isFinite(qty) || qty < 1) qty = 1;
    if (Number(it.avail) > 0) qty = Math.min(qty, Number(it.avail));

    buyBusy = true;
    const btn = document.querySelector('#modal-root button[type="submit"]');
    const oldText = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = 'Покупка…'; }

    let res;
    try {
      res = await DndAPI.api(`/api/rooms/${encodeURIComponent(roomId)}/buy`, { method: 'POST', body: { shopId, itemId, qty } });
    } catch (err) {
      if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = oldText; }
      toast('Покупка не удалась: ' + h(buyErrorText(err)), 'danger');
      // Подтянем актуальные остатки/кошелёк, если сервер отказал (например, товар уже раскупили).
      try { if (DndAPI.pullNow) DndAPI.pullNow().catch(() => {}); } catch (_) { /* ignore */ }
      return;
    } finally {
      buyBusy = false;
    }

    // Успех: применяем серверное состояние (кошелёк, инвентарь, остаток в лавке, версия) и закрываем окно.
    const name = it.name;
    const price = Number(it.price) || 0;
    UI.buyItem = null;
    try {
      if (res && res.state) DndAPI.applyServerResponse(res);
      else {
        if (res && res.version != null) DndAPI.sync.version = res.version;
        if (DndAPI.pullNow) await Promise.resolve(DndAPI.pullNow()).catch(() => {});
      }
    } catch (err) {
      // Покупка уже прошла на сервере — не показываем ложную ошибку, просто перечитаем состояние.
      try { if (DndAPI.pullNow) await Promise.resolve(DndAPI.pullNow()).catch(() => {}); } catch (_) { /* ignore */ }
    }
    closeModal();
    const total = Math.round(qty * price * 100) / 100;
    toast(`Куплено: ${h(name)} × ${qty}${total ? ` за ${total} зм` : ''}. Предмет добавлен в инвентарь.`);
  }, true);

  /* ==================== 7. Бой ==================== */
  // Боевой экран остаётся из app.js (combatScreen(true)) + доработки features-core
  // (цель, защиты, типы урона, заклинания по имени). Добавляем только короткую подсказку.
  const combatHintHTML = `<div class="blk player-combat-hint" style="margin-top:10px;padding:8px 10px;color:var(--muted);font-size:10px;line-height:1.6">${ic('bolt')} <b style="color:var(--bright)">Как проходит ход:</b> в свой ход у вас есть <b>действие</b> (атака или заклинание), <b>бонусное действие</b> и <b>реакция</b>, а также <b>перемещение</b> — 5 футов за клетку. Выберите цель в панели, затем нажмите на оружие или заклинание; когда всё сделано — «Завершить ход». Зелёная / жёлтая / красная обводка фишек — примерное состояние по ХП.</div>`;
  PSCREENS.combat = function () {
    const html = combatScreen(true);
    if (typeof html !== 'string' || !html) return html;
    return html.includes('</section>') ? html.replace(/<\/section>\s*$/, combatHintHTML + '</section>') : html + combatHintHTML;
  };

  /* ==================== Регистрация экранов ==================== */
  PSCREENS.sheet = playerSheetScreen;
  PSCREENS.party = partyScreen;
  PSCREENS.quests = questsScreen;
  PSCREENS.factions = factionsScreen;

  // Лавка: визуал pShop из app.js, но с пустым состоянием, если персонаж не выбран.
  const baseShopScreen = PSCREENS.shop || pShop;
  PSCREENS.shop = function () {
    if (!meOrNull()) {
      return emptySheet('Лавка', 'Торговля доступна, когда у вас есть персонаж.', 'Персонаж не выбран', 'Мастер ещё не назначил вам героя — кошелёк и инвентарь появятся вместе с ним.');
    }
    return baseShopScreen();
  };
  // PSCREENS.changelog уже установлен features-core (changelogScreen) — не переопределяем.

  /* ==================== 8. Страховка пустого отряда ==================== */
  // app.js в render() обращается к myChar().name для чипа сессии. Если у игрока вдруг нет
  // ни одного персонажа, штатный render упадёт до вызова нашего экрана — показываем пустое
  // состояние сами, не меняя app.js. В обычном случае работает оригинальный render.
  function playerNoCharFallback() {
    try {
      const room = (state.rooms || []).find((r) => r.id === state.activeRoom);
      const chip = document.getElementById('sessChip');
      if (chip) chip.innerHTML = `<span class="year">${ic('user')}<span>Игрок${room ? ' · ' + h(room.name) : ''}</span></span>`;
      const nav = document.getElementById('nav');
      if (nav) nav.innerHTML = PNAV.map(([id, n, i]) => `<button class="tbtn ${state.playerScreen === id ? 'on' : ''}" data-act="pnav" data-screen="${id}">${ic(i)} ${n}</button>`).join('');
      const sb = document.getElementById('sessBtns');
      if (sb) sb.innerHTML = `<button class="tbtn sm" data-act="session-switch">${ic('reset')} Сменить роль</button><button class="tbtn sm" data-act="session-exit">${ic('door')} Выйти</button>`;
      const db = document.getElementById('diceBtn');
      if (db) db.style.display = '';
      const el = document.getElementById('screen');
      if (!el) return;
      const id = state.playerScreen || 'sheet';
      const titles = { sheet: 'Лист персонажа', party: 'Отряд', quests: 'Квесты', combat: 'Бой', factions: 'Фракции', shop: 'Лавка', changelog: 'Журнал' };
      // Экраны листа/отряда/квестов/фракций/лавки сами умеют рисовать пустое состояние без персонажа.
      const ownScreens = { sheet: playerSheetScreen, party: partyScreen, quests: questsScreen, factions: factionsScreen, shop: PSCREENS.shop };
      const fallbackEmpty = () => emptySheet(titles[id] || 'Лист персонажа', 'Ваш персонаж ещё не выбран.', 'Персонаж не выбран', 'Мастер ещё не назначил вам персонажа (или список персонажей пуст). Обновите страницу позже или обратитесь к мастеру.');
      if (id === 'changelog' && typeof window.changelogScreen === 'function') {
        el.innerHTML = window.changelogScreen();
      } else if (id === 'combat') {
        let html = '';
        try { html = PSCREENS.combat ? PSCREENS.combat() : ''; } catch (_) { html = ''; }
        el.innerHTML = html || fallbackEmpty();
      } else if (ownScreens[id]) {
        let html = '';
        try { html = ownScreens[id](); } catch (_) { html = ''; }
        el.innerHTML = html || fallbackEmpty();
      } else {
        el.innerHTML = fallbackEmpty();
      }
      el.classList.remove('in'); void el.offsetWidth; el.classList.add('in');
    } catch (_) { /* последний рубеж: не даём странице упасть */ }
  }

  // app.js repairState (fixAb) добавляет способностям боевых токенов self:false и res:null.
  // Сервер в MergePlayerState сравнивает combat «как есть» и, если ход не игрока, отвечает
  // 403 «Сейчас не ваш ход.» на ЛЮБОЕ сохранение (даже заметок/инвентаря), т.к. видит различие.
  // Снимаем только эти дефолты: undefined ведёт себя так же, как false/null (a.self, a.res != null),
  // зато клиентский снимок combat снова совпадает с серверным и не блокирует обычные сохранения.
  function canonicalizeTokenAbilities() {
    try {
      const tokens = state && state.combat && Array.isArray(state.combat.tokens) ? state.combat.tokens : [];
      for (const t of tokens) {
        const abs = t && Array.isArray(t.abilities) ? t.abilities : [];
        for (const a of abs) {
          if (!a || typeof a !== 'object') continue;
          if (a.self === false) delete a.self;
          if (a.res === null) delete a.res;
        }
      }
    } catch (_) { /* не критично */ }
  }

  try {
    const origRender = render;
    if (typeof origRender === 'function' && !origRender.__playerNullSafe) {
      const safeRender = function () {
        canonicalizeTokenAbilities();
        try {
          return origRender.apply(this, arguments);
        } catch (err) {
          if (typeof isPlayer === 'function' && isPlayer() && !meOrNull()) {
            playerNoCharFallback();
            return;
          }
          throw err;
        }
      };
      safeRender.__playerNullSafe = true;
      window.render = safeRender;
      try { render = safeRender; } catch (_) { /* глобальная привязка уже обновлена через window */ }
    }
  } catch (_) { /* если перехват не удался — штатный render продолжает работать */ }
})();
