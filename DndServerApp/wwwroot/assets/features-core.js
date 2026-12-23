/* ============================================================
   features-core.js — общие функции единого приложения:
   типы урона и защиты, серверные броски, журнал изменений,
   доработанный лист персонажа, боевые атаки/заклинания.
   Загружается после app.js и auth-lobby.js, до features-master/player.
   ============================================================ */
(function () {
  'use strict';

  const DMG_TYPES = ['огонь', 'холод', 'электричество', 'кислота', 'яд', 'некротика', 'излучение', 'дробящий', 'колющий', 'рубящий', 'психический', 'силовое поле', 'звук'];
  window.DMG_TYPES = DMG_TYPES;
  const DMG_ICON = { 'огонь': 'bolt', 'холод': 'moon', 'электричество': 'bolt', 'кислота': 'flask', 'яд': 'flask', 'некротика': 'void', 'излучение': 'spark', 'дробящий': 'hammer', 'колющий': 'dagger', 'рубящий': 'sword', 'психический': 'eye', 'силовое поле': 'shield', 'звук': 'wind' };

  function emptyDefenses() { return { resist: [], immune: [], vulnerable: [], flat: 0 }; }
  function normDefenses(d) {
    const out = emptyDefenses();
    if (!d || typeof d !== 'object') return out;
    ['resist', 'immune', 'vulnerable'].forEach((k) => { out[k] = Array.isArray(d[k]) ? d[k].map(String).filter(Boolean) : []; });
    out.flat = Math.max(0, Number(d.flat) || 0);
    return out;
  }
  function targetDefenses(target) {
    if (!target) return emptyDefenses();
    if (target.ref && typeof refOf === 'function') {
      const r = refOf(target);
      if (r && r.defenses) return normDefenses(r.defenses);
    }
    return normDefenses(target.defenses);
  }
  function computeDamage(target, amount, type) {
    const def = targetDefenses(target);
    const ty = (type || '').trim().toLowerCase();
    let out = Math.max(0, Math.round(Number(amount) || 0));
    const notes = [];
    if (ty && def.immune.includes(ty)) return { final: 0, raw: out, type: ty, notes: ['иммунитет к типу «' + ty + '»'], immune: true };
    if (ty && def.resist.includes(ty)) { out = Math.floor(out / 2); notes.push('сопротивление ' + ty + ' ×½'); }
    if (ty && def.vulnerable.includes(ty)) { out = out * 2; notes.push('уязвимость ' + ty + ' ×2'); }
    if (def.flat > 0) { const before = out; out = Math.max(0, out - def.flat); notes.push('срез −' + def.flat + (before < def.flat ? ' (до 0)' : '')); }
    return { final: out, raw: Math.max(0, Math.round(Number(amount) || 0)), type: ty, notes, immune: false };
  }
  function defenseChips(def, compact) {
    const d = normDefenses(def);
    let out = '';
    d.resist.forEach((x) => { out += `<span class="def-chip resist" title="Сопротивление: урон вдвое меньше">${ic('shield')} ${h(x)}</span>`; });
    d.immune.forEach((x) => { out += `<span class="def-chip immune" title="Иммунитет: урона нет">${ic('check')} ${h(x)}</span>`; });
    d.vulnerable.forEach((x) => { out += `<span class="def-chip vulnerable" title="Уязвимость: урон вдвое больше">${ic('bolt')} ${h(x)}</span>`; });
    if (d.flat > 0) out += `<span class="def-chip" title="Плоский срез урона">${ic('shield')} срез −${d.flat}</span>`;
    if (!out) return compact ? '<span class="muted" style="font-size:9px">без защит</span>' : '<span class="muted" style="font-size:10px">Защиты не заданы</span>';
    return out;
  }
  function attitudeInfo(v) {
    const n = Number(v) || 0;
    if (n <= -50) return { label: 'враждебен', cls: 'hostile' };
    if (n < 0) return { label: 'насторожен', cls: 'wary' };
    if (n < 30) return { label: 'нейтрален', cls: 'neutral' };
    if (n < 70) return { label: 'дружелюбен', cls: 'friendly' };
    return { label: 'предан', cls: 'devoted' };
  }
  function attitudeBadge(v) { const a = attitudeInfo(v); return `<span class="att-label ${a.cls}">${a.label}</span>`; }
  function guessDmgType(text) {
    const s = String(text || '').toLowerCase();
    for (const t of DMG_TYPES) if (s.includes(t.slice(0, 5))) return t;
    if (s.includes('огон') || s.includes('плам')) return 'огонь';
    if (s.includes('свящ') || s.includes('свет')) return 'излучение';
    if (s.includes('молн') || s.includes('электр')) return 'электричество';
    if (s.includes('мороз') || s.includes('холод')) return 'холод';
    if (s.includes('кислот')) return 'кислота';
    if (s.includes('яд')) return 'яд';
    if (s.includes('некрот') || s.includes('смерт')) return 'некротика';
    if (s.includes('псих') || s.includes('психич')) return 'психический';
    if (s.includes('звук') || s.includes('гром')) return 'звук';
    if (s.includes('силов')) return 'силовое поле';
    return '';
  }
  window.DndDefense = { empty: emptyDefenses, norm: normDefenses, target: targetDefenses, compute: computeDamage, chips: defenseChips, attitude: attitudeInfo, attitudeBadge, guessType: guessDmgType, DMG_TYPES, DMG_ICON };

  /* ==================== Лист персонажа ==================== */
  function canEditSheet(c) {
    if (!isPlayer()) return true;
    const me = myChar();
    return !!(me && c && me.id === c.id && c.editAllowed !== false);
  }
  function canEditInventory(c) {
    if (!isPlayer()) return true;
    return !!(myChar() && c && myChar().id === c.id);
  }
  function dmgTypeOptions(selected) {
    return `<option value="">— тип —</option>` + DMG_TYPES.map((t) => `<option value="${h(t)}" ${t === selected ? 'selected' : ''}>${h(t)}</option>`).join('');
  }
  function defEditorHTML(c) {
    const d = normDefenses(c.defenses);
    const field = (key, label, val) => `<label class="field"><span class="lbl">${label}</span><input class="inp" data-def-edit="${key}" data-char="${c.id}" value="${h(val)}" placeholder="через запятую"></label>`;
    return `<div class="blk" style="margin-top:12px"><span class="lbl" style="margin-bottom:6px">${ic('shield')} Защиты и типы урона</span>
      <div class="def-chips" style="margin-bottom:8px">${defenseChips(d, true)}</div>
      <div class="def-grid">
        ${field('resist', 'Сопротивления (урон ×½)', d.resist.join(', '))}
        ${field('immune', 'Иммунитеты (урона нет)', d.immune.join(', '))}
        ${field('vulnerable', 'Уязвимости (урон ×2)', d.vulnerable.join(', '))}
        <label class="field"><span class="lbl">Плоский срез урона</span><input class="inp" type="number" min="0" data-def-edit="flat" data-char="${c.id}" value="${d.flat}"></label>
      </div>
      <div class="muted" style="font-size:9px;margin-top:5px">Типы: ${DMG_TYPES.join(' · ')}. Сначала иммунитет, затем сопротивление/уязвимость, затем плоский срез.</div></div>`;
  }

  sheetHTML = function (c) {
    if (!c) return '';
    ensureSpells(c);
    const editable = canEditSheet(c);
    const invEditable = canEditInventory(c);
    const ro = editable ? '' : ' sheet-readonly';
    // Уровень, опыт и монеты — зона мастера/покупок: игрок не может менять их даже при открытом листе.
    const playerRO = isPlayer() ? ' disabled title="Уровень, опыт и монеты меняет мастер или покупки в лавке"' : '';
    const col1 = AB.filter((a) => a.col === 1).map((a) => abilityBlock(c, a)).join('');
    const col2 = AB.filter((a) => a.col === 2).map((a) => abilityBlock(c, a)).join('');
    const weapons = c.attacks.map((a, i) => `<tr><td><input data-bind="chars.${c.id}.attacks.${i}.name" value="${h(a.name)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.bonus" value="${h(a.bonus)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.dmg" value="${h(a.dmg)}"></td><td><select data-bind="chars.${c.id}.attacks.${i}.dmgType">${dmgTypeOptions(a.dmgType || '')}</select></td><td><input data-bind="chars.${c.id}.attacks.${i}.note" value="${h(a.note || '')}"></td><td class="del"><button data-act="atk-del" data-id="${c.id}" data-i="${i}" title="Удалить">×</button></td></tr>`).join('');
    const spells = c.spells.list.map((s, i) => `<tr><td><input type="number" min="0" max="9" data-bind="chars.${c.id}.spells.list.${i}.lvl" data-type="num" value="${s.lvl === '' ? '' : s.lvl}"></td><td><input data-bind="chars.${c.id}.spells.list.${i}.name" value="${h(s.name)}"></td><td><input data-bind="chars.${c.id}.spells.list.${i}.time" value="${h(s.time)}"></td><td><input data-bind="chars.${c.id}.spells.list.${i}.range" value="${h(s.range)}"></td><td class="check"><input type="checkbox" data-bind="chars.${c.id}.spells.list.${i}.k" data-type="bool" ${s.k ? 'checked' : ''}></td><td class="check"><input type="checkbox" data-bind="chars.${c.id}.spells.list.${i}.r" data-type="bool" ${s.r ? 'checked' : ''}></td><td class="check"><input type="checkbox" data-bind="chars.${c.id}.spells.list.${i}.m" data-type="bool" ${s.m ? 'checked' : ''}></td><td><input data-bind="chars.${c.id}.spells.list.${i}.note" value="${h(s.note)}"></td></tr>`).join('');
    const slots = c.spells.slots.map((v, i) => `<td><input class="inp" type="number" min="0" data-bind="chars.${c.id}.spells.slots.${i}" data-type="num" value="${v}"></td>`).join('');
    const tb = (k, t) => `<div class="blk textblock"><span class="lbl">${t}</span><textarea data-bind="chars.${c.id}.${k}" spellcheck="false">${h(c[k])}</textarea></div>`;
    const lockBanner = isPlayer() && !editable
      ? `<div class="lock-banner" style="margin:0 0 8px">${ic('shield')} <span><b>Лист заблокирован мастером.</b> Характеристики, способности и заклинания доступны только для просмотра. Инвентарь и заметки вы по-прежнему можете менять.</span></div>`
      : (isPlayer() && editable ? `<div class="muted" style="font-size:9.5px;margin:0 0 8px">${ic('edit')} Мастер разрешил редактирование листа. Изменения сохраняются в БД автоматически.</div>` : '');
    const inventory = c.inventory.length ? c.inventory.map((it, i) => `<div class="inv-row"><span class="inv-name">${h(it)}</span>${invEditable && isPlayer() ? `<button class="tbtn sm inv-use" data-act="inv-use" data-i="${i}" title="Использовать предмет">${ic('spark')} Использовать</button>` : ''}${invEditable ? `<button class="tbtn sm danger" data-act="inv-del" data-i="${i}" title="Убрать из инвентаря">×</button>` : ''}</div>`).join('') : '<div class="muted" style="font-size:10px">Пусто. Покупки в лавке и найденные предметы попадают сюда.</div>';
    return `<div class="sheet${ro}" data-sheet="${c.id}" style="margin:0">
<div class="sheet-top">
<div class="blk main-info">
<label><input class="inp" data-bind="chars.${c.id}.name" value="${h(c.name || '')}" autocomplete="off"><span class="lbl">Имя персонажа</span></label>
<div class="row2"><label><input class="inp" data-bind="chars.${c.id}.background" value="${h(c.background || '')}"><span class="lbl">Предыстория</span></label><label><input class="inp" data-bind="chars.${c.id}.cls" value="${h(c.cls || '')}"><span class="lbl">Класс</span></label></div>
<div class="row2"><label><input class="inp" data-bind="chars.${c.id}.race" value="${h(c.race || '')}"><span class="lbl">Вид</span></label><label><input class="inp" data-bind="chars.${c.id}.subclass" value="${h(c.subclass || '')}"><span class="lbl">Подкласс</span></label></div>
</div>
<div class="level-box"><div class="level-circle">
<input type="number" min="1" max="20" data-bind="chars.${c.id}.level" data-type="num" value="${c.level}"${playerRO}><span class="lbl">Уровень</span>
<input class="xp" type="number" min="0" data-bind="chars.${c.id}.xp" data-type="num" value="${c.xp}"${playerRO}><span class="lbl">Опыт</span></div></div>
<div class="ac-shield"><svg viewBox="0 0 96 114" aria-hidden="true"><path d="M2 2H94V70L48 112L2 70Z"></path></svg>
<span class="lbl shield-label">Класс защиты</span>
<input class="ac" type="number" min="0" data-bind="chars.${c.id}.ac" data-type="num" value="${c.ac}" data-ac>
<label class="shield-check"><input type="checkbox" data-bind="chars.${c.id}.shield" data-type="bool" ${c.shield ? 'checked' : ''}>Щит</label></div>
<div class="blk vitality">
<div><div class="vcap">Хиты</div><div class="hp-grid">
<label><input class="inp" type="number" min="0" data-bind="chars.${c.id}.hpCur" data-type="num" value="${c.hpCur}"><span class="lbl">Тек.</span></label>
<label><input class="inp" type="number" min="0" data-bind="chars.${c.id}.hpTemp" data-type="num" value="${c.hpTemp}"><span class="lbl">Врем.</span></label>
<label><input class="inp" type="number" min="0" data-bind="chars.${c.id}.hpMax" data-type="num" value="${c.hpMax}"><span class="lbl">Макс.</span></label></div></div>
<div><div class="vcap">Кости хитов</div><div class="dice">
<input class="inp" type="number" min="0" data-bind="chars.${c.id}.dicenow" data-type="num" value="${c.dicenow}"><span>/</span><input class="inp" type="number" min="0" data-bind="chars.${c.id}.diemax" data-type="num" value="${c.diemax}"></div>
<div class="dice-hint">Текущие / максимум</div>
<select data-bind="chars.${c.id}.die">${['d6', 'd8', 'd10', 'd12'].map((d) => `<option ${c.die === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
<div><div class="vcap">Спасброски от смерти</div>
<div class="death-row">${[0, 1, 2].map((i) => `<input class="diamond" type="checkbox" data-act="death" data-id="${c.id}" data-kind="s" data-i="${i}" ${c.deathS.s > i ? 'checked' : ''}>`).join('')}<span class="lbl">Успехи</span></div>
<div class="death-row">${[0, 1, 2].map((i) => `<input class="diamond fail" type="checkbox" data-act="death" data-id="${c.id}" data-kind="f" data-i="${i}" ${c.deathS.f > i ? 'checked' : ''}>`).join('')}<span class="lbl">Провалы</span></div></div>
</div>
</div>
<div class="logo-strip">Dungeon Master Short</div>
${lockBanner}
<div class="page1-main">
<div class="col">
<div class="abilities-cols">
<div class="ab-col"><div class="blk prof-bonus"><span class="lbl">Бонус владения</span><input class="inp" data-bind="chars.${c.id}.prof" data-type="num" value="${c.prof}"${playerRO}></div>${col1}
<div class="blk exh ${c.exh >= 6 ? 'dead' : ''}" data-exhbox><span class="lbl" data-der="exhlabel">Истощение ${c.exh}/6</span><div class="exh-row">${[0, 1, 2, 3, 4, 5].map((i) => `<input type="checkbox" data-exh="${i}" data-char="${c.id}" ${c.exh > i ? 'checked' : ''}>`).join('')}</div></div>
<div class="blk exh"><span class="lbl">Героическое вдохновение</span><div class="exh-row"><input type="checkbox" data-bind="chars.${c.id}.inspiration" data-type="bool" ${c.inspiration ? 'checked' : ''}></div></div>
</div>
<div class="ab-col">${col2}</div>
</div>
<div class="blk profs"><span class="lbl">Владение снаряжением и умения</span>
<div class="prof-grid"><div><span class="lbl">Доспехи</span>
${[['a1', 'Лёгкие'], ['a2', 'Средние'], ['a3', 'Тяжёлые'], ['a4', 'Щит']].map((x) => `<label class="prof-item"><input type="checkbox" data-bind="chars.${c.id}.prof${x[0]}" data-type="bool" ${c['prof' + x[0]] ? 'checked' : ''}>${x[1]}</label>`).join('')}</div>
<div><span class="lbl">Оружие</span>
${[['w1', 'Простое'], ['w2', 'Воинское'], ['w3', 'Другое']].map((x) => `<label class="prof-item"><input type="checkbox" data-bind="chars.${c.id}.prof${x[0]}" data-type="bool" ${c['prof' + x[0]] ? 'checked' : ''}>${x[1]}</label>`).join('')}</div></div>
<span class="lbl">Владение инструментами и языками</span>
<textarea data-bind="chars.${c.id}.languages" spellcheck="false">${h(c.languages)}</textarea></div>
</div>
<div class="col">
<div class="mini-grid">
<div class="blk"><span class="lbl">Инициатива</span><input type="number" data-bind="chars.${c.id}.init" data-type="num" value="${c.init}"></div>
<div class="blk"><span class="lbl">Скорость</span><input type="number" min="0" data-bind="chars.${c.id}.speed" data-type="num" value="${c.speed}"></div>
<div class="blk"><span class="lbl">П. Восприятие</span><input data-der="passive" readonly tabindex="-1" value="10"></div>
<div class="blk"><span class="lbl">Состояния</span><input class="small" data-bind="chars.${c.id}.conditions" value="${h(c.conditions)}"></div>
</div>
<div class="blk"><span class="lbl">Оружие и боевые заговоры</span>
<div class="tbl-scroll weapons-wrap" style="margin-top:6px"><table class="tbl weapons"><thead><tr><th>Название</th><th>Бонус / СЛ</th><th>Урон / Вид</th><th>Тип урона</th><th>Заметки</th><th></th></tr></thead><tbody data-atklist>${weapons}</tbody></table></div>
<button class="tbtn sm" data-act="atk-add" data-id="${c.id}" style="margin-top:6px">${ic('plus')} строка</button></div>
<div class="blk textblock feature-box"><span class="lbl">Умения и способности</span><textarea data-bind="chars.${c.id}.features" spellcheck="false">${h(c.features)}</textarea></div>
<div class="two-col">${tb('atkText', 'Атаки и заклинания')}${tb('traits', 'Черты')}</div>
</div>
</div>
<div class="page2" style="margin-top:12px">
<div class="col">
<div class="blk portrait"><span class="lbl">Портрет · клик по рамке, чтобы загрузить</span>
<label class="avatar-box" data-portrait-box="${c.id}" title="Загрузить портрет">${c.img ? `<img src="${c.img}" alt="">` : `<span>${ic('upload')}Загрузите изображение</span>`}<input type="file" accept="image/*" data-portrait="${c.id}" style="display:none"></label></div>
${tb('goals', 'Цели и задачи')}
</div>
<div class="col">${tb('ideals', 'Идеалы')}${tb('bonds', 'Привязанности')}${tb('flaws', 'Слабости')}</div>
</div>
<div class="notes-grid" style="margin-top:12px">
<div class="col">${tb('look', 'Внешность')}${tb('bio', 'Предыстория и личные качества')}</div>
<div class="col">${tb('equipment', 'Снаряжение')}${tb('notes', 'Заметки')}</div>
</div>
${defEditorHTML(c)}
<div class="page4" style="margin-top:12px">
<div class="col">
<div class="blk"><span class="lbl">Заклинательная характеристика</span>
<select class="inp" data-bind="chars.${c.id}.spells.ability">
<option value="">Нет</option>${AB.map((a) => `<option value="${a.id}" ${c.spells.ability === a.id ? 'selected' : ''}>${a.n}</option>`).join('')}</select>
<div class="spell-info">
<div><div class="v" data-der="spellmod">—</div><span class="lbl">Заклинательный модификатор</span></div>
<div><div class="v" data-der="spelldc">—</div><span class="lbl">Сложность спасброска</span></div>
<div><div class="v" data-der="spellatk">—</div><span class="lbl">Бонус атаки</span></div></div></div>
<div class="blk"><span class="lbl">Ячейки заклинаний</span>
<div class="tbl-scroll" style="margin-top:6px"><table class="tbl slots"><thead><tr><th>Ур.</th>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<th>${i}</th>`).join('')}</tr></thead><tbody><tr><td>Всего</td>${slots}</tr></tbody></table></div></div>
<div class="blk"><span class="lbl">Заговоры и подготовленные заклинания</span>
<div class="tbl-scroll" style="margin-top:6px"><table class="tbl" id="spellTable"><thead><tr><th>Ур.</th><th>Название</th><th>Время</th><th>Дистанция</th><th>К</th><th>Р</th><th>М</th><th>Заметки</th></tr></thead><tbody>${spells}</tbody></table></div></div>
</div>
<div class="col">
<div class="mini-grid">
<div class="blk"><span class="lbl">Размер</span><select data-bind="chars.${c.id}.size">${[['tiny', 'Крошечный'], ['small', 'Маленький'], ['medium', 'Средний'], ['large', 'Большой'], ['huge', 'Огромный']].map((s) => `<option value="${s[0]}" ${c.size === s[0] ? 'selected' : ''}>${s[1]}</option>`).join('')}</select></div>
<div class="blk"><span class="lbl">Грузоподъёмность</span><div class="val" data-der="carry">—</div></div>
<div class="blk"><span class="lbl">Прыжок в.</span><div class="val" data-der="jumph">—</div></div>
<div class="blk"><span class="lbl">Прыжок д.</span><div class="val" data-der="jumpl">—</div></div>
</div>
<div class="blk"><span class="lbl">Настройка на магические предметы</span>
${c.att.map((a, i) => `<div class="attune-row"><input type="checkbox" data-bind="chars.${c.id}.att.${i}.on" data-type="bool" ${a.on ? 'checked' : ''}><input class="inp" data-bind="chars.${c.id}.att.${i}.name" placeholder="Предмет" value="${h(a.name)}"></div>`).join('')}</div>
<div class="blk"><span class="lbl">Монеты</span><div class="coins">
${[['cp', 'ММ'], ['sp', 'СМ'], ['gp', 'ЗМ'], ['ep', 'ЭМ'], ['pp', 'ПМ']].map((x) => `<label class="coin"><span class="lbl">${x[1]}</span><input class="inp" type="number" min="0" data-bind="chars.${c.id}.coins.${x[0]}" data-type="num" value="${c.coins[x[0]]}"${playerRO}></label>`).join('')}</div></div>
<div class="blk"><span class="lbl">Мировоззрение</span><select class="inp" data-bind="chars.${c.id}.align">${ALIGN.map((a) => `<option ${c.align === a ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
<div class="blk"><span class="lbl">Инвентарь</span>${inventory}
${invEditable ? `<div style="display:flex;gap:5px;margin-top:7px"><input class="inp inv-add-input" id="invNewItem-${c.id}" placeholder="Название предмета или «Зелье лечения × 2»" maxlength="90"><button class="tbtn sm" data-act="inv-add" data-id="${c.id}" title="Добавить в инвентарь">${ic('plus')}</button></div>` : ''}
</div>
</div>
</div>
${typeof voidSheetBlock === 'function' ? voidSheetBlock(c) : ''}
</div>`;
  };

  function atkRowHTML(c, a, i) {
    return `<tr><td><input data-bind="chars.${c.id}.attacks.${i}.name" value="${h(a.name)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.bonus" value="${h(a.bonus)}"></td><td><input data-bind="chars.${c.id}.attacks.${i}.dmg" value="${h(a.dmg)}"></td><td><select data-bind="chars.${c.id}.attacks.${i}.dmgType">${dmgTypeOptions(a.dmgType || '')}</select></td><td><input data-bind="chars.${c.id}.attacks.${i}.note" value="${h(a.note || '')}"></td><td class="del"><button data-act="atk-del" data-id="${c.id}" data-i="${i}" title="Удалить">×</button></td></tr>`;
  }
  function atkRowsHTML(c) { return c.attacks.map((a, i) => atkRowHTML(c, a, i)).join(''); }

  // Перехватываем действия, которые прототип обрабатывает по-старому (до его bubble-обработчика).
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'atk-add') {
      e.preventDefault(); e.stopImmediatePropagation();
      const c = charById(btn.dataset.id); if (!c || !canEditSheet(c)) return;
      c.attacks.push({ name: 'Новая атака', bonus: '+0', dmg: '1d6', note: '', dmgType: '' });
      const root = btn.closest('[data-sheet]'); const tb = root ? root.querySelector('[data-atklist]') : null;
      if (tb) tb.innerHTML = atkRowsHTML(c); save(); return;
    }
    if (act === 'atk-del') {
      e.preventDefault(); e.stopImmediatePropagation();
      const c = charById(btn.dataset.id); if (!c || !canEditSheet(c)) return;
      c.attacks.splice(+btn.dataset.i, 1);
      const root = btn.closest('[data-sheet]'); const tb = root ? root.querySelector('[data-atklist]') : null;
      if (tb) tb.innerHTML = atkRowsHTML(c); save(); return;
    }
    if (act === 'inv-del') {
      e.preventDefault(); e.stopImmediatePropagation();
      const c = isPlayer() ? myChar() : charById(btn.dataset.char); if (!c || !canEditInventory(c)) return;
      c.inventory.splice(+btn.dataset.i, 1); render(); save(); toast('Предмет убран из инвентаря.'); return;
    }
  }, true);

  /* ==================== Синхронизация HP: боевой токен ↔ лист/бестиарий ==================== */
  function syncSourceFromToken(t) {
    if (!t || !t.ref) return;
    const ref = refOf(t);
    if (!ref) return;
    if (t.ref.startsWith('char:') || t.ref.startsWith('best:')) {
      ref.hpCur = clamp(Number(t.hp) || 0, 0, ref.hpMax);
      if (typeof updateSheetHpDom === 'function') updateSheetHpDom(ref);
    }
  }
  function updateSheetHpDom(ref) {
    const root = document.querySelector(`[data-sheet="${ref.id}"]`); if (!root) return;
    const inp = root.querySelector(`input[data-bind="chars.${ref.id}.hpCur"]`);
    if (inp) inp.value = ref.hpCur;
    const bar = root.querySelector('.hpbar i');
  }
  function syncTokensFromSource(ref) {
    if (!ref) return;
    const tag = state.chars.includes(ref) ? 'char:' + ref.id : 'best:' + ref.id;
    state.scenes.forEach((sc) => sc.tokens.forEach((t) => {
      if (t.ref !== tag) return;
      t.hpMax = ref.hpMax;
      t.hp = clamp(ref.hpCur, 0, ref.hpMax);
      if (typeof updToken === 'function' && state.combat && sc.id === state.combat.id) updToken(t);
    }));
    if (typeof updPanel === 'function') updPanel();
  }
  window.DndHpSync = { fromToken: syncSourceFromToken, fromSource: syncTokensFromSource };
  // Оборачиваем afterBind прототипа: правки HP в листе/бестиарии/токене синхронизируются.
  if (typeof afterBind === 'function') {
    const origAfterBind = afterBind;
    afterBind = function (path, input) {
      origAfterBind(path, input);
      try {
        const seg = String(path || '').split('.');
        const last = seg[seg.length - 1];
        if (seg[0] === 'chars' || seg[0] === 'best') {
          const src = seg[0] === 'chars' ? charById(seg[1]) : bestById(seg[1]);
          if (src && (last === 'hpCur' || last === 'hpMax')) {
            src.hpMax = Math.max(1, src.hpMax); src.hpCur = clamp(src.hpCur, 0, src.hpMax);
            syncTokensFromSource(src);
          }
        } else if (seg[0] === 'tok') {
          const t = tokById(seg[1]);
          if (t) { if (last === 'hpMax') { const r = refOf(t); if (r) r.hpMax = Math.max(1, t.hpMax); } syncSourceFromToken(t); }
        }
      } catch (_) {}
    };
  }

  /* ==================== Бой: урон, защита, атаки ==================== */
  applyDamage = function (target, amount, type) {
    if (!target) return { final: 0 };
    const r = computeDamage(target, amount, type);
    target.hp = Math.max(0, Number(target.hp || 0) - r.final);
    if (typeof floatText === 'function') floatText(target, r.final > 0 ? '−' + r.final : '0', r.final > 0 ? '' : 'ft-miss');
    if (r.final > 0 && typeof animTok === 'function') animTok(target, 'anim-hit');
    const ty = type ? ` [${h(type)}]` : '';
    const note = r.notes.length ? ' · ' + r.notes.join(', ') : '';
    if (typeof logLine === 'function') logLine(`${h(target.name)} получает ${r.final} урона${ty} (сырой урон ${r.raw})${note}${r.final === 0 && r.immune ? ' — иммунитет!' : ''}`, r.final > 0 ? 'lg-dmg' : 'lg-miss');
    if (target.hp <= 0 && typeof logLine === 'function' && target.hp > -1) logLine(`${h(target.name)} повержен!`, 'lg-dmg');
    // Автоматическое отслеживание ХП: боевой токен → лист персонажа / карточка НПС.
    syncSourceFromToken(target);
    if (typeof updToken === 'function') updToken(target);
    if (typeof updPanel === 'function') updPanel();
    if (typeof checkEnd === 'function') checkEnd();
    return r;
  };

  performAttack = function (t, target, i) {
    if (!t || !target) return;
    const c = state.combat;
    if (c.over) return toast('Бой окончен — сбросьте сцену.');
    if (isPlayer() && (!c.started || !curTok() || curTok().id !== t.id)) return toast('Атаковать можно только в свой ход.');
    if (t.hp <= 0) return toast('Эта фишка повержена.');
    if (target.hp <= 0) return toast('Цель уже повержена — выберите другую.');
    if (t.act.a) { if (typeof shakeTok === 'function') shakeTok(t); return toast('Действие уже потрачено. Завершите ход или снимите отметку.'); }
    const a = getAttacks(t)[i]; if (!a) return;
    if (typeof animTok === 'function') animTok(t, 'anim-act');
    t.act.a = true;
    const dmgType = a.dmgType || guessDmgType(a.name + ' ' + (a.note || ''));
    if (a.kind === 'save') {
      const dr = rollDice(a.dmg, false);
      const res = applyDamage(target, dr.total, dmgType);
      logLine(`${h(t.name)} · ${h(a.name)} → ${h(target.name)}: спасбросок/эффект · ${h(dr.txt)}${dmgType ? ' · тип: ' + h(dmgType) : ''}${res.notes.length ? ' · ' + res.notes.join(', ') : ''}`, 'lg-hit');
      if (typeof updPanel === 'function') updPanel(); save(); return;
    }
    const r = rollDie(20), bonus = parseInt(a.bonus) || 0, total = r + bonus, crit = r === 20, hit = crit || (r !== 1 && total >= target.ac);
    if (hit) {
      const dr = rollDice(a.dmg, crit);
      if (crit && typeof floatText === 'function') floatText(t, 'КРИТ!', 'ft-crit');
      logLine(`${h(t.name)} · ${h(a.name)} → ${h(target.name)}: d20 ${r}${fm(bonus)}=${total} ${crit ? '★ крит' : '✓ против КД ' + target.ac} · ${h(dr.txt)} урона${dmgType ? ' [' + h(dmgType) + ']' : ''}`, 'lg-hit');
      const res = applyDamage(target, dr.total, dmgType);
      toast(`${h(a.name)}: ${total} против КД ${target.ac} — попадание, ${res.final} урона (${dr.total}${res.notes.length ? '; ' + res.notes.join(', ') : ''}).`);
    } else {
      if (typeof floatText === 'function') floatText(target, 'мимо', 'ft-miss');
      logLine(`${h(t.name)} · ${h(a.name)} → ${h(target.name)}: d20 ${r}${fm(bonus)}=${total} ✗ мимо КД ${target.ac}`, 'lg-miss');
      toast(`${h(a.name)}: ${total} против КД ${target.ac} — мимо.`);
    }
    if (typeof updPanel === 'function') updPanel(); save();
  };

  doAbility = function (i) {
    const t = isPlayer() ? myTok() : tokById(UI.selected); if (!t) return;
    const c = state.combat;
    if (c.over) return toast('Бой окончен — сбросьте сцену.');
    if (isPlayer() && (!c.started || !curTok() || curTok().id !== t.id)) return toast('Способности доступны только в свой ход.');
    if (t.hp <= 0) return toast('Эта фишка повержена.');
    const a = t.abilities[i]; if (!a) return;
    if (a.cost !== 'f' && t.act[a.cost]) { if (typeof shakeTok === 'function') shakeTok(t); return toast(`${COST[a.cost]} уже использовано в этом ходу.`); }
    const r = a.res != null ? t.res[a.res] : null;
    if (r && r.used >= r.max) { if (typeof shakeTok === 'function') shakeTok(t); return toast(`Ресурс «${h(r.n)}» исчерпан.`); }
    if (typeof animTok === 'function') animTok(t, 'anim-act');
    let extra = '';
    const dmgType = a.dmgType || guessDmgType(a.n + ' ' + (a.desc || ''));
    if (a.dmg) {
      const target = typeof pickTarget === 'function' ? pickTarget(t) : null;
      if (!target) return toast('Живых целей нет.');
      const dr = rollDice(a.dmg, false);
      const res = applyDamage(target, dr.total, dmgType);
      extra = ` · ${res.final} урона по «${h(target.name)}»${dmgType ? ' [' + h(dmgType) + ']' : ''}${res.notes.length ? ' · ' + res.notes.join(', ') : ''}`;
    } else if (a.heal) {
      const target = a.self ? t : (state.combat.tokens.find((o) => o.id === UI.target && o.hp > 0) || t);
      const hr = rollDice(a.heal, false);
      const real = Math.min(hr.total, target.hpMax - target.hp);
      target.hp = Math.min(target.hpMax, target.hp + hr.total);
      if (typeof floatText === 'function') floatText(target, '+' + real, 'ft-heal');
      extra = ` · ${hr.txt} → лечение «${h(target.name)}» (+${real})`;
      syncSourceFromToken(target);
      if (typeof updToken === 'function') updToken(target);
    }
    if (a.cost !== 'f') t.act[a.cost] = true;
    if (a.grant) t.act[a.grant] = false;
    if (r) r.used++;
    logLine(`${h(t.name)} · ${h(a.n)} (${COST[a.cost].toLowerCase()})${extra} — ${h(a.desc)}`, a.heal ? 'lg-heal' : 'lg-hit');
    if (typeof updPanel === 'function') updPanel(); save();
  };

  manualHp = function (kind) {
    const t = tokById(UI.selected); if (!t) return;
    const v = Math.max(1, parseInt($('#cb-hpval')?.value) || 0);
    const type = kind === 'dmg' ? ($('#cb-dmgtype')?.value || '') : '';
    if (kind === 'dmg') {
      const res = applyDamage(t, v, type);
      toast(`${h(t.name)}: ${res.final} урона${type ? ' [' + h(type) + ']' : ''}${res.notes.length ? ' · ' + res.notes.join(', ') : ''}.`, res.final > 0 ? '' : '');
    } else {
      const real = Math.min(v, t.hpMax - t.hp);
      t.hp = Math.min(t.hpMax, t.hp + v);
      if (typeof floatText === 'function') floatText(t, '+' + real, 'ft-heal');
      logLine(`Мастер: ${h(t.name)} восстановлен на ${real} ХП`, 'lg-heal');
      syncSourceFromToken(t);
      if (typeof updToken === 'function') updToken(t);
      toast(`Лечение: +${real} ХП.`);
    }
    if (typeof updPanel === 'function') updPanel(); save();
  };

  spellsSec = function (t) {
    const c = refOf(t); if (!c || !c.spells || !c.spells.ability) return '';
    const slotRes = t.res.map((r, i) => ({ r, i })).filter((x) => x.r.n.startsWith('Ячейки'));
    const prepared = c.spells.list.filter((s) => s.name && +s.lvl > 0);
    const cantrips = c.spells.list.filter((s) => s.name && +s.lvl === 0);
    const btn = (s) => {
      let dry = false;
      if (+s.lvl > 0) { const ri = t.res.findIndex((r) => r.n === `Ячейки ${s.lvl} круга`); dry = ri >= 0 && t.res[ri].used >= t.res[ri].max; }
      return `<button class="wbtn ${dry || t.act.a ? 'spent' : ''}" data-act="cast" data-lvl="${s.lvl}" data-spell="${h(s.name)}" title="${h(s.note || '')}">${ic('spark')}<span class="wname">${h(s.name)}</span><span class="cost">${+s.lvl > 0 ? s.lvl + ' круг' : 'заговор'}</span></button>`;
    };
    return `<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Ячейки заклинаний</span>
${slotRes.map((x) => `<div class="res-row"><span class="rname">${h(x.r.n)}</span><span class="pips">${Array.from({ length: x.r.max }, (_, k) => `<span class="pip ${k < x.r.used ? 'on-r' : ''}"></span>`).join('')}</span><span class="num">${x.r.max - x.r.used}/${x.r.max}</span></div>`).join('') || '<div class="muted" style="font-size:10px">Ячеек нет.</div>'}
<span class="lbl" style="margin:7px 0 5px">Подготовленные заклинания · клик — сотворить</span>
${prepared.map(btn).join('') || '<div class="muted" style="font-size:10px">Не подготовлены.</div>'}
${cantrips.length ? `<span class="lbl" style="margin:7px 0 5px">Заговоры</span>${cantrips.map(btn).join('')}` : ''}
<div class="muted" style="font-size:9px;margin-top:6px">Урон заклинания применяется к выбранной цели с учётом её защит. Повторные касты повышают заражение пустотой.</div>
</div>`;
  };

  castSpell = function (lvl, spellName) {
    if (!isPlayer()) return;
    const t = myTok(); if (!t) return;
    const c = state.combat;
    if (!c.started) return toast('Бой ещё не начат.');
    if (c.over) return toast('Бой окончен.');
    const cur = curTok(); if (!cur || cur.id !== t.id) return toast('Сейчас не ваш ход.');
    if (t.act.a) return toast('Действие уже потрачено.');
    lvl = Number(lvl) || 0;
    const src = refOf(t);
    const spell = src && src.spells ? (src.spells.list.find((s) => s.name === spellName && Number(s.lvl) === lvl) || src.spells.list.find((s) => s.name === spellName) || (lvl > 0 ? src.spells.list.find((s) => Number(s.lvl) === lvl && s.name) : src.spells.list.find((s) => +s.lvl === 0 && s.name))) : null;
    if (lvl > 0) {
      const ri = t.res.findIndex((r) => r.n === `Ячейки ${lvl} круга`);
      if (ri < 0) return toast('Нет ячеек этого круга.');
      if (t.res[ri].used >= t.res[ri].max) return toast('Ячейки этого круга исчерпаны.');
      t.res[ri].used++;
    }
    t.act.a = true;
    const name = spell ? spell.name : (spellName || 'Заклинание');
    if (typeof animTok === 'function') animTok(t, 'anim-act');
    let extra = '';
    const note = spell ? (spell.note || '') : '';
    const diceMatch = /(\d+\s*d\s*\d+(?:\s*[+-]\s*\d+)?)/i.exec(note);
    const isHeal = /леч|исцел|восстанов/i.test(name + ' ' + note);
    const typ = guessDmgType(name + ' ' + note);
    if (diceMatch) {
      if (isHeal) {
        const dr = rollDice(diceMatch[1], false);
        const target = t;
        const real = Math.min(dr.total, target.hpMax - target.hp);
        target.hp = Math.min(target.hpMax, target.hp + dr.total);
        if (typeof floatText === 'function') floatText(target, '+' + real, 'ft-heal');
        extra = ` · лечение ${dr.txt} (+${real} ХП)`;
        syncSourceFromToken(target);
        if (typeof updToken === 'function') updToken(target);
      } else {
        const target = typeof pickTarget === 'function' ? pickTarget(t) : null;
        if (target) {
          const dr = rollDice(diceMatch[1], false);
          const res = applyDamage(target, dr.total, typ);
          extra = ` · ${h(dr.txt)}${typ ? ' [' + h(typ) + ']' : ''} → «${h(target.name)}»: ${res.final} урона${res.notes.length ? ' · ' + res.notes.join(', ') : ''}`;
        }
      }
    }
    // авто-заражение от заклинаний обрабатывается сервером по castLog
    if (!state.void.castLog) state.void.castLog = [];
    if (!state.void.processedCasts) state.void.processedCasts = [];
    state.void.castLog.push({ id: uid('cast'), charId: t.ref.startsWith('char:') ? t.ref.slice(5) : '', spell: name, lvl: lvl, at: Date.now() });
    logLine(`${h(t.name)} творит «${h(name)}»${lvl > 0 ? ' (' + lvl + ' круг)' : ' (заговор)'}${extra}`, 'lg-hit');
    toast(`«${h(name)}» сотворено.${extra ? ' ' + extra : ' Мастер опишет эффект.'}`);
    if (typeof updPanel === 'function') updPanel(); save();
  };

  panelHTML = function (t, pl) {
    if (!t) return `<div class="void-box"><b>${pl ? 'Ваш персонаж не в этой сцене' : 'Фишка не выбрана'}</b>${pl ? 'Мастер ещё не ввёл вашего персонажа в текущую сцену боя.' : 'Кликните по любой фишке на поле — мастер видит её сводку.'}</div>`;
    const cur = curTok(), isCur = cur && t.id === cur.id, dead = t.hp <= 0, over = !!state.combat.over, started = state.combat.started;
    const ref = refOf(t), atks = getAttacks(t);
    const others = state.combat.tokens.filter((o) => o.id !== t.id && o.hp > 0);
    const tgt = others.find((o) => o.id === UI.target) || others.find((o) => o.side !== t.side) || others[0];
    const traits = (ref && Array.isArray(ref.traits) ? ref.traits : []).filter((x) => !x.cost);
    const nextHint = (() => { let i = state.combat.turnIndex; for (let k = 0; k < state.combat.order.length; k++) { i = (i + 1) % state.combat.order.length; const n = tokById(state.combat.order[i]); if (n && n.hp > 0) return n.name; } return '—'; })();
    const canEnd = started && (!pl || isCur);
    const def = targetDefenses(t);
    return `<div class="cp-head">${ava(t.portrait.icon, '', ref && ref.img)}<div style="min-width:0"><h3>${h(t.name)}</h3>
<div class="cp-chips"><span class="chip ${t.side === 'party' ? 'on' : 'red'}">${t.side === 'party' ? 'Отряд' : 'Противник'}</span>${isCur && !over ? '<span class="chip on">' + ic('bolt') + ' Ходит</span>' : ''}${dead ? '<span class="chip red">Повержен</span>' : ''}</div></div></div>
<div class="cp-chips"><span class="chip">${ic('shield')} КД <b class="num">${t.ac}</b></span><span class="chip">${ic('wind')} <b class="num">${t.speed} фт</b></span><span class="chip">${ic('d20')} <b class="num">${t.init}</b></span></div>
<div class="cp-sec"><div class="cp-hp"><span class="cur num">${t.hp}</span><span class="max num">/ ${t.hpMax}</span><span class="lab">Хиты</span></div>${hpBar(t.hp, t.hpMax)}
${pl ? '' : `<div class="hp-edit"><input class="inp num" id="cb-hpval" type="number" min="1" value="5"><select id="cb-dmgtype" title="Тип урона">${dmgTypeOptions('')}</select><button class="tbtn sm danger" data-act="hp-apply" data-kind="dmg" title="Применить урон с учётом защит цели">${ic('sword')} Урон</button><button class="tbtn sm" data-act="hp-apply" data-kind="heal">${ic('heart')} Лечение</button></div>`}
${defenseChips(def, true) ? `<div class="def-badges">${defenseChips(def, true)}</div>` : ''}</div>
${pl ? '' : (typeof masterEditSec === 'function' ? masterEditSec(t) : '')}
<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Цель атаки</span>
<select class="inp" data-target>${others.map((o) => `<option value="${o.id}" ${tgt && o.id === tgt.id ? 'selected' : ''}>${h(o.name)} · КД ${o.ac} · ${o.hp}/${o.hpMax}</option>`).join('') || '<option value="">Живых целей нет</option>'}</select>
${tgt ? `<div class="def-badges" style="margin-top:5px"><span class="muted" style="font-size:9px">Защиты цели:</span>${defenseChips(targetDefenses(tgt), true)}</div>` : ''}</div>
<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Оружие · клик — бросок атаки</span>
${atks.map((a, i) => `<button class="wbtn ${t.act.a || dead || over || (pl && !isCur) ? 'spent' : ''}" data-act="attack" data-i="${i}" title="${h(a.note || '')}">${ic(a.kind === 'save' ? 'spark' : 'sword')}<span class="wname">${h(a.name)}${a.dmgType ? ` <span class="dmg-type-badge">${h(a.dmgType)}</span>` : ''}</span><span style="text-align:right"><span class="wval">${a.kind === 'save' ? 'спасбросок' : h(a.bonus)}</span><br><span class="wdmg">${h(a.dmg)}</span></span></button>`).join('') || '<div class="muted" style="font-size:10px">Атак нет.</div>'}</div>
${t.abilities.length ? `<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Способности · счётчик использований</span>${t.abilities.map((a, i) => { const r = a.res != null ? t.res[a.res] : null; const dry = r && r.used >= r.max; const spent = a.cost !== 'f' && t.act[a.cost]; return `<button class="wbtn ${spent || dry || dead || over || (pl && !isCur) ? 'spent' : ''}" data-act="ability" data-i="${i}" title="${h(a.desc)}">${ic('spark')}<span class="wname">${h(a.n)}${r ? ` <span class="wdmg">· ${r.max - r.used}/${r.max}</span>` : ''}</span><span class="cost">${COST[a.cost]}</span></button>`; }).join('')}</div>` : ''}
${pl ? spellsSec(t) : ''}
${t.res.length && !pl ? `<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Счётчик ресурсов</span>${t.res.map((r, i) => `<div class="res-row"><span class="rname">${h(r.n)}</span><span class="pips">${Array.from({ length: r.max }, (_, k) => `<span class="pip ${k < r.used ? 'on-r' : ''}"></span>`).join('')}</span><span class="num">${r.used}/${r.max}</span><button class="tbtn sm" data-act="res-reset" data-i="${i}" title="Восстановить">${ic('reset')}</button></div>`).join('')}</div>` : ''}
${traits.length ? `<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Особенности статблока</span><div class="cp-chips">${traits.map((x) => `<span class="chip" title="${h(x.desc)}">${ic('spark')} ${h(x.n)}</span>`).join('')}</div></div>` : ''}
<div class="cp-sec"><span class="lbl" style="margin-bottom:5px">Трекер хода${isCur ? '' : ' · не его ход'}</span>
<div class="trk"><button class="act-pip ${t.act.a ? 'used' : ''}" data-act="pip" data-kind="a" ${pl ? 'disabled' : ''}>${ic('bolt')}Действие</button><button class="act-pip ${t.act.b ? 'used' : ''}" data-act="pip" data-kind="b" ${pl ? 'disabled' : ''}>${ic('spark')}Бонус</button><button class="act-pip ${t.act.r ? 'used' : ''}" data-act="pip" data-kind="r" ${pl ? 'disabled' : ''}>${ic('shield')}Реакция</button></div>
<div class="move-row"><div class="hpbar"><i style="width:${clamp(t.moveUsed / Math.max(1, t.speed) * 100, 0, 100)}%"></i></div>${pl ? '' : `<button class="tbtn sm" data-act="move-reset" data-id="${t.id}" title="Сбросить передвижение">${ic('reset')}</button>`}</div>
<div class="move-lab num">Передвижение: осталось ${Math.max(0, t.speed - t.moveUsed)} из ${t.speed} фт</div></div>
${over ? `<div class="cp-sec">${pl ? '' : '<button class="tbtn primary wide" data-act="combat-reset">' + ic('reset') + ' Сбросить сцену</button>'}</div>` : `<div class="cp-sec"><button class="tbtn primary wide" data-act="end-turn" ${canEnd ? '' : 'disabled'}>Завершить ход ${ic('chev')}</button><div class="end-hint">${!started ? 'Бой не начат — сцена в подготовке' : canEnd ? 'Следующий: ' + h(nextHint) : 'Сейчас ходит не ваш персонаж'}</div></div>`}`;
  };

  /* ==================== Кубы: серверные броски и ИРЛ-значения ==================== */
  function diceEntryHTML(r) {
    const time = new Date(r.at || r.time || Date.now()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    const isManual = r.isManual === true || r.kind === 'irl' || r.kind === 'manual' || (Array.isArray(r.manual) && r.manual.length > 0);
    let detail = '';
    if (Array.isArray(r.manual) && r.manual.length) {
      detail = r.manual.map((x) => `<span class="dmg-type-badge">${h(x.type || 'без типа')}</span> ${Number(x.value) || 0}`).join(' + ') + ` = <b>${Number(r.total) || 0}</b>`;
    } else if (r.dice && Array.isArray(r.dice) && r.dice.length) {
      detail = `${h(r.formula || r.text || '')} → <b>${Number(r.total) || 0}</b>`;
    } else {
      const sign = r.mod > 0 ? ' + ' + r.mod : r.mod < 0 ? ' − ' + Math.abs(r.mod) : '';
      detail = `d${Number(r.sides || 20)}${sign} → <b>${Number(r.total) || 0}</b>`;
    }
    return `<div class="dice-entry"><span class="dice-time">${time}</span><span class="dice-kind${isManual ? ' irl' : ''}">${isManual ? 'ИРЛ' : 'система'}</span><span>${detail}${r.label ? ' · ' + h(r.label) : ''}${r.actorName ? ' · ' + h(r.actorName) : ''}${r.kind === 'damage' && r.type ? ' · ' + h(r.type) : ''}</span></div>`;
  }
  renderDiceLog = function () {
    const list = $('#diceHistory'); if (!list) return;
    if (!state.diceLog.length) { list.innerHTML = '<div class="dice-empty">Пока нет бросков.</div>'; return; }
    list.innerHTML = state.diceLog.map(diceEntryHTML).join('');
  };

  function manualRowHTML() {
    return `<div class="dice-manual-row" style="display:grid;grid-template-columns:88px 1fr 28px;gap:5px;margin-bottom:5px">
      <input type="number" class="dice-manual-value" min="0" step="1" placeholder="значение">
      <select class="dice-manual-type"><option value="">без типа</option>${DMG_TYPES.map((t) => `<option value="${h(t)}">${h(t)}</option>`).join('')}</select>
      <button type="button" class="tbtn sm danger" data-dice-act="manual-del" title="Убрать строку">×</button></div>`;
  }
  openDice = function () {
    openModal({
      title: 'Кубы и журнал бросков', size: 720,
      body: `<div style="display:flex;flex-direction:column;gap:14px">
        <div><span class="dice-label">Быстрый бросок · считает сервер</span><div class="dice-buttons">${[4, 6, 8, 10, 12, 20, 100].map((s) => `<button type="button" data-dice-act="quick" data-sides="${s}">d${s}</button>`).join('')}</div><div class="dice-last" id="diceLast">—</div></div>
        <div style="border-top:1px solid var(--soft);padding-top:11px"><span class="dice-label">Формула · серверный расчёт</span>
          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap"><input id="diceFormula" class="inp" style="max-width:170px" placeholder="2d6+3" autocomplete="off"><select id="diceKind" class="inp" style="max-width:150px"><option value="check">проверка</option><option value="attack">атака</option><option value="damage">урон</option><option value="save">спасбросок</option><option value="initiative">инициатива</option><option value="heal">лечение</option><option value="other">другое</option></select><input id="diceLabel" class="inp" style="flex:1;min-width:110px" placeholder="подпись: Атлетика, Огненный шар…"><button type="button" class="tbtn primary" data-dice-act="formula">${ic('d20')} Бросить</button></div>
          <div class="muted" style="font-size:9.5px;margin-top:5px">Поддерживаются формулы вида <code>1d20+5</code>, <code>2d6 + 3</code>, <code>1d8+1d6+2</code>. Все броски сохраняются в БД и журнале.</div>
        </div>
        <div style="border-top:1px solid var(--soft);padding-top:11px"><span class="dice-label">ИРЛ-бросок числами с типами урона</span>
          <div id="diceManualRows">${manualRowHTML()}${manualRowHTML()}</div>
          <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap"><button type="button" class="tbtn sm" data-dice-act="manual-add">${ic('plus')} ещё тип</button><input id="diceManualLabel" class="inp" style="flex:1;min-width:130px" placeholder="подпись: атака мечом, огненный шар…"><button type="button" class="tbtn primary" data-dice-act="manual">${ic('check')} Записать ИРЛ</button></div>
          <div class="muted" style="font-size:9.5px;margin-top:5px">Например: <b>10</b> огонь + <b>10</b> излучение. Сумма попадёт в журнал как ручной бросок.</div>
        </div>
        <div><div style="display:flex;align-items:center;justify-content:space-between"><span class="dice-label" style="margin:0">Журнал бросков комнаты</span><button type="button" class="tbtn sm" data-dice-act="refresh">${ic('reset')} Обновить</button></div>
        <div class="dice-log" id="diceHistory"></div></div></div>`
    });
    renderDiceLog();
    const f = $('#diceFormula'); if (f) f.focus();
  };

  async function refreshDiceLogFromServer() {
    try {
      const res = await DndAPI.api(`/api/rooms/${encodeURIComponent(DndAPI.sync.roomId)}/state`);
      if (res && res.state) { if (Array.isArray(res.state.diceLog)) state.diceLog = res.state.diceLog; if (res.version != null) DndAPI.sync.version = res.version; }
    } catch (_) { /* локальный журнал остаётся */ }
    renderDiceLog();
  }

  async function serverRoll(payload) {
    const roomId = DndAPI.sync.roomId;
    if (!roomId) throw new Error('Комната не выбрана.');
    const res = await DndAPI.api(`/api/rooms/${encodeURIComponent(roomId)}/dice/roll`, { method: 'POST', body: payload });
    const roll = res.roll || {};
    if (Array.isArray(res.diceLog)) state.diceLog = res.diceLog;
    else if (!state.diceLog.some((r) => r.id === roll.id)) state.diceLog.unshift(roll);
    // Бросок уже сохранён сервером (версия state выросла). Подтягиваем версию/журнал,
    // чтобы следующий PUT не получил ложный 409 из-за устаревшего version.
    try {
      if (window.DndAPI && typeof DndAPI.pullNow === 'function') await DndAPI.pullNow();
      else save();
    } catch (_) { /* журнал уже обновлён локально; следующий poll подтянет состояние */ }
    renderDiceLog();
    return { roll, res };
  }

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-dice-act]');
    if (!btn) return;
    const act = btn.dataset.diceAct;
    if (act === 'manual-add') {
      const box = $('#diceManualRows'); if (box) box.insertAdjacentHTML('beforeend', manualRowHTML());
      return;
    }
    if (act === 'manual-del') { const row = btn.closest('.dice-manual-row'); if (row && $('#diceManualRows').children.length > 1) row.remove(); return; }
    if (act === 'refresh') { await refreshDiceLogFromServer(); return; }
    if (act === 'quick') {
      const sides = Number(btn.dataset.sides) || 20;
      try {
        const { roll } = await serverRoll({ formula: '1d' + sides, kind: 'other', label: 'Быстрый d' + sides });
        const last = $('#diceLast'); if (last) last.innerHTML = 'd' + sides + ' → <b>' + (roll.total) + '</b>';
      } catch (err) { toast('Не удалось бросить: ' + err.message, 'danger'); }
      return;
    }
    if (act === 'formula') {
      const formula = ($('#diceFormula')?.value || '').trim();
      if (!formula) return toast('Введите формулу, например 2d6+3.', 'danger');
      try {
        const { roll } = await serverRoll({ formula, kind: $('#diceKind')?.value || 'other', label: ($('#diceLabel')?.value || '').trim() });
        const last = $('#diceLast'); if (last) last.innerHTML = `${h(roll.text || formula)} → <b>${roll.total}</b>`;
        $('#diceFormula').value = '';
      } catch (err) { toast('Ошибка формулы: ' + err.message, 'danger'); }
      return;
    }
    if (act === 'manual') {
      const rows = [...document.querySelectorAll('#diceManualRows .dice-manual-row')];
      const manual = [];
      for (const row of rows) {
        const v = parseInt(row.querySelector('.dice-manual-value')?.value, 10);
        const ty = row.querySelector('.dice-manual-type')?.value || '';
        if (Number.isFinite(v)) manual.push({ value: v, type: ty });
      }
      if (!manual.length) return toast('Укажите хотя бы одно числовое значение ИРЛ-броска.', 'danger');
      try {
        const { roll } = await serverRoll({ manual, kind: 'other', label: ($('#diceManualLabel')?.value || '').trim() || 'ИРЛ-бросок' });
        const last = $('#diceLast'); if (last) last.innerHTML = `ИРЛ: ${manual.map((m) => m.value + (m.type ? ' ' + h(m.type) : '')).join(' + ')} → <b>${roll.total}</b>`;
        $('#diceManualLabel').value = '';
      } catch (err) { toast('Не удалось записать ИРЛ-бросок: ' + err.message, 'danger'); }
      return;
    }
  });

  /* ==================== Журнал изменений ==================== */
  UI.clEntries = null; UI.clRoom = null; UI.clSelected = null; UI.clFilter = 'all'; UI.clLoading = false;
  async function loadChangelog(force) {
    if (UI.clLoading) return;
    UI.clLoading = true;
    try {
      const roomId = DndAPI.sync.roomId;
      const res = await DndAPI.api(`/api/rooms/${encodeURIComponent(roomId)}/changelog?limit=150`);
      UI.clEntries = Array.isArray(res.entries) ? res.entries : [];
      UI.clRoom = roomId;
      if (!UI.clSelected || !UI.clEntries.some((x) => String(x.id) === String(UI.clSelected))) UI.clSelected = UI.clEntries[0] ? UI.clEntries[0].id : null;
    } catch (e) {
      UI.clEntries = [];
      toast('Не удалось загрузить журнал: ' + e.message, 'danger');
    } finally { UI.clLoading = false; }
    if (isChangelogOpen()) render();
  }
  function isChangelogOpen() {
    return isPlayer() ? state.playerScreen === 'changelog' : state.screen === 'changelog';
  }
  function clMatches(e) {
    const f = UI.clFilter || 'all';
    if (f === 'all') return true;
    const t = String(e.entityType || '').toLowerCase();
    if (f === 'character') return t === 'character' || t === 'char' || t === 'pc';
    if (f === 'battle') return t === 'battle' || t === 'combat' || /бой|сцен/i.test(e.text || '');
    if (f === 'quest') return t === 'quest';
    if (f === 'faction') return t === 'faction';
    if (f === 'void') return t === 'void';
    if (f === 'shop') return t === 'shop' || t === 'shop_item';
    return true;
  }
  function clFilterButton(id, label) { return `<button type="button" class="tbtn sm ${UI.clFilter === id ? 'on' : ''}" data-act="cl-filter" data-filter="${id}">${label}</button>`; }
  function changelogScreen() {
    if (UI.clRoom !== DndAPI.sync.roomId) { UI.clEntries = null; UI.clRoom = DndAPI.sync.roomId; UI.clSelected = null; }
    if (UI.clEntries === null && !UI.clLoading) { loadChangelog(); }
    const all = UI.clEntries || [];
    const entries = all.filter(clMatches);
    const sel = entries.find((x) => String(x.id) === String(UI.clSelected)) || entries[0] || null;
    const roleTitle = isPlayer() ? 'Мой журнал изменений' : 'Журнал изменений кампании';
    const sub = isPlayer() ? 'Здесь видны изменения вашего персонажа, ваши покупки, заражение пустотой и общие события боя. Скрытые заметки мастера и чужие листы сюда не попадают.' : 'Полная история изменений: листы персонажей, квесты, фракции, бестиарий, лавки, пустота, бой и покупки. Записи формируются сервером при сохранении в БД.';
    const list = entries.map((e) => {
      const d = new Date(Number(e.at) || Date.now());
      const time = d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const kind = String(e.entityType || '').toLowerCase();
      const dot = /battle|combat/.test(kind) ? 'battle' : (e.actorRole === 'player' || /character|char|pc/.test(kind)) ? 'player' : 'master';
      const iconName = /quest/.test(kind) ? 'quest' : /battle|combat/.test(kind) ? 'swords' : /faction/.test(kind) ? 'flag' : /void/.test(kind) ? 'void' : /shop/.test(kind) ? 'coins' : /character|char|pc/.test(kind) ? 'user' : 'scroll';
      return `<button type="button" class="cl-item ${sel && String(sel.id) === String(e.id) ? 'on' : ''}" data-act="cl-select" data-id="${h(e.id)}"><span class="cl-dot ${dot}"></span><span style="min-width:0"><b>${ic(iconName)} ${h(e.entityName || e.text || 'Изменение')}</b><small>${time} · ${h(e.actorName || 'система')}${e.actorRole === 'player' ? ' · игрок' : e.actorRole === 'master' ? ' · мастер' : ''}</small></span></button>`;
    }).join('');
    let detail;
    if (!entries.length) detail = `<div class="cl-empty">${UI.clLoading ? 'Загружаем журнал из БД…' : 'Пока нет записей в журнале. Измените лист, квест, лавку или проведите бой — сервер запишет изменения.'}</div>`;
    else if (!sel) detail = '';
    else {
      const changes = Array.isArray(sel.changes) ? sel.changes : [];
      const rows = changes.map((c) => `<div class="cl-row"><span class="f">${h(c.label || c.field || 'поле')}</span><span class="v">${c.before != null && c.before !== '' ? `<span class="old">${h(String(c.before).slice(0, 240))}</span> → ` : ''}<span class="new">${h(String(c.after != null ? c.after : '').slice(0, 240))}</span></span></div>`).join('');
      detail = `<div class="cl-detail-head"><div><h3>${h(sel.entityName || sel.text || 'Изменение')}</h3><div class="cl-meta">${new Date(Number(sel.at) || Date.now()).toLocaleString('ru-RU')} · ${h(sel.actorName || 'система')} · ${sel.actorRole === 'player' ? 'игрок' : sel.actorRole === 'master' ? 'мастер' : 'сервер'} · ${h(sel.entityType || '')}</div></div><span class="badge-role ${sel.actorRole === 'player' ? 'player' : 'master'}">${h(sel.entityType || 'событие')}</span></div>
        <div style="color:#d0d0d6;font-size:11px;line-height:1.6">${h(sel.text || 'Изменение сохранено.')}</div>
        ${rows ? `<div class="cl-rows">${rows}</div>` : ''}`;
    }
    return `<section class="sheet">${scrHead(roleTitle, sub, `<button type="button" class="tbtn" data-act="cl-refresh">${ic('reset')} Обновить</button>`)}
      <div class="cl-filter">${clFilterButton('all', 'Все')}${clFilterButton('character', 'Персонажи')}${clFilterButton('quest', 'Квесты')}${clFilterButton('battle', 'Бой')}${clFilterButton('faction', 'Фракции')}${clFilterButton('void', 'Пустота')}${clFilterButton('shop', 'Лавка')}<span class="pill-note" style="margin-left:auto">${ic('coins')} ${entries.length} записей · SQLite</span></div>
      <div class="cl-wrap"><div class="blk" style="padding:0"><div class="cl-list" id="clList">${list || '<div class="cl-empty">Нет записей по фильтру.</div>'}</div></div><div class="blk cl-detail" id="clDetail">${detail}</div></div></section>`;
  }
  window.changelogScreen = changelogScreen;
  // Добавляем экраны и пункты навигации (мутации существующих const-массивов/объектов).
  SCREENS.changelog = changelogScreen;
  PSCREENS.changelog = changelogScreen;
  if (!NAV.some((x) => x[0] === 'changelog')) NAV.push(['changelog', 'Журнал', 'scroll']);
  if (!PNAV.some((x) => x[0] === 'changelog')) PNAV.push(['changelog', 'Журнал', 'scroll']);

  /* ==================== Обработчики общих действий ==================== */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'cl-filter') { UI.clFilter = btn.dataset.filter || 'all'; render(); return; }
    if (act === 'cl-select') { UI.clSelected = btn.dataset.id; render(); return; }
    if (act === 'cl-refresh') { UI.clEntries = null; loadChangelog(true); render(); return; }
    if (act === 'inv-add') {
      const cid = btn.dataset.id; const c = charById(cid); if (!c) return;
      if (!canEditInventory(c)) return toast('Инвентарь этого персонажа редактирует только его игрок или мастер.', 'danger');
      const inp = document.getElementById('invNewItem-' + cid); const raw = (inp?.value || '').trim();
      if (!raw) return toast('Введите название предмета.');
      const parts = raw.split(/\s*[×xX*]\s*(\d+)\s*$/);
      if (parts.length >= 2) { c.inventory.push(`${parts[0].trim()} × ${parts[1]}`); } else { c.inventory.push(raw); }
      if (inp) inp.value = '';
      render(); save(); toast('Предмет добавлен в инвентарь.'); return;
    }
    if (act === 'inv-del') {
      const c = isPlayer() ? myChar() : (charById(btn.dataset.char) || myChar());
      if (!c || !canEditInventory(c)) return;
      c.inventory.splice(+btn.dataset.i, 1); render(); save(); toast('Предмет убран из инвентаря.'); return;
    }
    if (act === 'inv-use') {
      const c = myChar(); if (!c) return;
      const i = +btn.dataset.i; const raw = c.inventory[i]; if (raw == null) return;
      const m = /^(.*?)(?:\s*×\s*(\d+))?$/.exec(raw); const name = (m ? m[1] : raw).trim(); const qty = m && m[2] ? parseInt(m[2], 10) : 1;
      let msg = '';
      if (/зелье лечения/i.test(name)) {
        const dr = rollDice('2d4+2', false); const real = Math.min(dr.total, Math.max(0, c.hpMax - c.hpCur)); c.hpCur = Math.min(c.hpMax, c.hpCur + dr.total); msg = `Зелье лечения: +${real} ХП (${dr.txt}).`;
      } else if (/рацион|еда|паёк/i.test(name)) { msg = 'Вы перекусили. Мастер может учесть это в сцене.'; }
      else { msg = `«${name}» использовано. Мастер опишет эффект.`; }
      if (qty > 1) c.inventory[i] = `${name} × ${qty - 1}`; else c.inventory.splice(i, 1);
      render(); save(); toast(msg); return;
    }
  });

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches && el.matches('[data-def-edit]')) {
      const c = charById(el.dataset.char); if (!c) return;
      if (!canEditSheet(c)) return;
      if (!c.defenses) c.defenses = emptyDefenses();
      const f = el.dataset.defEdit;
      if (f === 'flat') c.defenses.flat = Math.max(0, parseInt(el.value, 10) || 0);
      else c.defenses[f] = el.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
      // Обновляем только чипы, без полной перерисовки (не сбиваем ввод).
      const blk = el.closest('.blk'); const chips = blk ? blk.querySelector('.def-chips') : null;
      if (chips) chips.innerHTML = defenseChips(c.defenses, true);
      save(); return;
    }
  });

  // Кнопки квестов игрока (отметка выполнения) обрабатываются в features-player, но общий обработчик оставим здесь только для data-pq-task.
})();
