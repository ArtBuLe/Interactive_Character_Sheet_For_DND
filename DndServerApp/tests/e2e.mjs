// Сквозные UI-сценарии DndServerApp (playwright-core + установленный Chrome, headless).
// Мастер: обход экранов, уровень, генерация НПС, сокровищницы, next-day/randomize, инициатива,
// ручной урон с защитами, per-player reveal; игрок: отряд, задания, фракции, покупка, броски,
// бой (перемещение/атака/конец хода), заметки, changelog; сохранение после reload.
//
// Запуск: npm run test:full  (или node e2e.mjs)
import {
  BASE_URL,
  assert,
  assertDeepEqual,
  assertEqual,
  assertIncludes,
  assertNotIncludes,
  assertNotEqual,
  runChecks,
} from './lib/harness.mjs';
import { ApiClient, demoClient } from './lib/api.mjs';
import {
  assertClean,
  clickButton,
  expectLoginError,
  gotoSection,
  loginDemo,
  loginForm,
  logout,
  navItems,
  pageText,
  screenText,
  waitForLoginScreen,
  waitForSaved,
  waitForWorkspace,
} from './lib/ui.mjs';

const ROOM = 'demo-campaign';
const clone = (v) => JSON.parse(JSON.stringify(v));
const tag = () => Date.now().toString(36).slice(-6);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const charById = (state, id) => (state.chars || []).find((c) => c.id === id);
const bestById = (state, id) => (state.bestiary || []).find((b) => b.id === id);
const coppers = (c) => {
  const k = c?.coins || {};
  return (k.cp || 0) + (k.sp || 0) * 10 + (k.gp || 0) * 100 + (k.ep || 0) * 50 + (k.pp || 0) * 1000;
};
function invQty(inv, name) {
  if (!Array.isArray(inv)) return 0;
  let total = 0;
  for (const raw of inv) {
    const s = typeof raw === 'string' ? raw : raw?.name ? String(raw.name) : JSON.stringify(raw);
    if (!s.includes(name)) continue;
    const m = /(?:×|x|\*)\s*(\d+)\s*$/.exec(s.trim());
    total += m ? Number(m[1]) : 1;
  }
  return total;
}

async function readState(client, roomId = ROOM) {
  const r = await client.getState(roomId);
  if (r.status !== 200) throw new Error(`GET state: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
  return { state: r.data.state, version: r.data.version, data: r.data };
}

async function snapshotOf(admin) {
  return readState(admin);
}

// Take a snapshot and arm automatic rollback (runs in the runner's finally even if the check throws).
async function takeSnapshot(ctx, admin) {
  const snap = await snapshotOf(admin);
  ctx.rollback = async () => {
    if (ctx.__restored) return;
    try {
      await restore(ctx, admin, snap);
    } catch (e) {
      console.warn(`[rollback warn] restore failed: ${e.message}`);
    }
  };
  return snap;
}

async function restore(ctx, admin, snap) {
  // Stop client sync/polling before restoring, so stale pages do not push over the restored state.
  for (const info of ctx.pages) {
    try {
      await info.page.evaluate(() => {
        try {
          if (window.DndSync) {
            if (typeof window.DndSync.stop === 'function') window.DndSync.stop();
            window.DndSync.ready = false;
            window.DndSync.dirty = false;
          }
        } catch (_) {}
      });
    } catch {
      /* page may be closed */
    }
  }
  const cur = await readState(admin);
  const r = await admin.putState(ROOM, snap.state, cur.version);
  assertEqual(r.status, 200, `restore demo state: HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
  ctx.__restored = true;
  await sleep(150);
}

async function poll(fn, predicate, { timeout = 8000, interval = 200, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  let lastErr;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      if (predicate(last)) return last;
    } catch (e) {
      lastErr = e;
    }
    await sleep(interval);
  }
  throw new Error(`${label}: condition not met within ${timeout}ms (last=${JSON.stringify(last)?.slice(0, 400)}${lastErr ? `, error=${lastErr.message}` : ''})`);
}

function pickAffordable(state, cid, qty = 1) {
  const w = coppers(charById(state, cid));
  let best = null;
  for (const shop of state.shops || []) {
    for (const item of shop.items || []) {
      const priceCp = Math.round(Number(item.price) * 100);
      if (priceCp <= 0 || Number(item.avail) < qty) continue;
      const cost = priceCp * qty;
      if (cost > w) continue;
      if (!best || cost < best.cost) best = { shop, item, priceCp, cost, qty };
    }
  }
  return best;
}

// Free adjacent cell for a token on the current battle map.
function freeNeighbor(state, tok, prefer = null) {
  const map = state.combat?.map || {};
  const cols = Number(map.cols) || 15;
  const rows = Number(map.rows) || 9;
  const occupied = new Set((state.combat.tokens || []).filter((t) => t.hp > 0 && t.id !== tok.id).map((t) => `${t.x},${t.y}`));
  const ok = (x, y) => {
    if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
    const ch = String((map.grid || [])[y] || '')[x];
    return ch !== '#' && ch !== 'p' && ch !== '~' && !occupied.has(`${x},${y}`);
  };
  if (prefer && ok(prefer.x, prefer.y)) {
    return { x: prefer.x, y: prefer.y, cost: Math.max(Math.abs(prefer.x - tok.x), Math.abs(prefer.y - tok.y)) * 5 };
  }
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [1, -1], [-1, 1]]) {
    const x = tok.x + dx;
    const y = tok.y + dy;
    if (ok(x, y)) return { x, y, cost: Math.max(Math.abs(dx), Math.abs(dy)) * 5 };
  }
  return null;
}

