/* Бестиарий v2 — единый лист существа/НПС в оформлении листа персонажа.
   Данные — state.bestiary; все правки мастера сохраняются в общую БД комнаты. */
(function () {
  'use strict';
  const DD = window.DndDefense;
  const DMG_TYPES = window.DMG_TYPES || ['огонь', 'холод', 'электричество', 'кислота', 'яд', 'некротика', 'излучение', 'дробящий', 'колющий', 'рубящий', 'психический', 'силовое поле', 'звук'];
  const ICONS = ['ghost', 'wolf', 'skull', 'witch', 'feather', 'mug', 'staff', 'sword'];
  const ICON_NAMES = { ghost: 'Призрак', wolf: 'Волк', skull: 'Череп', witch: 'Ведьма', feather: 'Перо', mug: 'Кружка', staff: 'Посох', sword: 'Клинок' };
  const GLYPH = { ghost: 'Призрак', wolf: 'Волк', skull: 'Череп', witch: 'Ведьма', feather: 'Перо', mug: 'Кружка', staff: 'Посох', sword: 'Клинок' };
  const bv = { ready: false };

  function bvN(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  function bvClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function bvEnsure(b) {
    let changed = false;
    if (!b.abilities || typeof b.abilities !== 'object') { b.abilities = {}; changed = true; }
    for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha']) {
      if (!Number.isFinite(Number(b.abilities[k]))) { b.abilities[k] = 10; changed = true; }
    }
    b.portrait = (b.portrait && typeof b.portrait === 'object') ? b.portrait : { icon: 'skull' };
    if (!b.portrait.icon || ICONS.indexOf(b.portrait.icon) < 0) { b.portrait.icon = 'skull'; }
    if (!b.attitude || typeof b.attitude !== 'object') { b.attitude = {}; changed = true; }
    if (!Array.isArray(b.attacks)) { b.attacks = []; changed = true; }
    if (!Array.isArray(b.traits)) { b.traits = []; changed = true; }
    else b.traits.forEach(t => { if (t.dmgType == null) t.dmgType = ''; });
    if (b.kind == null) { b.kind = 'Существо'; changed = true; }
    if (b.type == null) { b.type = 'Нежить'; changed = true; }
    if (b.cr == null) { b.cr = '1'; changed = true; }
    if (b.hpMax == null) { b.hpMax = Math.max(1, bvN(b.hpCur, 10)); changed = true; }
    if (b.hpCur == null) { b.hpCur = b.hpMax; changed = true; }
    if (b.ac == null) { b.ac = 10; changed = true; }
    if (b.speed == null) { b.speed = 30; changed = true; }
    if (b.publicDesc == null) { b.publicDesc = ''; changed = true; }
    if (b.fullDesc == null) { b.fullDesc = ''; changed = true; }
    if (!b.defenses || typeof b.defenses !== 'object') { b.defenses = DD ? DD.empty() : { resist: [], immune: [], vulnerable: [], flat: 0 }; changed = true; }
    if (DD) { const d = DD.norm(b.defenses); if (Array.isArray(d.resist) !== Array.isArray(b.defenses.resist)) { b.defenses = d; changed = true; } }
    return changed;
  }

  function bvPortraitInner(b) {
    if (b.img) return '<img src="' + h(b.img) + '" alt="">';
    return ic((b.portrait && b.portrait.icon) || 'skull');
  }
  function bvAva(b, extra) {
    return '<span class="ava ' + (extra || '') + '">' + bvPortraitInner(b) + '</span>';
  }

  function bvAbilityBlock(b, a) {
    const v = bvClamp(Math.round(bvN(b.abilities[a.id], 10)), 1, 30);
    return '<div class="blk ability bv-ability">' +
      '<span class="lbl">' + h(a.n) + '</span>' +
      '<div class="ab-row"><div class="mod" data-bmod="' + a.id + '" title="Модификатор">' + fm(mod(v)) + '</div>' +
      '<input class="inp score" type="number" min="1" max="30" data-type="num" data-bind="best.' + b.id + '.abilities.' + a.id + '" value="' + v + '"></div>' +
      '<div class="ab-labels"><span class="lbl">модификатор</span><span class="lbl">значение</span></div>' +
      '</div>';
  }

  function bvDmgOptions(selected) {
    return '<option value="">— тип —</option>' + DMG_TYPES.map(function (t) {
      return '<option value="' + h(t) + '"' + (t === selected ? ' selected' : '') + '>' + h(t) + '</option>';
    }).join('');
  }

  function bvDefensesHTML(b) {
    const d = DD.norm(b.defenses);
    const field = function (key, label, val, ph) {
      return '<label class="field"><span class="lbl">' + label + '</span><input class="inp" data-best-def="' + key + '" data-id="' + b.id + '" value="' + h(val) + '" placeholder="' + ph + '" autocomplete="off"></label>';
    };
    return '<div class="blk bv-panel" data-best-defs>' +
      '<span class="lbl bv-panel-title">' + ic('shield') + ' Защиты и типы урона</span>' +
      '<div class="def-chips" data-best-defchips>' + DD.chips(d, true) + '</div>' +
      '<div class="def-grid">' +
      field('resist', 'Сопротивления (урон ×½)', d.resist.join(', '), 'например: огонь, холод') +
      field('immune', 'Иммунитеты (урона нет)', d.immune.join(', '), 'например: яд, некротика') +
      field('vulnerable', 'Уязвимости (урон ×2)', d.vulnerable.join(', '), 'например: излучение') +
      '<label class="field"><span class="lbl">Плоский срез урона (−N)</span><input class="inp" type="number" min="0" step="1" data-best-def="flat" data-id="' + b.id + '" value="' + d.flat + '"></label>' +
      '</div>' +
      '<div class="bv-muted">Типы: ' + DMG_TYPES.join(' · ') + '. Вводите через запятую. Порядок расчёта: иммунитет → сопротивление/уязвимость → плоский срез.</div>' +
      '</div>';
  }

  function bvAttitudeHTML(b) {
    const chars = Array.isArray(state.chars) ? state.chars : [];
    const att = (b.attitude && typeof b.attitude === 'object') ? b.attitude : {};
    const rows = chars.map(function (c) {
      let v = Number(att[c.id]); if (!Number.isFinite(v)) v = 0;
      v = bvClamp(Math.round(v), -100, 100);
      return '<div class="att-row" data-att-row="' + c.id + '">' +
        bvAva(c) +
        '<span class="att-name" title="' + h(c.name) + '">' + h(c.name) + '</span>' +
        '<input type="range" min="-100" max="100" step="1" value="' + v + '" data-best-att="' + c.id + '" data-id="' + b.id + '" aria-label="Отношение к ' + h(c.name) + '">' +
        '<span class="att-val num" data-att-val="' + c.id + '">' + (v > 0 ? '+' : '') + v + '</span>' +
        '<span data-att-badge="' + c.id + '">' + DD.attitudeBadge(v) + '</span>' +
        '</div>';
    }).join('');
    return '<div class="blk bv-panel" data-best-atts>' +
      '<span class="lbl bv-panel-title">' + ic('users') + ' Отношение НПС к игрокам</span>' +
      '<div class="bv-muted">−100 — враждебен, 0 — нейтрален, +100 — предан. Значение хранится для каждого героя отдельно; игрок видит только отношение к своему персонажу.</div>' +
      '<div class="bv-att-rows">' + (rows || '<div class="q-empty">В отряде нет героев — отношение задавать некому.</div>') + '</div>' +
      '</div>';
  }

  function bvSheetHTML(b) {
    const ab1 = AB.filter(function (a) { return a.col === 1; }).map(function (a) { return bvAbilityBlock(b, a); }).join('');
    const ab2 = AB.filter(function (a) { return a.col !== 1; }).map(function (a) { return bvAbilityBlock(b, a); }).join('');
    const dexMod = mod(bvN(b.abilities.dex, 10));
    const hpCur = Math.max(0, Math.round(bvN(b.hpCur, 0)));
    const hpMax = Math.max(1, Math.round(bvN(b.hpMax, 1)));
    const iconOptions = ICONS.map(function (i) {
      return '<option value="' + i + '"' + (b.portrait.icon === i ? ' selected' : '') + '>' + (ICON_NAMES[i] || i) + '</option>';
    }).join('');
    const publicDesc = b.publicDesc == null ? '' : b.publicDesc;
    const fullDesc = b.fullDesc == null ? '' : b.fullDesc;
    const id = b.id;
    return '<div class="sheet bv-sheet" data-best-sheet="' + id + '">' +
      '<div class="sheet-top">' +
        '<div class="blk main-info">' +
          '<label><span class="lbl">Имя существа или НПС</span><input class="inp" data-bind="best.' + id + '.name" value="' + h(b.name || '') + '" maxlength="80" autocomplete="off"></label>' +
          '<div class="row2">' +
            '<label><span class="lbl">Кто это</span><select class="inp" data-bind="best.' + id + '.kind"><option' + (b.kind === 'Существо' ? ' selected' : '') + '>Существо</option><option' + (b.kind === 'НПС' ? ' selected' : '') + '>НПС</option></select></label>' +
            '<label><span class="lbl">Тип</span><input class="inp" data-bind="best.' + id + '.type" value="' + h(b.type || '') + '" maxlength="60" autocomplete="off"></label>' +
          '</div>' +
        '</div>' +
        '<div class="level-box"><div class="level-circle bv-cr" title="Опасность (CR)"><input type="text" data-bind="best.' + id + '.cr" value="' + h(String(b.cr == null ? '' : b.cr)) + '" maxlength="6" aria-label="Опасность CR"><span class="lbl">Опасность CR</span></div></div>' +
        '<div class="ac-shield"><svg viewBox="0 0 96 114" aria-hidden="true"><path d="M2 2H94V70L48 112L2 70Z"></path></svg>' +
          '<span class="lbl shield-label">Класс защиты</span>' +
          '<input class="ac" type="number" min="0" max="40" data-type="num" data-bind="best.' + id + '.ac" value="' + Math.round(bvN(b.ac, 10)) + '" aria-label="Класс защиты">' +
        '</div>' +
        '<div class="blk vitality bv-vitality">' +
          '<div><div class="vcap">Хиты</div><div class="hp-grid bv-hp-grid">' +
            '<label><input class="inp" type="number" min="0" step="1" data-type="num" data-bind="best.' + id + '.hpCur" value="' + hpCur + '"><span class="lbl">Текущие</span></label>' +
            '<label><input class="inp" type="number" min="1" step="1" data-type="num" data-bind="best.' + id + '.hpMax" value="' + hpMax + '"><span class="lbl">Максимум</span></label>' +
          '</div></div>' +
          '<div><div class="vcap">Скорость</div><input class="inp bv-vital-input" type="number" min="0" step="5" data-type="num" data-bind="best.' + id + '.speed" value="' + Math.round(bvN(b.speed, 30)) + '"><span class="lbl bv-vital-cap">футов</span></div>' +
          '<div><div class="vcap">Инициатива</div><div class="bv-init" data-bv-init>' + fm(dexMod) + '</div><span class="lbl bv-vital-cap">модификатор Ловкости</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="logo-strip"><span></span><span>Dungeon Master Short</span><span></span></div>' +
      '<div class="page1-main bv-body">' +
        '<div class="col bv-col">' +
          '<div class="abilities-cols bv-abilities">' +
            '<div class="ab-col">' + ab1 + '</div>' +
            '<div class="ab-col">' + ab2 + '</div>' +
          '</div>' +
          '<div class="blk bv-panel bv-portrait-panel">' +
            '<span class="lbl bv-panel-title">' + ic('image') + ' Портрет существа или НПС</span>' +
            '<div class="bv-portrait-frame" id="best-sigil">' + bvPortraitInner(b) + '</div>' +
            '<div class="bv-imgpick-row">' + imgPick('best.' + id, b.img, 52) + '<span class="bv-muted">Нажмите на рамку, чтобы загрузить картинку.</span></div>' +
            '<label class="bv-field"><span class="lbl">Сигил (если нет картинки)</span><select class="inp" data-bind="best.' + id + '.portrait.icon">' + iconOptions + '</select></label>' +
          '</div>' +
        '</div>' +
        '<div class="col bv-col">' +
          '<div class="blk bv-panel">' +
            '<span class="lbl bv-panel-title">' + ic('swords') + ' Оружие и атаки</span>' +
            '<div class="tbl-scroll"><table class="tbl weapons bv-weapons"><thead><tr><th>Название</th><th>Бонус к атаке</th><th>Урон</th><th>Тип урона</th><th></th></tr></thead><tbody id="batk-list">' + bestAtkRows(b) + '</tbody></table></div>' +
            '<button type="button" class="tbtn sm bv-addrow" data-act="batk-add" data-id="' + id + '">' + ic('plus') + ' Атака</button>' +
          '</div>' +
          '<div class="blk bv-panel">' +
            '<span class="lbl bv-panel-title">' + ic('spark') + ' Способности и умения</span>' +
            '<div class="tbl-scroll"><table class="tbl bv-traits"><thead><tr><th style="width:22%">Название</th><th>Описание</th><th style="width:90px">Стоимость</th><th style="width:58px">Заряды</th><th style="width:28px"></th></tr></thead><tbody id="btrait-list">' + bestTraitRows(b) + '</tbody></table></div>' +
            '<button type="button" class="tbtn sm bv-addrow" data-act="btrait-add" data-id="' + id + '">' + ic('plus') + ' Способность</button>' +
          '</div>' +
          '<div class="blk bv-panel">' +
            '<span class="lbl bv-panel-title">' + ic('eye') + ' Открытое описание — видят игроки</span>' +
            '<textarea class="bv-textarea" data-bind="best.' + id + '.publicDesc" placeholder="Что игроки знают или видят при встрече…" spellcheck="false">' + h(publicDesc) + '</textarea>' +
            '<span class="lbl bv-panel-title bv-panel-title2">' + ic('lock') + ' Тайные сведения — видят только мастер</span>' +
            '<textarea class="bv-textarea bv-textarea-secret" data-bind="best.' + id + '.fullDesc" placeholder="Тайны, тактика, мотивы, заметки мастера…" spellcheck="false">' + h(fullDesc) + '</textarea>' +
          '</div>' +
          bvDefensesHTML(b) +
          bvAttitudeHTML(b) +
        '</div>' +
      '</div>' +
      '<div class="locked-note bv-locked">' + ic('eye') + ' <span>Игрок увидит карточку только после того, как НПС открыт через фракцию или попал в бой. Правки сохраняются сразу в общую БД комнаты.</span></div>' +
      '</div>';
  }

  function bvItemHTML(b) {
    const icon = b.img ? '<img src="' + h(b.img) + '" alt="">' : ic((b.portrait && b.portrait.icon) || 'skull');
    return '<button type="button" class="bv-item' + (b.id === UI.bestId ? ' active' : '') + '" data-act="best-open" data-id="' + h(b.id) + '">' +
      '<span class="bv-item-icon">' + icon + '</span>' +
      '<span class="bv-item-text"><span class="bv-item-name">' + h(b.name || 'Без названия') + '</span>' +
      '<span class="bv-item-meta">' + h(b.kind || 'Существо') + ' · CR ' + h(String(b.cr == null ? '—' : b.cr)) + '</span>' +
      '<span class="bv-item-hp">Хиты ' + Math.max(0, Math.round(bvN(b.hpCur, 0))) + ' / ' + Math.max(1, Math.round(bvN(b.hpMax, 1))) + ' · КЗ ' + Math.round(bvN(b.ac, 10)) + '</span></span>' +
      '</button>';
  }

  function bvEmptyHTML() {
    return '<div class="sheet bv-sheet bv-empty"><div class="bv-empty-inner">' +
      '<div class="bv-empty-icon">' + ic('skull') + '</div>' +
      '<h3>В бестиарии пока пусто</h3>' +
      '<p>Создайте первую карточку существа или НПС — она сохранится в базе комнаты и появится в этом списке.</p>' +
      '<button type="button" class="tbtn primary" data-act="best-new">' + ic('plus') + ' Новая карточка НПС / существа</button>' +
      '</div></div>';
  }

  function bvScreen() {
    const all = Array.isArray(state.bestiary) ? state.bestiary : [];
    let b = bestById(UI.bestId);
    if (!b && all.length) { b = all[0]; UI.bestId = b.id; }
    if (b && bvEnsure(b)) save();
    const toolbar = '<div class="bv-toolbar">' +
      '<div class="bv-toolbar-title">' + ic('skull') + ' <span>Бестиарий комнаты</span></div>' +
      '<span class="bv-toolbar-count">' + all.length + ' ' + bvPlural(all.length, 'карточка', 'карточки', 'карточек') + '</span>' +
      '<span class="bv-toolbar-spacer"></span>' +
      '<button type="button" class="tbtn sm" data-act="gen-npc" data-kind="npc">' + ic('spark') + ' Сгенерировать НПС</button>' +
      '<button type="button" class="tbtn sm" data-act="gen-npc" data-kind="creature">' + ic('spark') + ' Сгенерировать существо</button>' +
      '<button type="button" class="tbtn sm primary" data-act="best-new">' + ic('plus') + ' Новая карточка</button>' +
      '</div>';
    if (!all.length) return '<section class="bestiary-v2">' + toolbar + bvEmptyHTML() + '</section>';

    const cards = all.map(bvItemHTML).join('');
    return '<section class="bestiary-v2">' + toolbar +
      '<div class="bv-layout">' +
        '<aside class="bv-list">' +
          '<div class="bv-list-head"><span>Существа и НПС</span><span>' + all.length + '</span></div>' +
          '<div class="bv-items">' + cards + '</div>' +
          '<div class="bv-list-foot">' + ic('eye') + ' Игроки видят только открытых через фракцию или попавших в бой. Все карточки и скрытые сведения доступны мастеру.</div>' +
        '</aside>' +
        '<div class="bv-main">' + (b ? bvSheetHTML(b) : '') + '</div>' +
      '</div></section>';
  }

  function bvPlural(n, one, few, many) {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
    return many;
  }

  function bvInstall() {
    if (bv.ready) return;
    if (typeof SCREENS !== 'object' || typeof render !== 'function') { setTimeout(bvInstall, 50); return; }
    bv.ready = true;
    SCREENS.best = bvScreen;
    window.openBest = function (id, isNew) {
      UI.bestId = id;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (isNew) {
        requestAnimationFrame(function () {
          const inp = document.querySelector('.bv-sheet input[data-bind$=".name"]');
          if (inp) { inp.focus(); inp.select(); }
        });
      }
    };
    // Живое обновление мелочей, которые не покрывает стандартный afterBind.
    // Слушаем и input (во время ввода), и change (после setBind).
    function bvLiveUpdate(e) {
      const el = e.target;
      if (!el || !el.dataset || !el.dataset.bind) return;
      const path = el.dataset.bind;
      if (path.indexOf('best.') !== 0) return;
      const seg = path.split('.');
      if (seg.length < 3) return;
      const id = seg[1], field = seg[2], raw = el.value;
      const b = bestById(id);
      if (!b) return;
      if (field === 'abilities' && seg[3] === 'dex') {
        const out = document.querySelector('[data-bv-init]');
        if (out) out.textContent = fm(mod(bvClamp(Math.round(bvN(raw, 10)), 1, 30)));
      }
      const item = document.querySelector('.bv-item[data-id="' + id + '"]');
      if (!item) return;
      if (field === 'name') {
        const n = item.querySelector('.bv-item-name');
        if (n) n.textContent = raw.trim() || 'Без названия';
      }
      if (field === 'kind' || field === 'cr') {
        const m = item.querySelector('.bv-item-meta');
        if (m) m.textContent = (field === 'kind' ? raw : (b.kind || 'Существо')) + ' · CR ' + (field === 'cr' ? raw : (b.cr == null ? '—' : b.cr));
      }
      if (field === 'hpCur' || field === 'hpMax' || field === 'ac') {
        const hp = item.querySelector('.bv-item-hp');
        if (hp) hp.textContent = 'Хиты ' + Math.max(0, Math.round(bvN(field === 'hpCur' ? raw : b.hpCur, 0))) +
          ' / ' + Math.max(1, Math.round(bvN(field === 'hpMax' ? raw : b.hpMax, 1))) +
          ' · КЗ ' + Math.round(bvN(field === 'ac' ? raw : b.ac, 10));
      }
      if (field === 'portrait') {
        const icn = item.querySelector('.bv-item-icon');
        if (icn) icn.innerHTML = b.img ? '<img src="' + h(b.img) + '" alt="">' : ic(raw || 'skull');
      }
    }
    document.addEventListener('input', bvLiveUpdate);
    document.addEventListener('change', bvLiveUpdate);
  }
  bvInstall();
})();
