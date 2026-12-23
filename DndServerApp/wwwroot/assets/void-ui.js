/* Пустота: блок «Заражение Пустотой» как в оригинальном листе Site.html/Site.css.
   Полоса заполнения идёт от белого к чёрному: чем выше заражение, тем темнее заливка.
   Игрок меняет показываемое значение на своём листе; мастер — оба значения во вкладке «Пустота». */
(function () {
  'use strict';
  if (window.VoidUI) return;

  function clampVal(v) {
    v = Number(v);
    if (!Number.isFinite(v)) v = 0;
    return Math.max(0, Math.min(100, Math.round(v)));
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function stub() { return { pct: 0, shownPct: 0, quests: [] }; }
  function entOf(id) {
    if (typeof state === 'undefined' || !state || !state.void || !state.void.ent) return stub();
    var e = state.void.ent[id];
    if (!e || typeof e !== 'object') { e = stub(); state.void.ent[id] = e; }
    if (typeof e.pct !== 'number') e.pct = Number(e.pct) || 0;
    if (typeof e.shownPct !== 'number') e.shownPct = (typeof e.shownPct === 'number') ? e.shownPct : e.pct;
    if (!Array.isArray(e.quests)) e.quests = [];
    return e;
  }
  function shownOf(id) {
    var e = entOf(id);
    return clampVal(e.shownPct != null ? e.shownPct : e.pct);
  }
  function ownerOf(id) {
    if (typeof state === 'undefined' || !state) return null;
    var c = (state.chars || []).find(function (x) { return x.id === id; });
    if (c) return { obj: c, root: 'chars' };
    var b = (state.bestiary || []).find(function (x) { return x.id === id; });
    if (b) return { obj: b, root: 'best' };
    return null;
  }
  function lookOf(id) {
    var o = ownerOf(id);
    return o ? String(o.obj.voidLook || '') : '';
  }
  function lookBindOf(id) {
    var o = ownerOf(id);
    return o ? o.root + '.' + id + '.voidLook' : '';
  }
  // Точная формула из Site.html (updateVoid): rgb(белый → чёрный) как цвет заливки.
  function sliderBg(v) {
    v = clampVal(v);
    var shade = Math.round(255 * (1 - v / 100));
    var c = 'rgb(' + shade + ', ' + shade + ', ' + shade + ')';
    return 'linear-gradient(90deg, ' + c + ' ' + v + '%, #232325 ' + v + '%)';
  }

  /* opts: {id, value, mode:'real'|'shown'|'player'|'preview', sliderEditable, label,
            withLook, look, lookBind, lookEditable, preview} */
  function blockHTML(opts) {
    opts = opts || {};
    var id = String(opts.id || '');
    var v = clampVal(opts.value);
    var mode = opts.mode || 'preview';
    var editable = !!opts.sliderEditable;
    var inputAttrs = '';
    var outAttrs = '';
    if (mode === 'real') {
      inputAttrs = ' data-void-real="' + esc(id) + '" data-ent="' + esc(id) + '"';
      outAttrs = ' data-void-real-out="' + esc(id) + '"';
    } else if (mode === 'shown') {
      inputAttrs = ' data-void-shown="' + esc(id) + '" data-ent="' + esc(id) + '"';
      outAttrs = ' data-void-shown-out="' + esc(id) + '"';
    } else if (mode === 'player') {
      inputAttrs = ' data-void-own="' + esc(id) + '"';
      outAttrs = ' data-void-own-out="' + esc(id) + '"';
    }
    var disabled = editable ? '' : ' disabled';
    var lookHtml = '';
    if (opts.withLook) {
      var taAttrs = '';
      if (opts.lookBind) taAttrs += ' data-bind="' + esc(opts.lookBind) + '"';
      if (opts.lookEditable) taAttrs += ' spellcheck="false"';
      else taAttrs += ' readonly';
      lookHtml = '<label class="void-loc"><span class="lbl">Как выглядит заражение</span>' +
        '<textarea rows="3" class="void-look-input' + (opts.preview ? ' void-look-preview' : '') + '" placeholder="Опишите, как оно выглядит на персонаже: пятна, прожилки, свечение..."' + taAttrs + '>' + esc(opts.look || '') + '</textarea></label>';
    }
    return '<div class="void-block' + (opts.preview ? ' void-block-preview' : '') + '">' +
      '<div class="void-head"><span class="lbl">' + esc(opts.label || 'Заражение Пустотой') + '</span>' +
      '<output class="void-pct"' + outAttrs + '>' + v + '%</output></div>' +
      '<input class="void-slider" type="range" min="0" max="100" step="1" value="' + v + '"' + inputAttrs + ' style="background:' + sliderBg(v) + '" aria-label="' + esc(opts.label || 'Заражение Пустотой') + '"' + disabled + '>' +
      lookHtml + '</div>';
  }

  function isPlayerNow() { return typeof isPlayer === 'function' && isPlayer(); }
  function isOwnEditable(c) {
    if (!isPlayerNow()) return false;
    if (!c || c.editAllowed === false) return false;
    try { return !!(typeof myChar === 'function' && myChar() && myChar().id === c.id); } catch (e) { return false; }
  }

  // Вставляется в конец листа персонажа (features-core.js, sheetHTML) — и игрока, и мастера.
  window.voidSheetBlock = function (c) {
    if (!c || !c.id || typeof state === 'undefined') return '';
    if (!state.void || !state.void.ent || !state.void.ent[c.id]) {
      // Пустоты ещё нет в state — блок всё равно показываем с нулём.
    }
    var player = isPlayerNow();
    var editable = isOwnEditable(c);
    var val = player ? shownOf(c.id) : shownOf(c.id);
    return blockHTML({
      id: c.id,
      value: val,
      mode: editable ? 'player' : 'preview',
      sliderEditable: editable,
      label: 'Заражение Пустотой',
      withLook: true,
      look: c.voidLook || '',
      lookBind: 'chars.' + c.id + '.voidLook',
      lookEditable: editable || !player
    });
  };

  function previewOpts(entId) {
    return {
      id: 'preview-' + entId,
      value: shownOf(entId),
      mode: 'preview',
      sliderEditable: false,
      label: 'Заражение Пустотой',
      withLook: true,
      look: lookOf(entId),
      lookEditable: false,
      preview: true
    };
  }
  window.VoidUI = {
    sliderBg: sliderBg,
    shownOf: shownOf,
    lookOf: lookOf,
    // Три блока мастера во вкладке «Пустота».
    realBlock: function (entId, e) {
      return blockHTML({ id: entId, value: e.pct, mode: 'real', sliderEditable: true, label: 'Истинное заражение · мастер' });
    },
    shownBlock: function (entId, e) {
      return blockHTML({ id: entId, value: e.shownPct, mode: 'shown', sliderEditable: true, label: 'Показывается игроку' });
    },
    lookBlock: function (entId) {
      var bind = lookBindOf(entId);
      return '<div class="void-block void-look-block"><label class="void-loc"><span class="lbl">Как выглядит заражение</span>' +
        '<textarea rows="3" class="void-look-input" spellcheck="false" placeholder="Опишите, как оно выглядит на персонаже: пятна, прожилки, свечение..."' +
        (bind ? ' data-bind="' + esc(bind) + '"' : '') + '>' + esc(lookOf(entId)) + '</textarea></label></div>';
    },
    // «Глазами игрока» / предпросмотр мастера.
    playerViewBlock: function (entId) {
      return blockHTML(previewOpts(entId));
    },
    // Для отладки/тестов.
    _blockHTML: blockHTML
  };

  // Свой обработчик для игрока: ползунок в листе меняет показываемое значение,
  // как в оригинальном Site.html (data-k="void"). Мастерскими атрибутами он не занимается.
  document.addEventListener('input', function (ev) {
    var el = ev.target;
    if (!el || !el.matches) return;
    if (el.matches('[data-void-real], [data-void-shown]')) {
      el.style.background = sliderBg(el.value);
      return;
    }
    if (el.matches('[data-void-own]')) {
      var id = el.getAttribute('data-void-own');
      var e = entOf(id);
      var v = clampVal(el.value);
      e.shownPct = v;
      // Сервер игроку уже отдаёт pct = shownPct; держим локальное состояние согласованным.
      e.pct = v;
      var out = document.querySelector('[data-void-own-out="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
      if (out) out.textContent = v + '%';
      el.style.background = sliderBg(v);
      var chip = document.querySelector('#screen [data-act="void-ent"][data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] [data-void-shown-chip]');
      if (chip) chip.textContent = 'игроку ' + v + '%';
      if (typeof save === 'function') save();
      return;
    }
    if (el.matches('[data-bind$=".voidLook"]')) {
      // Сохраняем описание на лету (как в оригинальном Site.html), не дожидаясь blur/change.
      var bindPath = String(el.getAttribute('data-bind') || '').split('.');
      var lookOwner = ownerOf(bindPath[bindPath.length - 2] || '');
      if (lookOwner && lookOwner.obj) {
        lookOwner.obj.voidLook = el.value;
        if (typeof save === 'function') save();
      }
      var pv = document.querySelector('#void-preview .void-look-preview');
      if (pv) { pv.value = el.value; }
    }
  }, false);
})();
