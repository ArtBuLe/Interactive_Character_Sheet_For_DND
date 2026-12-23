'use strict';

// ============================================================================
//  Единая лавка комнаты. Оформление и механика покупки — из player-site/Lavochki,
//  данные — из общего состояния комнаты (GET/PUT /api/rooms/{id}/state).
// ============================================================================

const SP = {
  state: null,
  version: 0,
  role: 'player',
  roomId: '',
  charId: null,
  buyerId: null,
  shopId: null,
  itemId: null,
  itemEditId: null,
  modalMode: null,
  qty: 1,
  editing: false,
  saving: false,
  pendingSave: false,
  saveTimer: null,
  polling: false,
  busyBuy: false,
  loaded: false
};

let SP_TOAST_TIMER = null;

function SP_EL(id) { return document.getElementById(id); }
function SP_NUM(v, d) { const n = Number(v); return Number.isFinite(n) ? n : (d === undefined ? 0 : d); }
function SP_INT(v, d) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : (d === undefined ? 0 : d); }
function SP_FMT(n) { const x = SP_NUM(n, 0); return String(Math.round(x * 100) / 100); }
function SP_ESC(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}
function SP_UID(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function SP_IS_MASTER() { return SP.role === 'master'; }
function SP_STATUS(text, warn) {
  const e = SP_EL('saveHint');
  if (!e) return;
  e.textContent = text || '';
  e.classList.toggle('status-warn', !!warn);
}
function showToast(text, isError) {
  const t = SP_EL('toast');
  if (!t) return;
  t.textContent = text;
  t.classList.toggle('error', !!isError);
  t.classList.add('show');
  if (SP_TOAST_TIMER) clearTimeout(SP_TOAST_TIMER);
  SP_TOAST_TIMER = setTimeout(function () { t.classList.remove('show'); }, 3000);
}
function SP_API(path, method, body) {
  const opt = { method: method || 'GET', credentials: 'same-origin', cache: 'no-store', headers: {} };
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  return fetch(path, opt).then(function (res) {
    return res.text().then(function (txt) {
      let data = null;
      try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
      if (res.status === 401) { window.location.href = '/'; throw new Error('Сессия истекла — войдите снова'); }
      if (!res.ok) {
        const err = new Error((data && (data.error || data.message)) || ('Ошибка сервера (' + res.status + ')'));
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    });
  });
}

// ---------- выбор лавки, товара и покупателя ----------
function SP_CURRENT_SHOP() {
  if (!SP.state || !Array.isArray(SP.state.shops)) return null;
  return SP.state.shops.find(function (s) { return s && s.id === SP.shopId; }) || null;
}
function SP_CURRENT_ITEM() {
  const shop = SP_CURRENT_SHOP();
  if (!shop || !Array.isArray(shop.items)) return null;
  return shop.items.find(function (i) { return i && i.id === SP.itemId; }) || null;
}
function SP_BUYER() {
  if (!SP.state || !Array.isArray(SP.state.chars)) return null;
  const id = SP_IS_MASTER() ? SP.buyerId : SP.charId;
  return SP.state.chars.find(function (c) { return c && c.id === id; }) || null;
}
function SP_RememberBuyer() {
  try { sessionStorage.setItem('dnd-shop-buyer:' + SP.roomId, SP.buyerId || ''); } catch (e) { /* ignore */ }
}
function SP_EnsureSelection() {
  const shops = SP.state && Array.isArray(SP.state.shops) ? SP.state.shops : [];
  if (!shops.length) {
    SP.shopId = null;
  } else if (!shops.some(function (s) { return s.id === SP.shopId; })) {
    SP.shopId = shops[0].id;
  }
  if (SP_IS_MASTER()) {
    const chars = Array.isArray(SP.state.chars) ? SP.state.chars : [];
    let remembered = null;
    try { remembered = sessionStorage.getItem('dnd-shop-buyer:' + SP.roomId); } catch (e) { remembered = null; }
    if (!chars.some(function (c) { return c.id === SP.buyerId; })) {
      SP.buyerId = (remembered && chars.some(function (c) { return c.id === remembered; })) ? remembered : (chars[0] ? chars[0].id : null);
    }
  } else {
    SP.buyerId = SP.charId;
  }
  if (SP.itemId) {
    const cur = SP_CURRENT_SHOP();
    if (!cur || !Array.isArray(cur.items) || !cur.items.some(function (i) { return i.id === SP.itemId; })) SP.itemId = null;
  }
}

// ---------- инвентарь и кошелёк ----------
function SP_WALLET_CP(coins) {
  const c = coins || {};
  return Math.max(0, SP_INT(c.cp, 0)) + Math.max(0, SP_INT(c.sp, 0)) * 10 +
    Math.max(0, SP_INT(c.ep, 0)) * 50 + Math.max(0, SP_INT(c.gp, 0)) * 100 +
    Math.max(0, SP_INT(c.pp, 0)) * 1000;
}
function SP_RENDER_WALLET() {
  const buyer = SP_BUYER();
  const c = buyer && buyer.coins ? buyer.coins : {};
  const map = { platinum: 'pp', gold: 'gp', electrum: 'ep', silver: 'sp', copper: 'cp' };
  Object.keys(map).forEach(function (id) {
    const el = SP_EL(id);
    if (el) el.textContent = String(Math.max(0, SP_INT(c[map[id]], 0)));
  });
}
function SP_RENDER_INVENTORY() {
  const box = SP_EL('invItems');
  if (!box) return;
  const buyer = SP_BUYER();
  const inv = buyer && Array.isArray(buyer.inventory) ? buyer.inventory : [];
  box.innerHTML = '';
  if (!inv.length) {
    box.innerHTML = '<div class="inv-item" style="border-style:dashed;">Пусто</div>';
    return;
  }
  const groups = new Map();
  const extras = [];
  inv.forEach(function (raw) {
    const line = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!line) return;
    const m = line.match(/^(.*?)\s*[×x]\s*(\d+)\s*$/i);
    if (m && m[1].trim()) {
      const name = m[1].trim();
      groups.set(name, (groups.get(name) || 0) + parseInt(m[2], 10));
    } else {
      extras.push(line);
    }
  });
  groups.forEach(function (count, name) {
    const div = document.createElement('div');
    div.className = 'inv-item';
    const nm = document.createElement('span');
    nm.textContent = name;
    div.appendChild(nm);
    const cnt = document.createElement('span');
    cnt.className = 'inv-count';
    cnt.textContent = '× ' + count;
    div.appendChild(cnt);
    box.appendChild(div);
  });
  extras.forEach(function (line) {
    const div = document.createElement('div');
    div.className = 'inv-item';
    div.textContent = line;
    box.appendChild(div);
  });
  if (!box.children.length) box.innerHTML = '<div class="inv-item" style="border-style:dashed;">Пусто</div>';
}

// ---------- редкость (в общем состоянии её нет — выводим по цене) ----------
function SP_RARITY_KEY(item) {
  const raw = item && typeof item.rarity === 'string' ? item.rarity.toLowerCase() : '';
  if (['common', 'uncommon', 'rare', 'epic', 'legendary'].indexOf(raw) >= 0) return raw;
  const p = SP_NUM(item && item.price, 0);
  if (p >= 200) return 'epic';
  if (p >= 75) return 'rare';
  if (p >= 30) return 'uncommon';
  return 'common';
}
function SP_RARITY_NAME(key) {
  return ({ common: 'Обычный', uncommon: 'Необычный', rare: 'Редкий', epic: 'Эпический', legendary: 'Легендарный' })[key] || 'Обычный';
}

// ---------- рендер списка лавок, витрины, шапки ----------
function SP_RENDER_BUYER() {
  if (!SP_IS_MASTER()) return;
  const sel = SP_EL('buyerSelect');
  if (!sel) return;
  const chars = SP.state && Array.isArray(SP.state.chars) ? SP.state.chars : [];
  sel.innerHTML = '';
  chars.forEach(function (c) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.name || c.id;
    sel.appendChild(opt);
  });
  if (SP.buyerId) sel.value = SP.buyerId;
}
function SP_RENDER_SHOPS() {
  const list = SP_EL('shopList');
  if (!list) return;
  list.innerHTML = '';
  const shops = SP.state && Array.isArray(SP.state.shops) ? SP.state.shops : [];
  if (!shops.length) {
    const li = document.createElement('li');
    li.textContent = 'Лавок нет';
    li.style.color = '#85858a';
    list.appendChild(li);
    return;
  }
  shops.forEach(function (s) {
    const li = document.createElement('li');
    if (s.id === SP.shopId) li.classList.add('active');
    const nm = document.createElement('div');
    nm.className = 'shop-name';
    nm.textContent = s.name || 'Без названия';
    li.appendChild(nm);
    if (SP_IS_MASTER() && SP.editing) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'shop-del';
      del.textContent = '×';
      del.title = 'Удалить лавку';
      del.setAttribute('aria-label', 'Удалить лавку');
      del.onclick = function (ev) { ev.stopPropagation(); SP_DELETE_SHOP(s.id); };
      li.appendChild(del);
    }
    li.onclick = function () {
      if (SP.shopId === s.id) return;
      SP.shopId = s.id;
      SP.itemId = null;
      SP_RENDER();
    };
    list.appendChild(li);
  });
}
function SP_RENDER_ITEMS() {
  const grid = SP_EL('itemsGrid');
  if (!grid) return;
  const shop = SP_CURRENT_SHOP();
  grid.innerHTML = '';
  const editing = SP_IS_MASTER() && SP.editing;
  if (!shop) {
    grid.innerHTML = '<div class="empty-note">' + (editing ? 'Создайте первую лавку кнопкой слева.' : 'Лавок пока нет.') + '</div>';
    return;
  }
  const items = Array.isArray(shop.items) ? shop.items : [];
  if (!items.length) {
    grid.innerHTML = '<div class="empty-note">' + (editing ? 'В лавке нет товаров. Нажмите «Добавить товар».' : 'В этой лавке пока нет товаров.') + '</div>';
    return;
  }
  items.forEach(function (it) {
    const card = document.createElement('div');
    card.className = 'item-card' + (editing ? ' editing' : '');
    const avail = Math.max(0, SP_INT(it.avail, 0));
    const total = Math.max(avail, SP_INT(it.total, avail));
    const rarity = SP_RARITY_NAME(SP_RARITY_KEY(it));
    let html = '<div class="item-name">' + SP_ESC(it.name || 'Товар') + '</div>' +
      '<div class="item-desc">' + SP_ESC(it.desc || '') + '</div>';
    if (editing) {
      html += '<div class="item-stock">В наличии: ' + avail + ' из ' + total + '</div>' +
        '<div class="item-footer"><div class="item-price">' + SP_FMT(it.price) + '</div><div class="item-rarity">' + SP_ESC(rarity) + '</div></div>' +
        '<div class="item-edit-actions"><button class="tbtn" type="button" data-sp-act="edit-item">Изменить</button><button class="tbtn item-del" type="button" data-sp-act="delete-item">Удалить</button></div>';
    } else {
      html += '<div class="item-stock">В наличии: ' + (avail > 0 ? avail + ' шт.' : 'нет') + '</div>' +
        '<div class="item-footer"><div class="item-price">' + SP_FMT(it.price) + '</div><div class="item-rarity">' + SP_ESC(rarity) + '</div></div>';
    }
    card.innerHTML = html;
    if (editing) {
      const eb = card.querySelector('[data-sp-act="edit-item"]');
      const db = card.querySelector('[data-sp-act="delete-item"]');
      if (eb) eb.onclick = function (ev) { ev.stopPropagation(); openItemEditor(it.id); };
      if (db) db.onclick = function (ev) { ev.stopPropagation(); SP_DELETE_ITEM(it.id); };
    } else {
      card.onclick = function () { SP_OPEN_BUY(it.id); };
    }
    grid.appendChild(card);
  });
}
function SP_RENDER() {
  if (!SP.state) return;
  SP_EnsureSelection();
  const master = SP_IS_MASTER();
  const editing = master && SP.editing;
  const shop = SP_CURRENT_SHOP();

  document.body.classList.toggle('editing', editing);
  const btnEdit = SP_EL('btnEditMode');
  if (btnEdit) {
    btnEdit.classList.toggle('hidden', !master);
    btnEdit.textContent = editing ? 'Готово' : 'Редактировать';
  }
  const admin = SP_EL('shopAdmin');
  if (admin) admin.classList.toggle('hidden', !editing);
  const buyerSel = SP_EL('buyerSelect');
  if (buyerSel) buyerSel.classList.toggle('hidden', !master);
  const pageTitle = SP_EL('pageTitle');
  if (pageTitle) pageTitle.textContent = editing ? 'Лавка — управление' : 'Лавка торговца';
  SP_RENDER_BUYER();
  SP_RENDER_WALLET();
  SP_RENDER_SHOPS();

  const viewH = SP_EL('shopViewHeader');
  const editH = SP_EL('shopEditHeader');
  if (viewH) viewH.classList.toggle('hidden', editing);
  if (editH) editH.classList.toggle('hidden', !editing);
  if (shop) {
    const sn = SP_EL('shopName'); if (sn) sn.textContent = shop.name || 'Без названия';
    const sd = SP_EL('shopDesc'); if (sd) sd.textContent = shop.description || shop.desc || '';
    if (editing) {
      const en = SP_EL('shopEditName'); if (en) en.value = shop.name || '';
      const ed = SP_EL('shopEditDesc'); if (ed) ed.value = shop.description || shop.desc || '';
    }
  } else {
    const sn = SP_EL('shopName'); if (sn) sn.textContent = '';
    const sd = SP_EL('shopDesc'); if (sd) sd.textContent = '';
    if (editing) {
      const en = SP_EL('shopEditName'); if (en) en.value = '';
      const ed = SP_EL('shopEditDesc'); if (ed) ed.value = '';
    }
  }
  SP_RENDER_ITEMS();
  SP_RENDER_INVENTORY();
}