// Master PUT: make the player's own token current.
async function setTurnToPlayer(admin, tokenId) {
  const cur = await readState(admin);
  const c = cur.state.combat;
  const idx = c.order.indexOf(tokenId);
  assert(idx >= 0, `token ${tokenId} is in combat.order [${c.order.join(', ')}]`);
  const tok = c.tokens.find((t) => t.id === tokenId);
  tok.moveUsed = 0;
  tok.act = { a: false, b: false, r: false };
  c.turnIndex = idx;
  const r = await admin.putState(ROOM, cur.state, cur.version);
  assertEqual(r.status, 200, `master set turn to ${tokenId}: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
  const after = await readState(admin);
  assertEqual(after.state.combat.order[after.state.combat.turnIndex], tokenId, 'turn persisted');
  return after;
}

const ATT_LABELS = ['враждебен', 'насторожен', 'нейтрален', 'дружелюбен', 'предан'];

const checks = [
  {
    id: 'E2E-01',
    name: 'Мастер: обход всех мастер-экранов (Персонажи, Бестиарий, Фракции, Квесты, Лавка, События, Сокровищницы, Пустота, Превью, Бой, Журнал)',
    async fn(ctx) {
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      const expected = [
        ['chars', /Отряд|Персонажи/],
        ['best', /Бестиарий/],
        ['factions', /Фракции/],
        ['quests', /Квесты/],
        ['shop', /Лавка/],
        ['events', /Книга событий/],
        ['loot', /Сокровищницы/],
        ['void', /Пустота/],
        ['player', /Превью|глазами игрока|игрок/i],
        ['combat', /Поле боя|Бой/],
        ['changelog', /Журнал изменений/],
      ];
      const seen = [];
      for (const [screen, re] of expected) {
        await gotoSection(page, 'master', screen);
        if (screen === 'changelog') {
          await page.waitForFunction(() => /записей|Пока нет записей|Журнал изменений/.test(document.getElementById('screen')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
          await page.waitForTimeout(600);
        }
        const text = await screenText(page);
        assert(text.trim().length > 60, `master screen "${screen}" rendered non-empty (got ${text.trim().length} chars)`);
        assert(re.test(text), `master screen "${screen}" should contain ${re}; got: ${text.replace(/\s+/g, ' ').slice(0, 260)}`);
        assertNotIncludes(text.slice(0, 5000), 'Сбой.', `master screen "${screen}" must not show a crash message`);
        assert(await page.locator('#screen .boot-msg.err').count() === 0, `no boot error on "${screen}"`);
        await ctx.shot(page, `master-${screen}`, { fullPage: true });
        seen.push(screen);
      }
      console.log(`      visited: ${seen.join(', ')}`);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-02',
    name: 'Игрок: обход экранов (Лист, Отряд, Квесты, Бой, Фракции, Лавка, Журнал); нет мастер-кнопок, скрытых данных и чужих секретов',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const master = (await readState(admin)).state;
      // Dynamic forbidden strings for PC c1 based on the master's view.
      const forbidden = [];
      const visibleQuest = (q) => q.issued === true && q.status !== 'cancelled' && (q.scope !== 'personal' || (q.charIds || []).includes('c1'));
      const safeHiddenTitles = new Set(['Долг кузнеца', 'Украденное имя', 'Шёпот под мельницей']);
      for (const q of master.quests || []) {
        if (!visibleQuest(q)) {
          if (q.secretDesc) forbidden.push(q.secretDesc);
          if (q.title && safeHiddenTitles.has(q.title)) forbidden.push(q.title);
        } else if (q.secretHidden !== false && q.secretDesc) {
          forbidden.push(q.secretDesc);
        }
      }
      const visibleFactions = (master.factions || []).filter((f) => f.known === true || (f.visibleTo || []).includes('c1'));
      const factionNpc = new Set();
      for (const f of visibleFactions) {
        for (const m of f.members || []) if (m.open === true || (m.players || []).includes('c1')) factionNpc.add(typeof m === 'string' ? m : m.npc);
      }
      const combatNpc = new Set((master.combat?.tokens || []).filter((t) => String(t.ref || '').startsWith('best:')).map((t) => t.ref.slice(5)));
      for (const f of master.factions || []) {
        if (visibleFactions.some((x) => x.id === f.id)) continue;
        if (f.name && f.name.length > 5) forbidden.push(f.name);
        if (f.info) forbidden.push(f.info);
        if (f.goals) forbidden.push(f.goals);
      }
      for (const b of master.bestiary || []) {
        if (b.fullDesc) forbidden.push(b.fullDesc);
        if (!factionNpc.has(b.id) && !combatNpc.has(b.id)) {
          if (b.name && b.name.length > 4) forbidden.push(b.name);
          if (b.publicDesc) forbidden.push(b.publicDesc);
        }
      }
      forbidden.push('DND2024');
      const forbidUnique = [...new Set(forbidden.filter((s) => s && s.length >= 5))];

      const page = await ctx.openPage('player');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      const nav = await navItems(page);
      const ids = nav.map((n) => n.screen);
      for (const s of ['sheet', 'party', 'quests', 'combat', 'factions', 'shop', 'changelog']) {
        assert(ids.includes(s), `player nav includes "${s}", got [${ids.join(', ')}]`);
      }
      for (const s of ['best', 'events', 'void', 'chars', 'loot']) assert(!ids.includes(s), `player nav must not include master-only "${s}"`);

      const screens = [
        ['sheet', /Лист персонажа/],
        ['party', /Отряд/],
        ['quests', /Квесты/],
        ['factions', /Фракции/],
        ['shop', /Лавка/],
        ['combat', /Поле боя|Бой/],
        ['changelog', /журнал/i],
      ];
      let fullText = '';
      for (const [screen, re] of screens) {
        await gotoSection(page, 'player', screen);
        if (screen === 'changelog') {
          await page.waitForFunction(() => /записей|Пока нет записей|журнал/i.test(document.getElementById('screen')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
          await page.waitForTimeout(500);
        }
        const text = await screenText(page);
        assert(text.trim().length > 60, `player screen "${screen}" rendered non-empty (got ${text.trim().length} chars)`);
        assert(re.test(text), `player screen "${screen}" should contain ${re}; got: ${text.replace(/\s+/g, ' ').slice(0, 240)}`);
        fullText += '\n' + text;

        if (screen === 'party') {
          assertIncludes(text, 'приблизительн', 'party screen must explain that allies are approximate');
          assert(/Торин|Лиэль|Освальд/.test(text), 'party screen lists allies');
          assert(/(цел|ранен|при смерти)/.test(text), 'party screen shows approximate ally state (hpBand)');
        }
        if (screen === 'quests') {
          assertIncludes(text, 'Запретная страница', 'P sees own quest s3');
          assertIncludes(text, 'Тайное знание Алдуса', 'P sees s3 reward');
          assertIncludes(text, 'Страница написана почерком Алдуса', 'P sees own charInfo entry of s3');
        }
        if (screen === 'factions') {
          assertIncludes(text, 'Орден Святой Агнессы', 'P sees known faction f1');
          assertIncludes(text, 'Гильдия Медовых Луг', 'P sees known faction f3');
          assert(ATT_LABELS.some((l) => text.includes(l)), 'faction screen shows attitude labels for visible NPCs');
        }
        if (screen === 'shop') {
          assert(/Кузница Бранда|Длинный меч|Щит стальной|Кольчуга/.test(text), `shop screen lists goods of the default shop; got: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
        }
        // Master-only controls must not exist in the player DOM at all.
        for (const sel of [
          '[data-act="gen-npc"]', '[data-act="level-up"]', '[data-act="shop-next-day"]', '[data-act="shop-randomize"]',
          '[data-act="best-new"]', '[data-act="loot-new"]', '[data-act="ev-cat"]', '[data-act="char-new"]', '[data-act="fac-create"]',
        ]) {
          assert((await page.locator(sel).count()) === 0, `player DOM must not contain master control ${sel} (screen ${screen})`);
        }
        await ctx.shot(page, `player-${screen}`, { fullPage: true });
      }
      // Forbidden data must not appear on ANY player screen.
      const leaks = [];
      for (const s of forbidUnique) {
        if (fullText.includes(s)) leaks.push(s.slice(0, 70));
      }
      assert(leaks.length === 0, `player screens leak hidden data (${leaks.length}): ${JSON.stringify(leaks.slice(0, 6))}`);
      console.log(`      player screens ok; forbidden strings checked: ${forbidUnique.length}; no leaks`);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-03',
    name: 'Мастер: редактирование заметки c1 через UI → сохранение в БД → reload → значение на месте',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const original = charById(snap.state, 'c1').notes || '';
      const marker = `QA-UI-заметка-мастера-${tag()}`;
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'chars');
      await page.locator('button[data-act="char-open"][data-id="c1"]').first().click();
      const noteArea = page.locator('#modal-root textarea[data-bind="chars.c1.notes"]');
      await noteArea.waitFor({ state: 'visible', timeout: 10000 });
      await noteArea.fill(marker);
      await noteArea.blur();
      await sleep(300);
      await waitForSaved(page);
      await page.locator('#modal-root button[data-act="modal-close"]').first().click();
      await sleep(400);
      // persisted in DB (server read from a fresh client)
      await poll(async () => (await readState(admin)).state, (st) => charById(st, 'c1').notes === marker, { label: 'master notes saved in DB' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'chars');
      await page.locator('button[data-act="char-open"][data-id="c1"]').first().click();
      const noteAfter = page.locator('#modal-root textarea[data-bind="chars.c1.notes"]');
      await noteAfter.waitFor({ state: 'visible', timeout: 10000 });
      assertEqual(await noteAfter.inputValue(), marker, 'notes value after reload (UI)');
      await ctx.shot(page, 'master-notes-reload');
      await page.locator('#modal-root button[data-act="modal-close"]').first().click();
      assertNotEqual(original, marker, 'precondition: marker differs from original note');
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-04',
    name: 'Игрок: редактирование заметки c1 через UI → reload → значение сохранилось в БД; чужие PC не тронуты',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const original = charById(snap.state, 'c1').notes || '';
      const b2 = clone(charById(snap.state, 'c2'));
      const marker = `QA-UI-заметка-игрока-${tag()}`;
      const page = await ctx.openPage('player');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'sheet');
      const noteArea = page.locator('#screen textarea[data-bind="chars.c1.notes"]');
      await noteArea.waitFor({ state: 'visible', timeout: 10000 });
      await noteArea.fill(marker);
      await noteArea.blur();
      await sleep(300);
      await waitForSaved(page);
      await poll(async () => (await readState(admin)).state, (st) => charById(st, 'c1').notes === marker, { label: 'player notes saved in DB' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'sheet');
      const noteAfter = page.locator('#screen textarea[data-bind="chars.c1.notes"]');
      await noteAfter.waitFor({ state: 'visible', timeout: 10000 });
      assertEqual(await noteAfter.inputValue(), marker, 'player notes value after reload (UI)');
      const after = (await readState(admin)).state;
      assertEqual(charById(after, 'c1').notes, marker, 'player notes persisted (DB)');
      assertDeepEqual(charById(after, 'c2'), b2, 'other PC c2 must not be changed by player notes edit');
      assertNotEqual(original, marker, 'precondition: marker differs');
      await ctx.shot(page, 'player-notes-reload', { fullPage: true });
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-06',
    name: 'Игрок: покупка в лавке через UI (товар → модалка → «Купить») → монеты/остаток/инвентарь → reload',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const before = snap.state;
      const pick = pickAffordable(before, 'c1', 1);
      assert(pick, 'precondition: c1 has an affordable item');
      const bWallet = coppers(charById(before, 'c1'));
      const page = await ctx.openPage('player');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'shop');
      // select shop and open the item card
      const tpl = page.locator(`.tpl[data-id="${pick.shop.id}"]`);
      if (await tpl.count()) {
        await tpl.first().click();
        await sleep(250);
      }
      const itemBtn = page.locator(`.shop-item[data-id="${pick.item.id}"]`);
      await itemBtn.waitFor({ state: 'visible', timeout: 10000 });
      await ctx.shot(page, 'shop-before', { fullPage: true });
      await itemBtn.click();
      const buyForm = page.locator('#modal-root form[data-form="buy"]');
      await buyForm.waitFor({ state: 'visible', timeout: 10000 });
      await ctx.shot(page, 'shop-buy-modal');
      await page.locator('#modal-root button[type="submit"]').click();
      await poll(async () => (await readState(admin)).state, (st) => coppers(charById(st, 'c1')) === bWallet - pick.cost, { label: 'buy charged wallet', timeout: 10000 });
      const after = (await readState(admin)).state;
      assertEqual(itemByIdSafe(after, pick.shop.id, pick.item.id).avail, pick.item.avail - 1, 'shop stock -1');
      assertEqual(invQty(charById(after, 'c1').inventory, pick.item.name), invQty(charById(before, 'c1').inventory, pick.item.name) + 1, 'inventory +1');
      await poll(async () => (await page.locator('#modal-root form[data-form="buy"]').count()), (n) => n === 0, { label: 'buy modal closed', timeout: 5000 }).catch(() => {});
      await waitForSaved(page);
      await sleep(350);
      await ctx.shot(page, 'shop-after', { fullPage: true });
      const afterText = await pageText(page);
      assertIncludes(afterText, pick.item.name, 'bought item appears on shop screen');
      // reload: stock and wallet persist
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'shop');
      const tpl2 = page.locator(`.tpl[data-id="${pick.shop.id}"]`);
      if (await tpl2.count()) {
        await tpl2.first().click();
        await sleep(250);
      }
      const itemText = await page.locator(`.shop-item[data-id="${pick.item.id}"]`).innerText();
      assertIncludes(itemText.replace(/\s+/g, ' '), String(pick.item.avail - 1), `after reload item shows remaining stock ${pick.item.avail - 1} (got "${itemText.replace(/\s+/g, ' ').slice(0, 120)}")`);
      const textReload = await pageText(page);
      assertIncludes(textReload, pick.item.name, 'inventory after reload contains bought item');
      await ctx.shot(page, 'shop-reload', { fullPage: true });
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-07',
    name: 'Игрок: кубы через UI — формула 2d6+3 и ручной ИРЛ-бросок 10 огонь + 5 огонь = 15; записи в БД',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const T = tag();
      const fLabel = `QA-UI-формула-${T}`;
      const mLabel = `QA-UI-ручной-${T}`;
      const page = await ctx.openPage('player');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      await page.locator('#diceBtn').click();
      const formula = page.locator('#diceFormula');
      await formula.waitFor({ state: 'visible', timeout: 10000 });
      await formula.fill('2d6+3');
      await page.locator('#diceLabel').fill(fLabel);
      await page.locator('[data-dice-act="formula"]').click();
      await page.waitForFunction(() => /\d/.test(document.getElementById('diceLast')?.innerText || '') && !/^—/.test((document.getElementById('diceLast')?.innerText || '').trim()), null, { timeout: 10000 });
      const formulaText = (await page.locator('#diceLast').innerText()).replace(/\s+/g, ' ');
      const fm = /(\d+)\s*$/.exec(formulaText.trim());
      assert(fm, `formula result shown in #diceLast, got "${formulaText}"`);
      const formulaTotal = Number(fm[1]);
      assert(formulaTotal >= 5 && formulaTotal <= 15, `2d6+3 result in 5..15, got ${formulaTotal}`);

      // manual typed roll
      const rows = page.locator('#diceManualRows .dice-manual-row');
      assert((await rows.count()) >= 2, 'two manual rows available');
      await rows.nth(0).locator('.dice-manual-value').fill('10');
      await rows.nth(0).locator('.dice-manual-type').selectOption('огонь');
      await rows.nth(1).locator('.dice-manual-value').fill('5');
      await rows.nth(1).locator('.dice-manual-type').selectOption('огонь');
      await page.locator('#diceManualLabel').fill(mLabel);
      await page.locator('[data-dice-act="manual"]').click();
      await page.waitForFunction(() => /ИРЛ/.test(document.getElementById('diceLast')?.innerText || '') && /15/.test(document.getElementById('diceLast')?.innerText || ''), null, { timeout: 10000 });
      const manualText = (await page.locator('#diceLast').innerText()).replace(/\s+/g, ' ');
      assertIncludes(manualText, '15', 'manual roll shows total 15');
      await sleep(500);
      const st = await poll(async () => (await readState(admin)).state, (s) => (s.diceLog || []).some((e) => JSON.stringify(e).includes(fLabel)) && (s.diceLog || []).some((e) => JSON.stringify(e).includes(mLabel)), { label: 'both rolls saved in diceLog', timeout: 10000 });
      const fe = st.diceLog.find((e) => JSON.stringify(e).includes(fLabel));
      const me = st.diceLog.find((e) => JSON.stringify(e).includes(mLabel));
      assertEqual(fe.total, formulaTotal, 'formula roll persisted total matches UI');
      assertEqual(me.total, 15, 'manual roll persisted total 15');
      assertIncludes(JSON.stringify(me), 'огонь', 'manual roll persisted with damage type "огонь"');
      await ctx.shot(page, 'dice-modal');
      console.log(`      formula 2d6+3 = ${formulaTotal}; manual 10 огонь + 5 огонь = 15; diceLog entries persisted`);
      await page.locator('#modal-root [data-act="modal-close"]').first().click().catch(() => {});
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-09',
    name: 'Игрок в бою через UI: перемещение фишки, reload, атака по врагу, «Завершить ход»; состояние в БД',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      // Determine the player's own token from state and transfer the turn to it (master action).
      const st0 = snap.state;
      const ownTok = st0.combat.tokens.find((t) => t.ref === 'char:c1');
      assert(ownTok, 'c1 token in combat');
      await setTurnToPlayer(admin, ownTok.id);

      const page = await ctx.openPage('player');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'combat');
      await page.locator('#board').waitFor({ state: 'visible', timeout: 10000 });
      await sleep(400);
      const combatText = await screenText(page);
      assert(/ваш ход|это вы|Завершить ход/.test(combatText), 'combat screen is shown with turn controls');
      await ctx.shot(page, 'combat-start', { fullPage: true });

      // Move: prefer cell (9,4) to get adjacent to k6; otherwise any free neighbour.
      const curState = (await readState(admin)).state;
      const tok = curState.combat.tokens.find((t) => t.id === ownTok.id);
      const cell = freeNeighbor(curState, tok, { x: 9, y: 4 });
      assert(cell, 'free destination cell for c1');
      await page.locator(`#board .cell[data-x="${cell.x}"][data-y="${cell.y}"]`).click();
      await poll(async () => (await readState(admin)).state, (s) => {
        const t = s.combat.tokens.find((x) => x.id === ownTok.id);
        return t.x === cell.x && t.y === cell.y && t.moveUsed === cell.cost;
      }, { label: 'UI move saved to DB', timeout: 10000 });
      await waitForSaved(page);
      await ctx.shot(page, 'combat-moved', { fullPage: true });
      const moved = (await readState(admin)).state;

      // Reload: position persists.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'combat');
      await page.locator('#board').waitFor({ state: 'visible', timeout: 10000 });
      await sleep(400);
      const afterReload = (await readState(admin)).state;
      const tokR = afterReload.combat.tokens.find((t) => t.id === ownTok.id);
      assertEqual(tokR.x, cell.x, 'token x persisted after reload');
      assertEqual(tokR.y, cell.y, 'token y persisted after reload');

      // Attack: click the nearest alive foe token (within 2 cells of the player's token); then weapon button in modal.
      const meTok = tokR;
      const target = afterReload.combat.tokens
        .filter((t) => t.hp > 0 && t.id !== meTok.id && (t.side === 'foe' || String(t.ref).startsWith('best:')))
        .map((t) => ({ t, d: Math.max(Math.abs(t.x - meTok.x), Math.abs(t.y - meTok.y)) }))
        .sort((a, b) => a.d - b.d)[0];
      assert(target, 'alive foe token exists');
      let attackDone = false;
      if (target.d <= 2) {
        const logLenBefore = (afterReload.combat.log || []).length;
        const targetHpBefore = target.t.hp;
        // Click the foe's token on the board → opens the interaction modal (data-act="tok" on .token).
        // NOTE: #modal-root is a fixed-position container with a zero-size box, so wait for a visible child, not the root.
        await page.locator(`#board .token[data-id="${target.t.id}"]`).click();
        const atkBtn = page.locator('#modal-root [data-act="interact-attack"]').first();
        await atkBtn.waitFor({ state: 'visible', timeout: 8000 });
        if (await atkBtn.count()) {
          await atkBtn.click();
          const afterAtk = await poll(async () => (await readState(admin)).state, (s) => {
            const a = s.combat.tokens.find((x) => x.id === ownTok.id);
            const log = s.combat.log || [];
            return a.act?.a === true && log.length > logLenBefore;
          }, { label: 'UI attack saved (act.a=true, log grew)', timeout: 10000 });
          const tAfter = afterAtk.combat.tokens.find((x) => x.id === target.t.id);
          assert(tAfter.hp <= targetHpBefore, `target hp must not increase: ${targetHpBefore} -> ${tAfter.hp}`);
          const newLogs = (afterAtk.combat.log || []).slice(logLenBefore).map((l) => l.t || '').join(' | ');
          assert(/Эйра|Лунная Пыль/.test(newLogs) && /Волк|Страж|Культист/.test(newLogs), `attack log mentions attacker and target, got: ${newLogs.slice(0, 220)}`);
          attackDone = true;
          await sleep(350);
          await ctx.shot(page, 'combat-attack', { fullPage: true });
          console.log(`      attack log: ${newLogs.replace(/\s+/g, ' ').slice(0, 160)}`);
        } else {
          console.log('      note: no interact-attack button in modal — skipping attack');
        }
      } else {
        console.log(`      note: nearest foe is too far (${target.d} cells) — skipping attack`);
      }
      // End turn: visible button in the combat panel.
      const endBtn = page.locator('button[data-act="end-turn"]').first();
      const beforeEnd = (await readState(admin)).state;
      const oldIdx = beforeEnd.combat.turnIndex;
      await endBtn.scrollIntoViewIfNeeded().catch(() => {});
      await endBtn.click();
      const afterEnd = await poll(async () => (await readState(admin)).state, (s) => s.combat.turnIndex !== oldIdx && s.combat.order[s.combat.turnIndex] !== ownTok.id, { label: 'UI end-turn saved (turnIndex changed)', timeout: 10000 });
      const newCur = afterEnd.combat.tokens.find((t) => t.id === afterEnd.combat.order[afterEnd.combat.turnIndex]);
      assert(newCur, 'new current token exists');
      assertEqual(newCur.moveUsed, 0, 'next token moveUsed reset');
      assert(newCur.act && !newCur.act.a && !newCur.act.b && !newCur.act.r, 'next token actions reset');
      await sleep(400);
      await ctx.shot(page, 'combat-end-turn', { fullPage: true });
      console.log(`      moved c1 to (${cell.x},${cell.y}); attack=${attackDone}; turn k5 -> ${newCur.id} (${newCur.name}), round ${afterEnd.combat.round}`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-10',
    name: 'Мастер: ручной урон с защитами через UI — уязвимость огонь×2−flat, иммунитет яд=0, сопротивление некротика×½; HP токена↔листа',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'combat');
      await page.locator('#board').waitFor({ state: 'visible', timeout: 10000 });
      // Мастер по умолчанию видит бой глазами игрока; для управления включаем его редактор.
      await page.locator('[data-act="mf-combat-edit"]').click();
      await page.locator('[data-act="roll-init"]').waitFor({ state: 'visible', timeout: 8000 });
      await page.locator('#cb-panel').waitFor({ state: 'visible', timeout: 8000 });
      await sleep(500);

      // 1) k7 = Брат Освальд (c4): resist некротика, vulnerable огонь, flat 1. 20 fire → floor: 20*2-1 = 39.
      const before = (await readState(admin)).state;
      const k7 = before.combat.tokens.find((t) => t.id === 'k7');
      const c4 = charById(before, 'c4');
      assert(k7 && k7.ref === 'char:c4', 'k7 token is c4');
      assert((k7.defenses.vulnerable || []).includes('огонь') && Number(k7.defenses.flat) === 1, 'k7 defenses: vulnerable огонь, flat 1');
      // Master selects a battle token by clicking it on the board (data-act="tok" on .token → selectToken).
      await page.locator('#board .token[data-id="k7"]').click();
      await page.locator('#cb-hpval').waitFor({ state: 'visible', timeout: 8000 });
      assertIncludes(await page.locator('#cb-panel').innerText(), 'Брат Освальд', 'clicking board token k7 selects Брат Освальд in the panel');
      await page.locator('#cb-hpval').fill('20');
      await page.locator('#cb-dmgtype').selectOption('огонь');
      await page.locator('[data-act="hp-apply"][data-kind="dmg"]').click();
      const expect1 = Math.max(0, k7.hp - 39);
      await poll(async () => (await readState(admin)).state, (s) => s.combat.tokens.find((t) => t.id === 'k7').hp === expect1, { label: 'vulnerable fire damage 20 → 39 (hp -39)', timeout: 10000 });
      const after1 = (await readState(admin)).state;
      assertEqual(after1.combat.tokens.find((t) => t.id === 'k7').hp, expect1, `k7.hp after 20 fire with vulnerable ×2 − flat 1 (hp ${k7.hp} -> ${expect1})`);
      assertEqual(charById(after1, 'c4').hpCur, expect1, 'c4.hpCur synced with token HP after fire damage');
      await sleep(300);
      await ctx.shot(page, 'damage-vulnerable-fire', { fullPage: true });

      // 2) k2 = Страж Кургана: immune яд → 0 damage.
      const k2Before = after1.combat.tokens.find((t) => t.id === 'k2');
      await page.locator('#board .token[data-id="k2"]').click();
      await page.locator('#cb-hpval').waitFor({ state: 'visible', timeout: 8000 });
      assertIncludes(await page.locator('#cb-panel').innerText(), 'Страж Кургана', 'clicking board token k2 selects Страж Кургана in the panel');
      await page.locator('#cb-hpval').fill('20');
      await page.locator('#cb-dmgtype').selectOption('яд');
      await page.locator('[data-act="hp-apply"][data-kind="dmg"]').click();
      await sleep(1200);
      const after2 = (await readState(admin)).state;
      assertEqual(after2.combat.tokens.find((t) => t.id === 'k2').hp, k2Before.hp, `immune яд: k2.hp must stay ${k2Before.hp}, got ${after2.combat.tokens.find((t) => t.id === 'k2').hp}`);

      // 3) k2: resist некротика → 21 → floor(21/2) = 10.
      await page.locator('#cb-hpval').fill('21');
      await page.locator('#cb-dmgtype').selectOption('некротика');
      await page.locator('[data-act="hp-apply"][data-kind="dmg"]').click();
      const expect3 = k2Before.hp - 10;
      await poll(async () => (await readState(admin)).state, (s) => s.combat.tokens.find((t) => t.id === 'k2').hp === expect3, { label: 'resistant necrotic damage 21 → 10', timeout: 10000 });
      await sleep(300);
      await ctx.shot(page, 'damage-resistant-necrotic', { fullPage: true });
      console.log(`      fire 20 on k7 → ${expect1} hp (c4.hpCur ${c4.hpCur} -> ${charById(after1, 'c4').hpCur}); яд 20 on k2 → immune (${k2Before.hp}); некротика 21 → ${expect3} hp`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-11',
    name: 'Мастер: генерация НПС через UI (Бестиарий → «Сгенерировать НПС») — карточка появляется, БД, скрыта от игрока',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const before = snap.state.bestiary.length;
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'best');
      const cardsBefore = await page.locator('#screen .ccard').count();
      assertEqual(cardsBefore, before, 'bestiary cards count matches state');
      await page.locator('[data-act="gen-npc"][data-kind="npc"]').click();
      const afterState = await poll(async () => (await readState(admin)).state, (s) => s.bestiary.length === before + 1, { label: 'npc generated via UI saved in DB', timeout: 10000 });
      const npc = afterState.bestiary[afterState.bestiary.length - 1];
      assertEqual(npc.kind, 'НПС', 'generated NPC kind=НПС');
      await poll(async () => await page.locator('#screen .ccard').count(), (n) => n === before + 1, { label: 'new NPC card rendered', timeout: 8000 });
      const text = await screenText(page);
      assertIncludes(text, npc.name, 'new NPC name appears in bestiary UI');
      await ctx.shot(page, 'best-after-generate', { fullPage: true });
      // hidden from player
      const playerPage = await ctx.openPage('player');
      await loginDemo(playerPage, 'player');
      await waitForWorkspace(playerPage, { role: 'player' });
      await gotoSection(playerPage, 'player', 'party');
      const ptext = await pageText(playerPage);
      assertNotIncludes(ptext, npc.name, 'generated NPC must not be shown to player UI');
      const pState = (await readState(admin)).state; // sanity only
      console.log(`      generated via UI: ${npc.id} "${npc.name}" (${npc.type}, CR ${npc.cr}, hp ${npc.hpMax})`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
      assertClean(ctx, playerPage);
    },
  },
  {
    id: 'E2E-12',
    name: 'Мастер: повышение уровня c1 через UI («ЛВЛ АП») → level+1, HP/бонусы, сохраняется после reload',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const b1 = clone(charById(snap.state, 'c1'));
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'chars');
      await page.locator('[data-act="level-up"][data-id="c1"]').first().click();
      const after = await poll(async () => (await readState(admin)).state, (s) => charById(s, 'c1').level === b1.level + 1, { label: 'level-up via UI saved', timeout: 10000 });
      const a1 = charById(after, 'c1');
      assert(a1.hpMax > b1.hpMax, `hpMax grows: ${b1.hpMax} -> ${a1.hpMax}`);
      assert(a1.hpCur > b1.hpCur, `hpCur grows: ${b1.hpCur} -> ${a1.hpCur}`);
      assertEqual(a1.prof, 2 + Math.floor((a1.level - 1) / 4), 'prof matches new level');
      await page.waitForFunction((lvl) => new RegExp('(^|\\D)' + lvl + '(\\D|$)').test(document.getElementById('screen')?.innerText || ''), a1.level, { timeout: 6000 }).catch(() => {});
      await sleep(400);
      await ctx.shot(page, 'chars-after-levelup', { fullPage: true });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'chars');
      const text = await screenText(page);
      assert(new RegExp('(^|\\D)' + a1.level + '(\\D|$)').test(text), `UI after reload shows new level ${a1.level}`);
      console.log(`      c1 level ${b1.level} -> ${a1.level}, hp ${b1.hpCur}/${b1.hpMax} -> ${a1.hpCur}/${a1.hpMax}, prof ${b1.prof} -> ${a1.prof}`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-13',
    name: 'Мастер: «Следующий игровой день» и «Пересобрать ассортимент» через UI — gameDay/стоки/границы avail, БД',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const before = snap.state;
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'shop');
      await sleep(300);
      // Мастерская витрина по умолчанию — как у игрока; управление складом открывается кнопкой.
      await page.locator('[data-act="mf-shop-edit"]').click();
      await page.locator('[data-act="shop-next-day"]').waitFor({ state: 'visible', timeout: 8000 });
      await page.locator('[data-act="shop-next-day"]').click();
      const afterDay = await poll(async () => (await readState(admin)).state, (s) => s.gameDay === before.gameDay + 1, { label: 'next-day via UI saved', timeout: 10000 });
      for (const shop of afterDay.shops) for (const it of shop.items) assertEqual(it.avail, it.total, `next-day restores stock ${shop.id}/${it.id}`);
      await sleep(500);
      await waitForSaved(page);
      await ctx.shot(page, 'shop-after-next-day', { fullPage: true });
      // randomize
      const vBefore = (await readState(admin)).version;
      const pre = (await readState(admin)).state;
      await page.locator('[data-act="shop-randomize"]').click();
      const afterRnd = await poll(async () => ({ st: (await readState(admin)).state, v: (await readState(admin)).version }), (x) => x.v > vBefore, { label: 'randomize-shop via UI saved', timeout: 10000 });
      for (const shop of afterRnd.st.shops) {
        const bs = pre.shops.find((x) => x.id === shop.id);
        for (const it of shop.items || []) {
          const bi = bs.items.find((x) => x.id === it.id);
          assertEqual(it.total, bi.total, `randomize preserves total ${shop.id}/${it.id}`);
          assert(Number(it.avail) >= 0 && Number(it.avail) <= Number(it.total), `randomize avail ${shop.id}/${it.id} in 0..total, got ${it.avail}`);
        }
      }
      await sleep(500);
      await ctx.shot(page, 'shop-after-randomize', { fullPage: true });
      console.log(`      gameDay ${before.gameDay} -> ${afterDay.gameDay}; randomize version ${vBefore} -> ${afterRnd.v}; t1 avail: ${afterRnd.st.shops[0].items.map((i) => `${i.avail}/${i.total}`).join(', ')}`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-14',
    name: 'Мастер: сокровищница через UI — «Бросить пул» → результат, «Выдать герою» → монеты/инвентарь c1, БД',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const before = snap.state;
      const pool = (before.lootPools || []).find((p) => p.id === 'lp-chest-guardian') || before.lootPools?.[0];
      assert(pool, 'precondition: a loot pool exists');
      const b1 = clone(charById(before, 'c1'));
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'loot');
      await page.locator(`[data-act="loot-pool"][data-id="${pool.id}"]`).click();
      await sleep(300);
      await page.locator('[data-act="loot-roll"]').click();
      const rolled = await poll(async () => (await readState(admin)).state, (s) => s.loot?.last?.poolId === pool.id && Array.isArray(s.loot.last.results), { label: 'loot roll saved via UI', timeout: 10000 });
      assert(rolled.loot.last.results.length > 0, `loot roll results non-empty (got ${rolled.loot.last.results.length})`);
      const rolledText = await screenText(page);
      assert(/Результат|разыгран|выпало|Награда/i.test(rolledText), 'loot result block rendered after roll');
      await sleep(350);
      await ctx.shot(page, 'loot-rolled', { fullPage: true });
      const awardBtn = page.locator('[data-act="loot-award"]');
      await poll(async () => await awardBtn.isEnabled().catch(() => false), (v) => v === true, { label: 'loot award button enabled', timeout: 6000 });
      await awardBtn.click();
      const awarded = await poll(async () => (await readState(admin)).state, (s) => s.loot?.last?.awarded?.charId === 'c1', { label: 'loot award saved via UI', timeout: 10000 });
      const a1 = charById(awarded, 'c1');
      const hadCoins = (awarded.loot.last.totalCoins || {});
      const cBefore = clone(b1.coins);
      const expGp = (cBefore.gp || 0) + (hadCoins.gp || 0);
      const expSp = (cBefore.sp || 0) + (hadCoins.sp || 0);
      const expCp = (cBefore.cp || 0) + (hadCoins.cp || 0);
      assertEqual(a1.coins.gp, expGp, 'awarded gp added to c1');
      assertEqual(a1.coins.sp, expSp, 'awarded sp added to c1');
      assertEqual(a1.coins.cp, expCp, 'awarded cp added to c1');
      assert(a1.inventory.length > (b1.inventory || []).length, 'awarded items appended to c1 inventory');
      // c2 must not receive loot/coins. NOTE: a full-state save from the master UI normalizes unrelated PC
      // structure (att[] padding, combat.abilities self/res, hpBand) — compare the meaningful fields, not the whole object.
      const c2Before = charById(before, 'c2');
      const c2After = charById(awarded, 'c2');
      for (const k of ['coins', 'inventory', 'hpCur', 'hpMax', 'level', 'notes']) {
        assertDeepEqual(c2After[k], c2Before[k], `c2.${k} must not change from award to c1`);
      }
      await sleep(500);
      await ctx.shot(page, 'loot-awarded', { fullPage: true });
      console.log(`      pool "${pool.name}": results=${awarded.loot.last.results.map((r) => r.name).join(', ')}; awarded to c1: +${hadCoins.gp || 0}gp +${hadCoins.sp || 0}sp +${hadCoins.cp || 0}cp, inventory ${b1.inventory.length} -> ${a1.inventory.length}`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-15',
    name: 'Per-player reveal через UI: мастер открывает секрет s3 и фракцию f2 для c1 → P видит, T (torin) — нет',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const secret = 'Страница пишется сама';
      const factionName = 'Спираль под курганом';
      const masterPage = await ctx.openPage('master');
      await loginDemo(masterPage, 'master');
      await waitForWorkspace(masterPage, { role: 'master' });

      const playerPage = await ctx.openPage('player');
      await loginDemo(playerPage, 'player');
      await waitForWorkspace(playerPage, { role: 'player' });
      await gotoSection(playerPage, 'player', 'quests');
      assertNotIncludes(await screenText(playerPage), secret, 'before reveal P must not see hidden secret of s3');
      await gotoSection(playerPage, 'player', 'factions');
      assertNotIncludes(await screenText(playerPage), factionName, 'before reveal P must not see hidden faction f2');
      await ctx.shot(playerPage, 'reveal-before-p', { fullPage: true });

      // --- reveal secret of personal quest s3 (currently secretHidden=true) ---
      await gotoSection(masterPage, 'master', 'quests');
      await masterPage.locator('[data-act="mf-quest-edit-toggle"]').click();
      // Тонкая настройка видимости «скрывать заметки» доступна в расширенном редакторе квеста.
      await masterPage.locator('[data-act="mf-quests-legacy"]').click();
      await masterPage.locator('.q-item[data-id="s3"]').click();
      await sleep(350);
      const secretBox = masterPage.locator('[data-bind="quests.s3.secretHidden"]');
      await secretBox.waitFor({ state: 'visible', timeout: 8000 });
      assert(await secretBox.isChecked(), 'precondition: quests.s3.secretHidden is checked before reveal');
      await secretBox.uncheck();
      await sleep(300);
      await waitForSaved(masterPage);
      await poll(async () => (await readState(admin)).state, (s) => s.quests.find((q) => q.id === 's3').secretHidden === false, { label: 's3.secretHidden=false saved via UI' });

      // --- reveal faction f2 only to c1 via per-player chip ---
      await gotoSection(masterPage, 'master', 'factions');
      await masterPage.locator('[data-act="mf-factions-edit-toggle"]').click();
      await masterPage.locator('.fac-item[data-id="f2"]').click();
      await sleep(350);
      const visChip = masterPage.locator('[data-act="fac-vis-player"][data-fac="f2"][data-char="c1"]');
      await visChip.waitFor({ state: 'visible', timeout: 8000 });
      await visChip.click();
      await sleep(300);
      await waitForSaved(masterPage);
      await poll(async () => (await readState(admin)).state, (s) => (s.factions.find((f) => f.id === 'f2').visibleTo || []).includes('c1'), { label: 'f2.visibleTo includes c1 saved via UI' });
      await ctx.shot(masterPage, 'reveal-master-after', { fullPage: true });

      // --- P sees both after reload; T sees neither ---
      await playerPage.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(playerPage, { role: 'player' });
      await gotoSection(playerPage, 'player', 'quests');
      await sleep(350);
      const pQuests = await screenText(playerPage);
      assertIncludes(pQuests, secret, 'P sees revealed secret of s3 after master reveal');
      assertIncludes(pQuests, 'Запретная страница', 'P sees own quest s3');
      await gotoSection(playerPage, 'player', 'factions');
      await sleep(350);
      let pFac = await screenText(playerPage);
      assertIncludes(pFac, factionName, 'P sees faction f2 after per-player reveal');
      // open the revealed faction to inspect its visible members
      await playerPage.locator('.fac-item[data-id="f2"]').click();
      await sleep(350);
      pFac = await screenText(playerPage);
      assertIncludes(pFac, 'Культист', 'P sees open NPC b3 of revealed faction f2');
      assertNotIncludes(pFac, 'Страж Кургана', 'P must not see hidden member b1 of f2 (only c4)');
      await ctx.shot(playerPage, 'reveal-after-p', { fullPage: true });

      // torin (c2) — neither the personal secret of s3 nor f2
      const tPage = await ctx.openPage('torin');
      await loginForm(tPage, 'torin', 'player123', 'player');
      await waitForWorkspace(tPage, { role: 'player' });
      await gotoSection(tPage, 'player', 'quests');
      await sleep(350);
      const tQuests = await screenText(tPage);
      assertNotIncludes(tQuests, secret, 'T must NOT see revealed secret of s3 (personal to c1)');
      assertNotIncludes(tQuests, 'Запретная страница', 'T must not see quest s3');
      assertIncludes(tQuests, 'Долг кузнеца', 'T sees own personal quest s1');
      await gotoSection(tPage, 'player', 'factions');
      await sleep(350);
      assertNotIncludes(await screenText(tPage), factionName, 'T must NOT see f2 (visibleTo only c4 + c1)');
      await ctx.shot(tPage, 'reveal-after-t', { fullPage: true });

      await restore(ctx, admin, snap);
      // after restore: P must not see the secret/faction anymore
      await playerPage.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(playerPage, { role: 'player' });
      await gotoSection(playerPage, 'player', 'quests');
      assertNotIncludes(await screenText(playerPage), secret, 'after restore P no longer sees the secret');
      assertClean(ctx, masterPage);
      assertClean(ctx, playerPage);
      assertClean(ctx, tPage);
    },
  },
  {
    id: 'E2E-17',
    name: 'Игрок: отметка задания квеста s3 через UI → сохраняется в БД и после reload; остальные поля квеста не меняются',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const bq = clone(snap.state.quests.find((q) => q.id === 's3'));
      const taskId = (bq.tasks || []).find((t) => t.state === 'open')?.id;
      assert(taskId, 'precondition: s3 has an open task');
      const page = await ctx.openPage('player');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'quests');
      const toggle = page.locator(`[data-act="pq-task"][data-id="s3"][data-task="${taskId}"]`);
      await toggle.waitFor({ state: 'visible', timeout: 8000 });
      assertEqual(await toggle.getAttribute('aria-pressed'), 'false', 'task initially not done');
      await toggle.click();
      const after = await poll(async () => (await readState(admin)).state, (s) => {
        const q = s.quests.find((x) => x.id === 's3');
        return (q?.tasks || []).find((t) => t.id === taskId)?.state === 'done';
      }, { label: 'task marked done saved in DB', timeout: 10000 });
      const aq = after.quests.find((q) => q.id === 's3');
      for (const k of ['title', 'scope', 'kind', 'status', 'issued', 'secretHidden', 'secretDesc', 'publicDesc', 'reward', 'giver', 'country', 'city']) {
        assertDeepEqual(aq[k], bq[k], `s3.${k} must not change from task toggle`);
      }
      assertDeepEqual((aq.tasks || []).map((t) => t.id), (bq.tasks || []).map((t) => t.id), 'task ids/order unchanged');
      for (const t of aq.tasks || []) {
        if (t.id !== taskId) assertEqual(t.state, bq.tasks.find((x) => x.id === t.id).state, `other task ${t.id} state unchanged`);
      }
      await sleep(400);
      await ctx.shot(page, 'quest-task-marked', { fullPage: true });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'player' });
      await gotoSection(page, 'player', 'quests');
      const toggle2 = page.locator(`[data-act="pq-task"][data-id="s3"][data-task="${taskId}"]`);
      await toggle2.waitFor({ state: 'visible', timeout: 8000 });
      assertEqual(await toggle2.getAttribute('aria-pressed'), 'true', 'task stays marked after reload');
      // second click reverts to open (state round-trip)
      await toggle2.click();
      await poll(async () => (await readState(admin)).state, (s) => (s.quests.find((x) => x.id === 's3').tasks || []).find((t) => t.id === taskId)?.state === 'open', { label: 'second click reverts task to open', timeout: 10000 });
      console.log(`      s3.${taskId}: open -> done (persisted, reload) -> open`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
  {
    id: 'E2E-16',
    name: 'Мастер: «Бросить инициативу» через UI — инициатива пересчитана, order отсортирован, броски в diceLog',
    async fn(ctx) {
      const admin = (await demoClient('master')).client;
      const snap = await takeSnapshot(ctx, admin);
      const before = snap.state;
      const page = await ctx.openPage('master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await gotoSection(page, 'master', 'combat');
      await page.locator('#board').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('[data-act="mf-combat-edit"]').click();
      await page.locator('[data-act="roll-init"]').waitFor({ state: 'visible', timeout: 8000 });
      await sleep(400);
      const beforeRollIds = new Set((before.diceLog || []).map((e) => String(e.id)));
      await page.locator('[data-act="roll-init"]').click();
      const after = await poll(async () => (await readState(admin)).state, (s) => {
        const newInit = (s.diceLog || []).filter((e) => !beforeRollIds.has(String(e.id)) && e.kind === 'initiative');
        return newInit.length >= 1;
      }, { label: 'initiative rolls saved to diceLog', timeout: 12000 });
      // check at least 2 init rolls and that order is sorted desc by token init
      const newInit = (after.diceLog || []).filter((e) => !beforeRollIds.has(String(e.id)) && e.kind === 'initiative');
      const inits = after.combat.order.map((id) => after.combat.tokens.find((t) => t.id === id)?.init ?? -999);
      for (let i = 1; i < inits.length; i++) assert(inits[i - 1] >= inits[i], `combat.order must be sorted by init desc, got [${inits.join(', ')}]`);
      assert(newInit.length >= 2, `expected initiative rolls for participants, got ${newInit.length}: ${newInit.map((e) => e.label).join(', ')}`);
      assert(after.combat.tokens.every((t) => Number.isFinite(Number(t.init))), 'all tokens have numeric init');
      await sleep(500);
      await ctx.shot(page, 'combat-initiative', { fullPage: true });
      console.log(`      initiative rolls: ${newInit.map((e) => `${e.label}=${e.total}`).join('; ')}; order init: [${inits.join(', ')}]`);
      await restore(ctx, admin, snap);
      assertClean(ctx, page);
    },
  },
];

function itemByIdSafe(state, shopId, itemId) {
  const shop = (state.shops || []).find((s) => s.id === shopId);
  return (shop?.items || []).find((i) => i.id === itemId);
}

// Для точечной отладки: QA_E2E_ONLY=E2E-15 или список через запятую.
const only = (process.env.QA_E2E_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const selectedChecks = only.length ? checks.filter((c) => only.includes(c.id)) : checks;
if (only.length && !selectedChecks.length) throw new Error(`QA_E2E_ONLY=${only.join(',')}: нет таких проверок`);
if (only.length) console.log(`QA_E2E_ONLY: запускаю ${selectedChecks.map((c) => c.id).join(', ')}`);

const report = await runChecks({
  title: 'DndServerApp — E2E UI (мастер и игрок, функции, сохранение в БД)',
  name: 'e2e',
  checks: selectedChecks,
  baseUrl: BASE_URL,
});

export default report;
