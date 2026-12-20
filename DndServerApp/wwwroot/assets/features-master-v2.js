/* features-master-v2.js — мастерские экраны «Квесты» и «Фракции» в том же
   визуальном языке, что и игровые (features-player.js / стиль листа Site):
   карточки квестов, карточки фракций и НПС. Мастерские возможности сохранены:
   редактирование полей идёт через те же data-bind/data-act, что и раньше,
   а «Расширенный редактор» открывает прежний плотный экран без потери функций.
   Загружается последним, после features-player.js. */
(function () {
  'use strict';

  const asArr = (x) => (Array.isArray(x) ? x : []);
  const str = (x) => (x == null ? '' : String(x));
  const shortName = (name) => str(name).split(' ')[0] || str(name);

  const legacyFactions = SCREENS.factions;
  const legacyQuests = SCREENS.quests;
  const DD = window.DndDefense || { attitudeBadge: (v) => `${Number(v) > 0 ? '+' : ''}${Number(v) || 0}` };

  function legacyBar(html, act, text) {
    const bar = `<div class="mf-legacy-bar">${ic('sliders')}<span>${text}</span><button type="button" class="tbtn sm primary" data-act="${act}" data-mode="0">${ic('arrow-left')} Вернуться к оформлению игрока</button></div>`;
    return String(html).replace('<section class="sheet">', '<section class="sheet">' + bar);
  }

  function facChip(f) {
    const vis = asArr(f.visibleTo);
    if (f.known) return `<span class="chip on">${ic('eye')} всем</span>`;
    if (vis.length) return `<span class="chip amber">${ic('eye-off')} ${vis.length} гер.</span>`;
    return `<span class="chip red">${ic('ban')} скрыта</span>`;
  }

  /* ==================== ФРАКЦИИ — карточки как у игрока ==================== */
  function masterFactionsV2() {
    if (UI.mfLegacyFactions) return legacyBar(legacyFactions(), 'mf-factions-legacy', 'Расширенный редактор фракций — эмблема, загрузка картинок и плотная админ-вёрстка.');
    const editing = !!UI.mfFactionsEdit;
    const createBtn = `<button type="button" class="tbtn primary" data-act="fac-create">${ic('plus')} Создать фракцию</button>`;
    const editBtn = editing
      ? `<button type="button" class="tbtn primary" data-act="mf-factions-edit-toggle" data-mode="0">${ic('check')} Готово</button>${createBtn}`
      : `<button type="button" class="tbtn primary" data-act="mf-factions-edit-toggle" data-mode="1">${ic('edit')} Редактировать</button>`;
    const factions = asArr(state.factions);
    factions.forEach((f) => {
      f.visibleTo = asArr(f.visibleTo);
      f.members = asArr(f.members);
      f.members.forEach((m) => { m.players = asArr(m.players); });
    });
    const chars = asArr(state.chars);
    const f = facById(UI.facId) || factions[0] || null;
    if (f) UI.facId = f.id;

    const list = factions.map((x) => {
      const vis = asArr(x.visibleTo);
      const cls = x.known ? 'on' : (vis.length ? 'amber' : 'red');
      const names = vis.map((id) => shortName((charById(id) || {}).name || id)).join(', ');
      return `<button type="button" class="fac-item ${f && x.id === f.id ? 'on' : ''}" data-act="fac-select" data-id="${h(x.id)}" title="${x.known ? 'Фракция известна всем игрокам' : (vis.length ? 'Фракция известна только: ' + h(names) : 'Фракция скрыта от игроков')}">${x.img ? ava('', 'fac-ava', x.img) : ava('flag', 'fac-ava')}<b>${h(x.name)}</b><span class="chip ${cls}">${ic(x.known ? 'eye' : (vis.length ? 'eye-off' : 'ban'))} ${x.known ? 'всем' : (vis.length ? 'избранным' : 'скрыта')}</span></button>`;
    }).join('');

    if (!f) {
      return `<section class="sheet">${scrHead('Фракции', 'Фракции, их состав и видимость. Оформление — как у игроков; редактировать может только мастер.', editBtn)}
        <div class="void-box"><b>Фракций пока нет</b>Создайте первую фракцию — она появится здесь в виде карточки, как у игроков.</div>
      </section>`;
    }

    const members = asArr(f.members);
    const npcs = members.map((m) => ({ m, b: bestById(m.npc) })).filter((x) => x.b);
    let sel = npcs.find((x) => x.b.id === UI.mfNpc) || npcs[0] || null;
    UI.mfNpc = sel ? sel.b.id : null;

    const visChips = chars.map((c) => {
      const on = asArr(f.visibleTo).includes(c.id);
      return `<button type="button" class="pchar-chip ${on ? 'on' : ''}" data-act="fac-vis-player" data-fac="${h(f.id)}" data-char="${h(c.id)}" title="${on ? 'Фракция известна этому герою — нажмите, чтобы скрыть' : 'Фракция скрыта от этого героя — нажмите, чтобы открыть'}: ${h(c.name)}">${h(shortName(c.name))}${on ? ' ✓' : ''}</button>`;
    }).join('');
    const place = [f.country, f.city].map(str).filter(Boolean).join(', ');

    const infoCard = !editing
      ? `<div class="blk mf-info-card mf-read">
          <div class="mf-info-top">
            ${f.img ? ava('', '', f.img, 'width:76px;height:76px;flex:none') : ava('flag', '', null, 'width:76px;height:76px;flex:none')}
            <div style="flex:1;min-width:0">
              <span class="lbl" style="margin-bottom:5px">${ic('pin')} ${place ? h(place) : 'Место не указано'}</span>
              <h2 class="mf-ro-title">${h(f.name) || 'Без названия'}</h2>
              <p class="mf-ro-text">${h(f.info) || 'Мастер пока не добавил описание.'}</p>
            </div>
          </div>
          ${f.goals ? `<details class="mf-secret mf-ro-secret"><summary>${ic('lock')} Заметки мастера · цели фракции (игроки не видят)</summary><div class="mf-ro-text">${h(f.goals)}</div></details>` : ''}
        </div>`
      : `<div class="blk mf-info-card">
      <div class="mf-info-top">
        ${f.img ? ava('', '', f.img, 'width:76px;height:76px;flex:none') : ava('flag', '', null, 'width:76px;height:76px;flex:none')}
        <div style="flex:1;min-width:0">
          <span class="lbl" style="margin-bottom:5px">${ic('pin')} ${place ? h(place) : 'Место не указано'}</span>
          <label class="mf-field"><span class="lbl">Название фракции</span><input class="inp mf-title-input" data-bind="factions.${h(f.id)}.name" value="${h(f.name)}" placeholder="Название фракции"></label>
          <div class="mf-grid2">
            <label class="mf-field"><span class="lbl">Страна</span><input class="inp" data-bind="factions.${h(f.id)}.country" value="${h(f.country)}" placeholder="Страна"></label>
            <label class="mf-field"><span class="lbl">Город</span><input class="inp" data-bind="factions.${h(f.id)}.city" value="${h(f.city)}" placeholder="Город"></label>
          </div>
        </div>
      </div>
      <label class="mf-field" style="margin-top:10px"><span class="lbl">Открытое описание · видят игроки, если фракция им известна</span><textarea class="inp mf-ta" data-bind="factions.${h(f.id)}.info" spellcheck="false" rows="3" placeholder="Коротко о фракции…">${h(f.info)}</textarea></label>
      <details class="mf-secret"><summary>${ic('lock')} Заметки мастера · цели фракции (игроки не видят)</summary><textarea class="inp mf-ta" data-bind="factions.${h(f.id)}.goals" spellcheck="false" rows="3" placeholder="Тайные цели и замыслы…">${h(f.goals)}</textarea></details>
    </div>`;

    const visCard = !editing ? '' : `<div class="blk mf-block">
      <div class="blk-head" style="margin:-8px -8px 8px;padding:7px 9px">${ic('eye')}<b>Кому известна фракция</b><span style="margin-left:auto">${facChip(f)}</span></div>
      <label class="switch"><input type="checkbox" data-type="bool" data-bind="factions.${h(f.id)}.known" ${f.known ? 'checked' : ''}><i></i><b>Открыть фракцию всем игрокам</b></label>
      <div class="vis-row" style="margin-top:7px"><span class="vlabel">Или только выбранным героям:</span>${visChips || '<span class="muted" style="font-size:9px">героев нет</span>'}</div>
      <div class="locked-note" style="margin-top:8px">${ic('shield')} <span>${f.known ? 'Сейчас фракция <b>известна всем</b>. Отметки героев сохраняются и сработают, если снять общую известность.' : (asArr(f.visibleTo).length ? 'Фракция <b>известна только отмеченным героям</b> — остальные игроки её не увидят.' : 'Фракция <b>скрыта от игроков</b>. Откройте её всем или отмеченным героям.')}</span></div>
    </div>`;

    let npcCard = '';
    if (sel) {
      const b = sel.b;
      const m = sel.m;
      const att = (b.attitude && typeof b.attitude === 'object') ? b.attitude : {};
      const attBadges = chars.map((c) => {
        const v = clamp(Math.round(Number(att[c.id]) || 0), -100, 100);
        return `<span class="charbadge" title="Отношение к ${h(c.name)}: ${v}">${h(shortName(c.name))} ${DD.attitudeBadge(v)}</span>`;
      }).join('');
      const pChips = chars.map((c) => {
        const on = asArr(m.players).includes(c.id);
        return `<button type="button" class="pchar-chip ${on ? 'on' : ''}" data-act="fac-mem-player" data-fac="${h(f.id)}" data-npc="${h(b.id)}" data-char="${h(c.id)}" title="${on ? 'НПС виден герою — нажмите, чтобы скрыть' : 'НПС скрыт от героя — нажмите, чтобы открыть'}: ${h(c.name)}">${h(shortName(c.name))}${on ? ' ✓' : ''}</button>`;
      }).join('');
      const npcControls = editing ? `<div class="mf-npc-controls">
          <div class="vis-row"><span class="vlabel">Виден героям:</span>${pChips || '<span class="muted" style="font-size:9px">героев нет</span>'}</div>
          <div class="mf-btn-row">
            <button type="button" class="tbtn sm eye-btn ${m.open ? 'on' : ''}" data-act="fac-member-eye" data-fac="${h(f.id)}" data-npc="${h(b.id)}" title="${m.open ? 'НПС открыт всем игрокам — нажмите, чтобы скрыть' : 'НПС скрыт от всех, кроме отмеченных героев — нажмите, чтобы открыть всем'}">${ic(m.open ? 'eye' : 'eye-off')} ${m.open ? 'Виден всем' : (asArr(m.players).length ? 'Только отмеченным' : 'Скрыт от всех')}</button>
            <button type="button" class="tbtn sm" data-act="best-open" data-id="${h(b.id)}">${ic('edit')} Карточка НПС · отношение</button>
            <button type="button" class="tbtn sm danger" data-act="fac-member-del" data-fac="${h(f.id)}" data-npc="${h(b.id)}" title="Убрать НПС из фракции">${ic('trash')} Убрать</button>
          </div>
        </div>` : '';
      npcCard = `<div class="blk mf-block">
        <div class="blk-head" style="margin:-8px -8px 8px;padding:7px 9px">${ic('user')}<b>${h(b.name)}</b><span class="chip" style="margin-left:auto">${h(b.type || 'НПС')} · CR ${h(b.cr)}</span></div>
        <div class="npc-card mf-npc-card">
          ${ava((b.portrait && b.portrait.icon) || 'user', '', b.img || null)}
          <div style="min-width:0">
            <span class="lbl" style="margin-bottom:5px">${ic('eye')} Открытая информация</span>
            <p class="mf-npc-desc">${h(b.publicDesc) || 'Мастер ещё не добавил описание.'}</p>
            <div style="margin-top:9px"><span class="lbl" style="margin-bottom:4px">Отношение к героям</span><div class="cp-chips">${attBadges || '<span class="muted" style="font-size:9px">героев нет</span>'}</div></div>
          </div>
        </div>
        ${npcControls}
      </div>`;
    }

    const strip = `<div class="blk mf-block" style="padding:0">
      <div class="blk-head">${ic('users')}<b>НПС во фракции</b><span class="count">${npcs.length}</span></div>
      <div class="npc-strip">${npcs.map(({ m, b }) => `<button type="button" class="npc-chip ${sel && sel.b.id === b.id ? 'on' : ''}" data-act="mf-npc" data-id="${h(b.id)}" title="${m.open ? 'Виден всем игрокам' : (asArr(m.players).length ? 'Виден отмеченным героям' : 'Скрыт от игроков')}">${ava((b.portrait && b.portrait.icon) || 'user', '', b.img || null)}<span>${h(b.name)}</span></button>`).join('') || '<span class="muted" style="font-size:10px">Во фракции пока никого нет — добавьте НПС из бестиария.</span>'}</div>
      ${editing ? `<div class="mf-add"><select class="inp" id="facAddSel">${asArr(state.bestiary).filter((b) => !members.some((m) => m.npc === b.id)).map((b) => `<option value="${h(b.id)}">${h(b.name)} · ${h(b.kind)}</option>`).join('') || '<option value="">Все НПС уже во фракции</option>'}</select><button type="button" class="tbtn sm" data-act="fac-add" data-fac="${h(f.id)}">${ic('plus')} Добавить НПС</button></div>` : ''}
    </div>`;

    return `<section class="sheet">${scrHead('Фракции', 'Фракции и их состав в том же оформлении, что видят игроки. Мастер видит все фракции и скрытые сведения, а редактирование открывается отдельной кнопкой.', editBtn)}
      ${combatBanner()}
      <div class="pfac-grid">
        <div class="blk" style="padding:0">
          <div class="blk-head">${ic('flag')}<b>Фракции</b><span class="count">${factions.length}</span></div>
          <div style="padding:6px">${list}</div>
          ${editing ? `<div class="q-list-foot"><button type="button" class="tbtn wide" data-act="fac-create">${ic('plus')} Создать фракцию</button></div>
          <div style="padding:0 9px 9px"><div class="locked-note" style="margin:0">${ic('eye-off')} <span>Скрытые фракции и НПС игроки не видят — сервер вырезает их из их состояния. <button type="button" class="mf-link" data-act="mf-factions-legacy" data-mode="1">Расширенный редактор: эмблема и загрузка</button></span></div></div>` : `<div style="padding:0 9px 9px"><div class="locked-note" style="margin:0">${ic('lock')} <span>Вы видите все фракции и скрытые заметки. Редактирование скрыто кнопкой <b>«Редактировать»</b> вверху.</span></div></div>`}
        </div>
        <div class="col mf-col">
          ${infoCard}
          ${visCard}
          ${npcCard || `<div class="void-box"><b>НПС не добавлены</b>Выберите НПС из бестиария в карточке ниже — он появится здесь так же, как его увидят игроки.</div>`}
          ${strip}
        </div>
      </div>
    </section>`;
  }

  /* ==================== КВЕСТЫ — карточки как у игрока ==================== */
  function masterQuestCard(q) {
    const st = qStat(q.status);
    const tasks = asArr(q.tasks);
    const done = tasks.filter((t) => t.state === 'done').length;
    const failed = tasks.filter((t) => t.state === 'failed').length;
    const progress = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
    const statusChip = q.status === 'done' ? 'solid' : q.status === 'failed' ? 'red' : (q.status === 'cancelled' ? 'red' : 'on');
    const where = [q.giver, [q.country, q.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    const barCls = done === tasks.length ? '' : (done === 0 ? 'low' : 'warn');
    const taskRows = tasks.map((t) => {
      const cls = t.state === 'done' ? 'done' : (t.state === 'failed' ? 'failed' : '');
      const icon = cls === 'done' ? ic('check') : (cls === 'failed' ? ic('x') : '');
      return `<div class="qpv-task ${cls}"><span class="q-task-toggle ${cls}" aria-hidden="true">${icon}</span><span>${h(t.text)}</span></div>`;
    }).join('');
    const people = asArr(q.charIds).map((id) => shortName((charById(id) || {}).name || id)).join(', ');
    const issueChip = q.issued ? '<span class="chip green">выдан игрокам</span>' : '<span class="chip amber">не выдан</span>';
    const peopleChip = (q.scope === 'personal' || people) ? `<span class="chip">${ic('user')} ${h(people || 'личный')}</span>` : '';
    return `<div class="blk pq-card mf-quest-card" data-quest="${h(q.id)}" data-status="${h(q.status)}">
      <div class="pq-head">
        ${q.img ? `<span class="pq-img"><img src="${h(q.img)}" alt=""></span>` : ''}
        <div style="flex:1;min-width:0">
          <div class="cp-chips" style="margin-bottom:5px"><span class="chip ${statusChip}">${ic(st[2])} ${h(st[1])}</span><span class="chip">${q.kind === 'main' ? 'Основной' : 'Побочный'}</span><span class="chip">${q.scope === 'personal' ? 'Личный' : 'Общий'}</span>${issueChip}${peopleChip}</div>
          <b>${h(q.title)}</b>
          <div class="where">${where ? `${ic('pin')} ${h(where)}` : 'Заказчик и место не указаны'}</div>
        </div>
      </div>
      <p>${h(q.publicDesc) || 'Открытое описание пока не заполнено.'}</p>
      ${tasks.length ? `<div class="qpv-tasks">${taskRows}</div>` : '<div class="muted" style="font-size:9.5px">Заданий в квесте пока нет.</div>'}
      ${tasks.length ? `<div class="party-hp" style="margin-top:2px"><div class="party-hp-label"><span>Прогресс заданий</span><span class="num">${done} / ${tasks.length}${failed ? ` · провалено ${failed}` : ''}</span></div><div class="hpbar ${barCls}"><i style="width:${progress}%"></i></div></div>` : ''}
      ${q.reward ? `<div class="reward">${ic('coins')} <b>Награда:</b> ${h(q.reward)}</div>` : ''}
      ${q.secretDesc ? `<div class="qpv-secret"><b>${ic('lock')} Заметки мастера${q.secretHidden ? ' · скрыты от игроков' : ' · открыты игрокам'}</b>${h(q.secretDesc)}</div>` : ''}
      ${UI.mfQuestEdit ? `<div class="mf-quest-actions">
        <button type="button" class="tbtn sm primary" data-act="mf-quest-edit" data-id="${h(q.id)}">${ic('edit')} Редактировать</button>
        <button type="button" class="tbtn sm ${q.issued ? 'on' : ''}" data-act="q-issue" data-id="${h(q.id)}" title="${q.issued ? 'Скрыть квест от игроков' : 'Показать квест игрокам'}">${ic('send')} ${q.issued ? 'Отозвать' : 'Выдать'}</button>
        <button type="button" class="tbtn sm ${q.status === 'done' ? 'on' : ''}" data-act="q-status" data-id="${h(q.id)}" data-status="done" title="Переключить статус «Выполнен»">${ic('check')} Выполнен</button>
        <button type="button" class="tbtn sm ${q.status === 'failed' ? 'danger' : ''}" data-act="q-status" data-id="${h(q.id)}" data-status="failed" title="Переключить статус «Провален»">${ic('x')} Провален</button>
        <button type="button" class="tbtn sm ${q.status === 'cancelled' ? 'danger' : ''}" data-act="q-status" data-id="${h(q.id)}" data-status="cancelled" title="Переключить статус «Отменён»">${ic('ban')} Отменён</button>
      </div>` : ''}
    </div>`;
  }

  function masterQuestsV2() {
    if (UI.mfQuestLegacy) return legacyBar(legacyQuests(), 'mf-quests-legacy', 'Редактор квеста — поля, задания, описание, уведомления. Выберите нужный квест и вернитесь к карточкам, когда закончите.');
    const editing = !!UI.mfQuestEdit;
    const editBtn = editing
      ? `<button type="button" class="tbtn primary" data-act="mf-quest-edit-toggle" data-mode="0">${ic('check')} Готово</button><button type="button" class="tbtn primary" data-act="q-add">${ic('plus')} Создать квест</button>`
      : `<button type="button" class="tbtn primary" data-act="mf-quest-edit-toggle" data-mode="1">${ic('edit')} Редактировать</button>`;
    const all = asArr(state.quests);
    const groups = [
      { key: 'main-personal', title: 'Личные основные', icon: 'user', test: (q) => q.kind === 'main' && q.scope === 'personal' && asArr(q.charIds).length > 0 },
      { key: 'main-common', title: 'Общие основные', icon: 'users', test: (q) => q.kind === 'main' && !(q.scope === 'personal' && asArr(q.charIds).length > 0) },
      { key: 'side-personal', title: 'Личные побочные', icon: 'user', test: (q) => q.kind !== 'main' && q.scope === 'personal' && asArr(q.charIds).length > 0 },
      { key: 'side-common', title: 'Общие побочные', icon: 'users', test: (q) => q.kind !== 'main' && !(q.scope === 'personal' && asArr(q.charIds).length > 0) },
    ];
    const body = all.length
      ? groups.map((g) => {
        const list = all.filter((q) => q && g.test(q));
        if (!list.length) return '';
        return `<div class="pq-section" data-quest-group="${g.key}"><div class="pq-section-title">${ic(g.icon)} ${g.title} <span class="chip">${list.length}</span></div><div class="pq-grid mf-quest-grid">${list.map(masterQuestCard).join('')}</div></div>`;
      }).join('')
      : '<div class="void-box"><b>Квестов пока нет</b>Создайте первый квест — он появится здесь карточкой, как у игроков. Пока квест не выдан, игроки его не видят.</div>';
    return `<section class="sheet">${scrHead('Квесты', 'Все квесты кампании в том же оформлении, что видят игроки. Мастер видит все квесты и скрытые заметки; создание, выдача и отметки открываются отдельной кнопкой.', editBtn)}
      ${combatBanner()}
      ${editing
        ? `<div class="locked-note">${ic('edit')}<span><b>Режим редактирования мастера.</b> «Редактировать» открывает карточку квеста для правки. Кнопки статуса и выдачи сохраняют изменения в БД сразу же. <button type="button" class="mf-link" data-act="mf-quests-legacy" data-mode="1">Расширенный редактор</button></span></div>`
        : `<div class="locked-note">${ic('lock')}<span><b>Вы мастер.</b> Показаны все квесты и скрытые заметки мастера. Чтобы менять квесты, нажмите <b>«Редактировать»</b> вверху.</span></div>`}
      <div class="pq-sorted mf-quests">${body}</div>
    </section>`;
  }

  SCREENS.factions = masterFactionsV2;
  SCREENS.quests = masterQuestsV2;

  /* ==================== ЛАВКА — витрина в духе игрового экрана ====================
     По умолчанию мастер видит витрину в том же оформлении, что и игроки:
     список лавок слева, карточки товаров справа. Кнопка «Редактировать лавку»
     открывает прежний плотный редактор (цены, сток, создание товаров и лавок). */
  const legacyShop = SCREENS.shop;
  function masterShopV2() {
    if (UI.mfShopEdit) {
      return legacyBar(legacyShop(), 'mf-shop-edit', 'Редактор лавки мастера — создание лавок и товаров, цены, наличие, авторесток и игровые дни.');
    }
    const shops = asArr(state.shops);
    const bar = `<div class="mf-legacy-bar mf-master-bar">${ic('box')}<span><b>Лавка глазами игрока.</b> Мастер видит все лавки и полный ассортимент; цены, наличие и товары меняются в редакторе лавки.</span><button type="button" class="tbtn sm primary" data-act="mf-shop-edit" data-mode="1">${ic('edit')} Редактировать лавку</button></div>`;
    if (!shops.length) {
      return `<section class="sheet">${bar}${scrHead('Лавка', 'Торговля в этой комнате пока не открыта. Мастер может создать первую лавку в редакторе.')}<div class="void-box"><b>Лавки закрыты</b>Мастер ещё не открыл торговлю.</div></section>`;
    }
    const s = shopById(UI.shopTpl) || shops[0];
    UI.shopTpl = s.id;
    const items = asArr(s.items).map((it) => `<div class="shop-item ${it.avail === 0 ? 'out' : ''}" data-item="${h(it.id)}">
      ${it.img ? `<span class="thumb"><img src="${h(it.img)}" alt=""></span>` : ava(it.icon || 'box')}
      <b>${h(it.name)}</b><div class="pr"><span>${h(String(it.price))} зм</span><span>${it.avail > 0 ? 'в наличии ' + h(String(it.avail)) : 'нет'}</span></div></div>`).join('');
    const tpls = shops.map((t) => `<button type="button" class="tpl ${t.id === s.id ? 'on' : ''}" data-act="shop-tpl" data-id="${h(t.id)}">${ava(t.icon || 'box')}<span class="tname">${h(t.name)}</span><span class="tcount">${asArr(t.items).filter((i) => i.avail > 0).length}</span></button>`).join('');
    return `<section class="sheet">${bar}${scrHead('Лавка', 'Витрина в том же оформлении, что видят игроки: выберите лавку слева и посмотрите товары. Мастер видит все позиции, включая закончившиеся.')}
      ${combatBanner()}
      <div class="shop-grid">
        <div class="col">
          <div class="blk" style="padding:0"><div class="blk-head">${ic('box')}<b>Список лавок</b><span class="count">${shops.length}</span></div><div class="tpl-list">${tpls}</div></div>
          <div class="locked-note">${ic('lock')}<span><b>Вы мастер.</b> Витрина только для просмотра. Чтобы добавить товары, изменить цены или наличие, нажмите <b>«Редактировать лавку»</b> вверху.</span></div>
        </div>
        <div class="blk" style="padding:0">
          <div class="pool-head">${ava(s.icon || 'box')}<div><h3>${h(s.name)}</h3><div class="agg">${asArr(s.items).filter((i) => i.avail > 0).length} позиций в наличии</div></div></div>
          ${s.description ? `<div class="mf-shop-desc">${h(s.description)}</div>` : ''}
          <div class="shop-items">${items || '<div class="void-box">Лавка пуста.</div>'}</div>
        </div>
      </div>
    </section>`;
  }
  SCREENS.shop = masterShopV2;

  /* ==================== БОЙ — тот же вид, что у игрока ====================
     По умолчанию мастер видит игровое поле боя (без плотной панели мастера).
     Кнопка «Редактировать бой» открывает прежний экран мастера со всеми
     сценами, картой, инициативой и заготовками; «Готово» возвращает вид игрока. */
  const legacyCombat = SCREENS.combat;
  function masterCombatV2() {
    if (UI.mfCombatEdit) {
      return legacyBar(legacyCombat(), 'mf-combat-edit', 'Редактор боя мастера — сцены, карта, участники, инициатива и параметры фишек.');
    }
    const bar = `<div class="mf-legacy-bar mf-master-bar">${ic('swords')}<span><b>Вид боя глазами игрока — только просмотр.</b> Мастер видит поле и участников; чтобы менять сцены, карту, фишки и ходы, откройте редактор боя.</span><button type="button" class="tbtn sm primary" data-act="mf-combat-edit" data-mode="1">${ic('edit')} Редактировать бой</button></div>`;
    return String(combatScreen(true)).replace('<section class="sheet">', '<section class="sheet mf-combat-view">' + bar);
  }
  SCREENS.combat = masterCombatV2;

  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'mf-npc') {
      UI.mfNpc = btn.dataset.id;
      render();
    } else if (act === 'mf-quest-edit') {
      UI.questId = btn.dataset.id;
      UI.mfQuestLegacy = true;
      render();
    } else if (act === 'mf-factions-legacy') {
      UI.mfLegacyFactions = btn.dataset.mode === '1';
      render();
    } else if (act === 'mf-quests-legacy') {
      UI.mfQuestLegacy = btn.dataset.mode === '1';
      render();
    } else if (act === 'mf-factions-edit-toggle') {
      UI.mfFactionsEdit = btn.dataset.mode === '1';
      UI.mfLegacyFactions = false;
      render();
    } else if (act === 'mf-quest-edit-toggle') {
      UI.mfQuestEdit = btn.dataset.mode === '1';
      UI.mfQuestLegacy = false;
      render();
    } else if (act === 'mf-combat-edit') {
      UI.mfCombatEdit = btn.dataset.mode === '1';
      render();
    } else if (act === 'mf-shop-edit') {
      UI.mfShopEdit = btn.dataset.mode === '1';
      render();
    }
  });

  // app.js обрабатывает [data-bind] только на change; в карточках мастера сохраняем и по мере ввода.
  document.addEventListener('input', function (e) {
    const el = e.target && e.target.closest ? e.target.closest('.mf-info-card [data-bind], .mf-block [data-bind]') : null;
    if (!el) return;
    const path = el.dataset.bind || '';
    if (!path.startsWith('factions.')) return;
    setBind(el);
  });
})();