// ---------- покупка ----------
function SP_OPEN_BUY(itemId) {
  if (SP_IS_MASTER() && SP.editing) return;
  const shop = SP_CURRENT_SHOP();
  const it = shop && Array.isArray(shop.items) ? shop.items.find(function (i) { return i.id === itemId; }) : null;
  if (!shop || !it) return;
  const buyer = SP_BUYER();
  if (!buyer) {
    showToast(SP_IS_MASTER() ? 'Сначала выберите героя-покупателя.' : 'У вашего аккаунта нет персонажа в этой комнате.', true);
    return;
  }
  SP.modalMode = 'buy';
  SP.itemId = itemId;
  SP.qty = 1;
  SP.busyBuy = false;
  SP_EL('buyView').classList.remove('hidden');
  SP_EL('itemEditForm').classList.add('hidden');
  SP_EL('modalName').textContent = it.name || 'Товар';
  SP_EL('modalDesc').innerHTML = SP_ESC(it.desc || 'Без описания') + (SP_IS_MASTER() ? '<br><small>Покупатель: ' + SP_ESC(buyer.name || 'Герой') + '</small>' : '');
  SP_EL('modalRarity').textContent = SP_RARITY_NAME(SP_RARITY_KEY(it));
  SP_EL('modalPrice').textContent = SP_FMT(it.price) + ' зол.';
  SP_EL('modal').classList.add('show');
  SP_UPDATE_QTY();
}
function SP_UPDATE_QTY() {
  const it = SP_CURRENT_ITEM();
  if (!it) return;
  const avail = Math.max(0, SP_INT(it.avail, 0));
  const max = Math.min(99, avail);
  if (max < 1) SP.qty = 1; else SP.qty = Math.max(1, Math.min(max, SP.qty));
  const qtyEl = SP_EL('qty'); if (qtyEl) qtyEl.textContent = String(SP.qty);
  const total = SP_NUM(it.price, 0) * SP.qty;
  const totalEl = SP_EL('totalCost'); if (totalEl) totalEl.textContent = SP_FMT(total);
  const stockEl = SP_EL('modalStock'); if (stockEl) stockEl.textContent = avail > 0 ? String(avail) : 'нет в наличии';
  const buyer = SP_BUYER();
  const wallet = SP_WALLET_CP(buyer ? buyer.coins : null);
  const costCp = Math.round(total * 100);
  const ok = !!buyer && avail >= SP.qty && costCp <= wallet && !SP.busyBuy;
  const btn = SP_EL('btnBuy');
  if (btn) {
    btn.disabled = !ok;
    btn.textContent = SP.busyBuy ? 'Покупка…' : (SP_IS_MASTER() ? 'Купить герою' : 'Купить');
  }
}
function closeModal() {
  if (SP.busyBuy) return;
  const modal = SP_EL('modal');
  if (modal) modal.classList.remove('show');
  SP.modalMode = null;
  SP.itemId = null;
  SP.itemEditId = null;
}
function changeQty(d) {
  if (SP.modalMode !== 'buy' || SP.busyBuy) return;
  const it = SP_CURRENT_ITEM();
  if (!it) return;
  const max = Math.min(99, Math.max(0, SP_INT(it.avail, 0)));
  if (max < 1) { SP_UPDATE_QTY(); return; }
  SP.qty = Math.max(1, Math.min(max, SP.qty + SP_INT(d, 0)));
  SP_UPDATE_QTY();
}
async function buyItem() {
  if (SP.modalMode !== 'buy' || SP.busyBuy) return;
  const shop = SP_CURRENT_SHOP();
  const it = SP_CURRENT_ITEM();
  const buyer = SP_BUYER();
  if (!shop || !it || !buyer) return;
  const avail = Math.max(0, SP_INT(it.avail, 0));
  if (avail < SP.qty) { showToast('Недостаточно товара в наличии.', true); SP_UPDATE_QTY(); return; }
  const price = SP_NUM(it.price, 0);
  const cost = price * SP.qty;
  const costCp = Math.round(cost * 100);
  if (costCp > SP_WALLET_CP(buyer.coins)) { showToast('Недостаточно монет в кошельке героя.', true); return; }
  const payload = { shopId: shop.id, itemId: it.id, qty: SP.qty };
  if (SP_IS_MASTER()) payload.characterId = buyer.id;
  const boughtName = it.name || 'Товар';
  const boughtQty = SP.qty;
  SP.busyBuy = true;
  SP_UPDATE_QTY();
  try {
    const res = await SP_API('/api/rooms/' + encodeURIComponent(SP.roomId) + '/buy', 'POST', payload);
    if (res && res.state) {
      SP.state = res.state;
      SP.version = res.version;
      if (res.role) SP.role = res.role;
      if (res.charId) SP.charId = res.charId;
    }
    SP.busyBuy = false;
    SP.modalMode = null;
    SP.itemId = null;
    SP_EL('modal').classList.remove('show');
    SP_RENDER();
    showToast('Куплено: ' + boughtName + ' x ' + boughtQty + ' за ' + SP_FMT(cost) + ' зол.');
  } catch (e) {
    SP.busyBuy = false;
    showToast(e.message || 'Не удалось купить', true);
    if (e.status === 409 && e.data && e.data.state) {
      SP.state = e.data.state;
      if (e.data.version != null) SP.version = e.data.version;
      SP.modalMode = null;
      SP.itemId = null;
      SP_EL('modal').classList.remove('show');
      SP_RENDER();
    } else {
      SP_UPDATE_QTY();
    }
  }
}

// ---------- мастер: редактирование лавок и товаров ----------
function SP_SCHEDULE_SAVE() {
  if (!SP_IS_MASTER()) return;
  SP_STATUS('Сохранение…');
  if (SP.saveTimer) clearTimeout(SP.saveTimer);
  SP.saveTimer = setTimeout(function () { SP.saveTimer = null; SP_SAVE_NOW(); }, 450);
}
async function SP_SAVE_NOW() {
  if (!SP_IS_MASTER() || !SP.state) return false;
  if (SP.saving) { SP.pendingSave = true; return false; }
  if (SP.saveTimer) { clearTimeout(SP.saveTimer); SP.saveTimer = null; }
  SP.saving = true;
  SP_STATUS('Сохранение…');
  try {
    const res = await SP_API('/api/rooms/' + encodeURIComponent(SP.roomId) + '/state', 'PUT', { state: SP.state, version: SP.version });
    if (res && res.version != null) SP.version = res.version;
    SP_STATUS('Сохранено');
    return true;
  } catch (e) {
    if (e.status === 409 && e.data && e.data.state) {
      SP.state = e.data.state;
      if (e.data.version != null) SP.version = e.data.version;
      SP_RENDER();
      SP_STATUS('Сохранено');
      showToast('Данные лавки изменились в другом окне — загружена свежая версия. Повторите правку.', true);
    } else {
      SP_STATUS('Ошибка сохранения', true);
      showToast(e.message || 'Не удалось сохранить лавки', true);
    }
    return false;
  } finally {
    SP.saving = false;
    if (SP.pendingSave) { SP.pendingSave = false; setTimeout(function () { SP_SAVE_NOW(); }, 0); }
  }
}
function toggleEditMode() {
  if (!SP_IS_MASTER()) return;
  if (SP.saving) { showToast('Дождитесь окончания сохранения.', true); return; }
  SP.editing = !SP.editing;
  if (SP.editing) SP_STATUS('Режим редактирования');
  SP_RENDER();
  if (!SP.editing) {
    if (SP.saveTimer) SP_SCHEDULE_SAVE();
    else SP_STATUS('Сохранено');
  }
}
function SP_ON_HEADER_INPUT(field, value) {
  if (!SP_IS_MASTER() || !SP.editing) return;
  const shop = SP_CURRENT_SHOP();
  if (!shop) return;
  if (field === 'name') shop.name = value; else shop.description = value;
  SP_RENDER_SHOPS();
  SP_SCHEDULE_SAVE();
}
function createShop() {
  if (!SP_IS_MASTER() || !SP.editing) return;
  if (!Array.isArray(SP.state.shops)) SP.state.shops = [];
  const s = { id: SP_UID('s'), name: 'Новая лавка', description: '', icon: 'box', items: [], restockMode: 'full' };
  SP.state.shops.push(s);
  SP.shopId = s.id;
  SP.itemId = null;
  SP_RENDER();
  SP_SAVE_NOW().then(function (ok) { if (ok) showToast('Лавка создана. Введите название и добавьте товары.'); });
  const inp = SP_EL('shopEditName');
  if (inp) { setTimeout(function () { inp.focus(); inp.select(); }, 30); }
}
function SP_DELETE_SHOP(id) {
  if (!SP_IS_MASTER() || !SP.editing) return;
  const shops = Array.isArray(SP.state.shops) ? SP.state.shops : [];
  if (shops.length <= 1) { showToast('Нельзя удалить единственную лавку.', true); return; }
  const s = shops.find(function (x) { return x.id === id; });
  if (!s) return;
  if (!confirm('Удалить лавку «' + (s.name || 'Без названия') + '» вместе с товарами?')) return;
  SP.state.shops = shops.filter(function (x) { return x.id !== id; });
  if (SP.shopId === id) { SP.shopId = SP.state.shops[0] ? SP.state.shops[0].id : null; SP.itemId = null; }
  SP_RENDER();
  SP_SAVE_NOW().then(function (ok) { if (ok) showToast('Лавка удалена.'); });
}
function openItemEditor(itemId) {
  if (!SP_IS_MASTER()) { showToast('Редактировать товары может только мастер.', true); return; }
  if (!SP.editing) { showToast('Нажмите «Редактировать», чтобы изменять товары.', true); return; }
  const shop = SP_CURRENT_SHOP();
  if (!shop) { showToast('Сначала создайте лавку.', true); return; }
  const it = itemId ? (shop.items || []).find(function (i) { return i.id === itemId; }) : null;
  if (itemId && !it) return;
  SP.modalMode = 'edit-item';
  SP.itemEditId = it ? it.id : null;
  SP_EL('buyView').classList.add('hidden');
  SP_EL('itemEditForm').classList.remove('hidden');
  SP_EL('itemEditTitle').textContent = it ? 'Редактирование товара' : 'Новый товар';
  SP_EL('itemEditName').value = it ? (it.name || '') : '';
  SP_EL('itemEditDesc').value = it ? (it.desc || '') : '';
  SP_EL('itemEditPrice').value = it ? SP_FMT(it.price) : '10';
  SP_EL('itemEditTotal').value = it ? String(Math.max(0, SP_INT(it.total, 0))) : '5';
  SP_EL('itemEditAvail').value = it ? String(Math.max(0, SP_INT(it.avail, 0))) : '5';
  SP_EL('modal').classList.add('show');
  setTimeout(function () { const inp = SP_EL('itemEditName'); if (inp) { inp.focus(); inp.select(); } }, 30);
}
async function saveItemForm(ev) {
  if (ev) ev.preventDefault();
  if (!SP_IS_MASTER() || !SP.editing) return;
  const name = SP_EL('itemEditName').value.trim();
  if (!name) { showToast('Укажите название товара.', true); return; }
  const desc = SP_EL('itemEditDesc').value.trim();
  const price = SP_NUM(String(SP_EL('itemEditPrice').value).replace(',', '.'), NaN);
  if (!Number.isFinite(price) || price < 0) { showToast('Цена должна быть неотрицательным числом.', true); return; }
  const total = Math.floor(SP_NUM(String(SP_EL('itemEditTotal').value).trim(), NaN));
  if (!Number.isFinite(total) || total < 1) { showToast('«Всего» должно быть целым числом от 1.', true); return; }
  let avail = Math.floor(SP_NUM(String(SP_EL('itemEditAvail').value).trim(), NaN));
  if (!Number.isFinite(avail) || avail < 0) { showToast('«В наличии» должно быть целым числом от 0.', true); return; }
  if (avail > total) avail = total;
  const shop = SP_CURRENT_SHOP();
  if (!shop) return;
  if (!Array.isArray(shop.items)) shop.items = [];
  const isNew = !SP.itemEditId;
  let it = null;
  if (isNew) {
    it = { id: SP_UID('i'), name: name, desc: desc, price: price, total: total, avail: avail, icon: 'box', img: null };
    shop.items.push(it);
  } else {
    it = shop.items.find(function (i) { return i.id === SP.itemEditId; });
    if (!it) return;
    it.name = name; it.desc = desc; it.price = price; it.total = total; it.avail = avail;
  }
  SP.modalMode = null;
  SP.itemEditId = null;
  SP_EL('modal').classList.remove('show');
  SP_RENDER();
  const ok = await SP_SAVE_NOW();
  if (ok) showToast(isNew ? 'Товар добавлен в лавку.' : 'Товар сохранён.');
}
function SP_DELETE_ITEM(itemId) {
  if (!SP_IS_MASTER() || !SP.editing) return;
  const shop = SP_CURRENT_SHOP();
  if (!shop || !Array.isArray(shop.items)) return;
  const it = shop.items.find(function (i) { return i.id === itemId; });
  if (!it) return;
  if (!confirm('Удалить товар «' + (it.name || 'Товар') + '» из лавки?')) return;
  shop.items = shop.items.filter(function (i) { return i.id !== itemId; });
  if (SP.itemId === itemId) SP.itemId = null;
  SP_RENDER();
  SP_SAVE_NOW().then(function (ok) { if (ok) showToast('Товар удалён из лавки.'); });
}
async function SP_ADMIN_ACTION(path, payload) {
  if (!SP_IS_MASTER() || !SP.editing) return;
  if (SP.saving) { showToast('Дождитесь окончания сохранения и повторите.', true); return; }
  if (SP.saveTimer) {
    const ok = await SP_SAVE_NOW();
    if (!ok) { showToast('Сначала сохраните правки.', true); return; }
  }
  const res = await SP_API('/api/rooms/' + encodeURIComponent(SP.roomId) + '/' + path, 'POST', payload);
  if (res) {
    if (res.state) SP.state = res.state;
    if (res.version != null) SP.version = res.version;
    if (res.role) SP.role = res.role;
    SP_RENDER();
  }
  return res;
}
async function randomizeShop() {
  if (!SP_IS_MASTER() || !SP.editing) return;
  const shop = SP_CURRENT_SHOP();
  if (!shop) return;
  if (!confirm('Пересобрать наличие в лавке «' + (shop.name || '') + '» случайным образом?')) return;
  const btn = SP_EL('btnRandomize');
  if (btn) btn.disabled = true;
  try {
    await SP_ADMIN_ACTION('randomize-shop', { shopId: shop.id });
    showToast('Наличие в лавке пересобрано.');
  } catch (e) {
    showToast(e.message || 'Не удалось пересобрать наличие', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function nextGameDay() {
  if (!SP_IS_MASTER() || !SP.editing) return;
  if (!confirm('Перейти к следующему игровому дню? Наличие всех лавок восстановится, а Пустота усилится.')) return;
  const btn = SP_EL('btnNextDay');
  if (btn) btn.disabled = true;
  try {
    const res = await SP_ADMIN_ACTION('next-day', { days: 1 });
    showToast('Наступил игровой день ' + (res && res.gameDay != null ? res.gameDay : '') + '. Лавки пополнены.');
  } catch (e) {
    showToast(e.message || 'Не удалось перевести день', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- фоновая синхронизация ----------
async function SP_POLL_TICK() {
  if (!SP.loaded || SP.polling || SP.saving || SP.busyBuy || SP.editing) return;
  if (document.hidden) return;
  if (SP.saveTimer) return;
  const active = document.activeElement;
  const tag = active && active.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const modal = SP_EL('modal');
  if (modal && modal.classList.contains('show')) return;
  SP.polling = true;
  try {
    const res = await SP_API('/api/rooms/' + encodeURIComponent(SP.roomId) + '/state');
    if (res && res.state && res.version !== SP.version) {
      SP.state = res.state;
      SP.version = res.version;
      if (res.role) SP.role = res.role;
      if (res.charId !== undefined && res.charId !== null) SP.charId = res.charId;
      SP_RENDER();
    }
  } catch (e) { /* временная сетевая ошибка — попробуем на следующем тике */ }
  finally { SP.polling = false; }
}

// ---------- запуск ----------
async function SP_BOOT() {
  try {
    const me = await SP_API('/api/auth/me');
    if (!me || !me.authenticated || !me.session || !me.session.roomId) { window.location.href = '/'; return; }
    SP.roomId = me.session.roomId;
    SP.role = me.session.role || 'player';
    SP.charId = me.session.characterId || null;
    try {
      const savedBuyer = sessionStorage.getItem('dnd-shop-buyer:' + SP.roomId);
      if (savedBuyer) SP.buyerId = savedBuyer;
    } catch (e) { /* ignore */ }
    const res = await SP_API('/api/rooms/' + encodeURIComponent(SP.roomId) + '/state');
    SP.state = res.state;
    SP.version = res.version;
    if (res.role) SP.role = res.role;
    if (res.charId !== undefined && res.charId !== null) SP.charId = res.charId;
    SP.loaded = true;
    SP_STATUS(SP_IS_MASTER() ? 'Сохранено' : '');
    SP_EnsureSelection();
    if (SP_IS_MASTER() && SP.buyerId) SP_RememberBuyer();
    SP_RENDER();
    setInterval(SP_POLL_TICK, 1700);
  } catch (e) {
    SP_STATUS('Ошибка загрузки', true);
    const grid = SP_EL('itemsGrid');
    if (grid) grid.innerHTML = '<div class="empty-note">Не удалось загрузить лавки: ' + SP_ESC(e && e.message ? e.message : 'ошибка') + '</div>';
  }
}

// Слушатели (скрипт подключён в конце body, DOM уже готов).
(function initShopListeners() {
  const en = SP_EL('shopEditName');
  if (en) en.addEventListener('input', function () { SP_ON_HEADER_INPUT('name', this.value); });
  const ed = SP_EL('shopEditDesc');
  if (ed) ed.addEventListener('input', function () { SP_ON_HEADER_INPUT('description', this.value); });
  const sel = SP_EL('buyerSelect');
  if (sel) sel.addEventListener('change', function () {
    SP.buyerId = this.value;
    SP_RememberBuyer();
    SP_RENDER();
  });
  const modal = SP_EL('modal');
  if (modal) modal.addEventListener('click', function (ev) { if (ev.target === modal) closeModal(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') closeModal();
  });
})();

SP_BOOT();
