// Semantic UI helpers for the unified DndServerApp (auth-lobby.js + app.js + features-*.js).
// Selectors are based on stable data-attributes / roles / visible Russian labels, not on brittle CSS paths.
import { assert } from './harness.mjs';

export const ENTRY_ROOT = '#entry-root';
export const NAV_BUTTONS = '#nav [data-screen]';
export const SAVE_HINT = '#saveHint';

export function isEntryOpen(page) {
  return page.evaluate(() => {
    const root = document.getElementById('entry-root');
    if (!root) return true; // no entry layer → assume auth screen is still booting
    return document.body.classList.contains('entry-open') || !root.hidden;
  });
}

export async function waitForLoginScreen(page, { timeout = 25000 } = {}) {
  await page.waitForFunction(
    () => {
      const root = document.getElementById('entry-root');
      if (!root || root.hidden || !document.body.classList.contains('entry-open')) return false;
      return !!root.querySelector('[data-eact="demo"], form[data-eform="login"], .site-lobby, .lobby-room');
    },
    null,
    { timeout },
  );
}

export async function entryVisibleText(page) {
  return page.locator(ENTRY_ROOT).innerText().catch(() => '');
}

export async function sessionInfo(page) {
  return page.evaluate(() => {
    try {
      const s = window.DndAPI && window.DndAPI.session ? window.DndAPI.session() : null;
      return s ? { role: s.role, roomId: s.roomId, characterId: s.characterId, userId: s.userId } : null;
    } catch {
      return null;
    }
  });
}

export async function waitForWorkspace(page, { role, timeout = 30000 } = {}) {
  await page.waitForFunction(
    (expectedRole) => {
      if (document.body.classList.contains('entry-open')) return false;
      const root = document.getElementById('entry-root');
      if (root && !root.hidden) return false;
      const buttons = document.querySelectorAll('#nav [data-act="nav"], #nav [data-act="pnav"]');
      if (buttons.length === 0) return false;
      const screen = document.getElementById('screen');
      if (!screen || !screen.innerText.trim()) return false;
      const s = window.DndAPI && window.DndAPI.session ? window.DndAPI.session() : null;
      if (expectedRole) {
        if (!s || s.role !== expectedRole) return false;
      }
      return true;
    },
    role || null,
    { timeout },
  );
}

export async function waitForLobby(page, { timeout = 20000 } = {}) {
  await page.waitForFunction(
    () => {
      const root = document.getElementById('entry-root');
      return !!root && !root.hidden && document.body.classList.contains('entry-open') && !!root.querySelector('.site-lobby, .lobby-room, .lobby-empty, .sr-empty');
    },
    null,
    { timeout },
  );
}

// ---- Authentication ---------------------------------------------------------

export async function loginDemo(page, role) {
  assert(role === 'master' || role === 'player', `loginDemo: bad role ${role}`);
  await waitForLoginScreen(page);
  const button = page.locator(`#entry-root [data-eact="demo"][data-role="${role}"]`);
  await button.waitFor({ state: 'visible', timeout: 15000 });
  const label = (await button.innerText()).replace(/\s+/g, ' ').trim();
  await button.click();
  // Новый поток: вход → зал комнат → выбор комнаты → выбор роли (и героя для игрока).
  // Возможно и сразу рабочее пространство (если сессия уже была) — поддерживаем оба варианта.
  await page.waitForFunction(
    (expectedRole) => {
      const root = document.getElementById('entry-root');
      const entryOpen = !!root && !root.hidden && document.body.classList.contains('entry-open');
      if (entryOpen) {
        if (root.querySelector('[data-eact="demo"], form[data-eform="login"]')) return false;
        return !!root.querySelector('.site-lobby, .sr-card, .lobby-room, .lobby-empty, .sr-empty');
      }
      const buttons = document.querySelectorAll('#nav [data-act="nav"], #nav [data-act="pnav"]');
      const screen = document.getElementById('screen');
      const s = window.DndAPI && window.DndAPI.session ? window.DndAPI.session() : null;
      return buttons.length > 0 && !!screen && !!screen.innerText.trim() && !!s && s.role === expectedRole;
    },
    role,
    { timeout: 35000 },
  );
  const inLobby = await page.evaluate(() => {
    const root = document.getElementById('entry-root');
    return !!root && !root.hidden && !!root.querySelector('.site-lobby, .sr-card');
  });
  if (inLobby) {
    await enterDefaultRoom(page, role);
  } else {
    await waitForWorkspace(page, { role, timeout: 35000 });
  }
  return label;
}

export async function fillLoginForm(page, username, password) {
  await waitForLoginScreen(page);
  const loginTab = page.locator('#entry-root [data-eact="tab"][data-tab="login"]');
  if (await loginTab.count()) {
    await loginTab.first().click();
  }
  const form = page.locator('#entry-root form[data-eform="login"]');
  await form.waitFor({ state: 'visible', timeout: 10000 });
  await form.locator('input[name="username"]').fill(username);
  await form.locator('input[name="password"]').fill(password);
  await form.locator('button[type="submit"]').click();
}

export async function loginForm(page, username, password, expectedRole) {
  await fillLoginForm(page, username, password);
  // login goes to the lobby (afterAuth autoEnter=false); enter the default room from there.
  await page.waitForFunction(
    () => {
      const root = document.getElementById('entry-root');
      if (!root || root.hidden) return false;
      // Лобби появляется после ответа login. Форму логина и скрытые .entry-error
      // нельзя считать признаком завершения входа: иначе помощник кликнет
      // первую комнату из списка (чужой QA-зал), пока лобби ещё не отрисовано.
      const lobby = root.querySelector('.sr-enter[data-eact="enter"], .lobby-room [data-eact="enter"]');
      if (lobby) return true;
      return [...root.querySelectorAll('.entry-error')].some((e) => e.offsetParent !== null && e.innerText.trim().length > 0);
    },
    null,
    { timeout: 20000 },
  );
  const err = page.locator('#entry-root .entry-error');
  if ((await err.count()) && (await err.first().isVisible())) {
    throw new Error(`login form error: ${(await err.first().innerText()).trim()}`);
  }
  await enterDefaultRoom(page, expectedRole);
}

export async function enterDefaultRoom(page, expectedRole) {
  // Новый зал комнат: .sr-card/.sr-enter; старые .lobby-room оставлены для совместимости.
  // Сначала дожидаемся именно зала комнат, и только потом выбираем демо-комнату.
  // Иначе fallback на первую попавшуюся комнату может выбрать чужой QA-зал.
  await page.locator('#entry-root [data-eact="enter"]').first().waitFor({ state: 'visible', timeout: 15000 });
  let enter = page.locator('#entry-root [data-eact="enter"][data-room="demo-campaign"]');
  if (!(await enter.count())) {
    enter = page.locator('#entry-root [data-eact="enter"], #entry-root .lobby-room [data-eact="enter"]');
  }
  await enter.first().waitFor({ state: 'visible', timeout: 15000 });
  await enter.first().click();
  // После клика открывается выбор роли: «Мастер» / «Игрок». У игрока затем — выбор героя.
  const roleBtn = page.locator(`#modal-root .role-pick[data-rolepick="${expectedRole}"]:visible`).first();
  await roleBtn.waitFor({ state: 'visible', timeout: 15000 });
  await roleBtn.click();
  if (expectedRole === 'master') {
    await waitForWorkspace(page, { role: 'master', timeout: 25000 });
    return;
  }
  // Игрок: модалка «Кто ваш герой?» (существующие герои + «Создать нового героя»)
  // либо сразу рабочее пространство, если сервер выбрал героя автоматически.
  const hero = page.locator('#modal-root .hero-pick[data-rolepick="player"][data-hero]:visible').first();
  try {
    await hero.waitFor({ state: 'visible', timeout: 8000 });
  } catch {
    await waitForWorkspace(page, { role: 'player', timeout: 25000 });
    return;
  }
  await hero.click();
  await waitForWorkspace(page, { role: 'player', timeout: 25000 });
}

export async function expectLoginError(page, { timeout = 10000 } = {}) {
  await page.waitForFunction(
    () => {
      const t = document.getElementById('toast');
      if (t && t.classList.contains('show') && t.innerText.trim()) return true;
      const e = document.querySelector('#entry-root .entry-error');
      return !!(e && e.offsetParent !== null && e.innerText.trim());
    },
    null,
    { timeout },
  );
  return page.evaluate(() => {
    const t = document.getElementById('toast');
    if (t && t.classList.contains('show') && t.innerText.trim()) return t.innerText.trim();
    const e = document.querySelector('#entry-root .entry-error');
    return e ? e.innerText.trim() : '';
  });
}

export async function logout(page) {
  const button = page.locator('#sessBtns [data-act="session-exit"]');
  await button.waitFor({ state: 'visible', timeout: 10000 });
  await button.click();
  await waitForLoginScreen(page);
}

// ---- Navigation -------------------------------------------------------------

export async function navItems(page) {
  return page.$$eval(NAV_BUTTONS, (els) =>
    els.map((el) => ({
      screen: el.dataset.screen,
      act: el.dataset.act,
      text: el.innerText.replace(/\s+/g, ' ').trim(),
      active: el.classList.contains('on'),
    })),
  );
}

export async function activeScreen(page) {
  return page.evaluate(() => {
    const el = document.querySelector('#nav [data-screen].on');
    return el ? el.dataset.screen : null;
  });
}

export async function gotoSection(page, role, screen, { timeout = 15000 } = {}) {
  const act = role === 'player' ? 'pnav' : 'nav';
  let button = page.locator(`#nav [data-act="${act}"][data-screen="${screen}"]`);
  if (!(await button.count())) {
    // Tolerate features modules adding screens under either act/data attribute.
    button = page.locator(`#nav [data-screen="${screen}"]`);
  }
  if (!(await button.count())) {
    const items = await navItems(page);
    throw new Error(`no nav button for screen "${screen}" (role ${role}); available: ${items.map((i) => `${i.screen}=${i.text}`).join(', ')}`);
  }
  await button.first().click();
  await page.waitForFunction(
    (id) => {
      const el = document.querySelector(`#nav [data-screen="${id}"]`);
      if (!el || !el.classList.contains('on')) return false;
      const s = document.getElementById('screen');
      return !!s && s.innerText.trim().length > 0;
    },
    screen,
    { timeout },
  );
  await page.waitForTimeout(250);
}

export async function waitForSaved(page, { timeout = 20000 } = {}) {
  await page.waitForFunction(
    () => {
      const hint = document.getElementById('saveHint');
      return !!hint && /Сохранено|Синхронизировано|Подключено/.test(hint.innerText || '');
    },
    null,
    { timeout },
  );
  await page.waitForTimeout(200);
}

export async function waitForToast(page, { timeout = 10000 } = {}) {
  const toast = page.locator('#toast');
  await page.waitForFunction(
    () => {
      const t = document.getElementById('toast');
      return !!t && t.classList.contains('show') && t.innerText.trim().length > 0;
    },
    null,
    { timeout },
  ).catch(() => {});
  return (await toast.innerText().catch(() => '')).trim();
}

export async function pageText(page) {
  return page.evaluate(() => document.body.innerText || '');
}

export async function screenText(page) {
  return page.locator('#screen').innerText().catch(() => '');
}

export async function visibleButtons(page) {
  return page.$$eval('button', (els) =>
    els
      .filter((el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length))
      .map((el) => ({ text: el.innerText.replace(/\s+/g, ' ').trim().slice(0, 90), act: el.dataset.act || '', eact: el.dataset.eact || '' }))
      .filter((b) => b.text),
  );
}

// Click a visible button whose text matches one of the given literals/regexps.
export async function clickButton(page, matcher, { within = 'body', timeout = 10000 } = {}) {
  const scope = page.locator(within);
  const buttons = scope.locator('button, [role="button"], a');
  const count = await buttons.count();
  const matched = [];
  for (let i = 0; i < count; i++) {
    const b = buttons.nth(i);
    if (!(await b.isVisible().catch(() => false))) continue;
    const text = ((await b.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
    const ok = typeof matcher === 'string' ? text.includes(matcher) : matcher.test(text);
    if (ok) matched.push(b);
  }
  if (!matched.length) {
    const all = await visibleButtons(page);
    throw new Error(`button matching ${matcher} not found. Visible buttons: ${all.map((b) => `"${b.text}"`).join(', ').slice(0, 1200)}`);
  }
  await matched[0].click({ timeout });
  await page.waitForTimeout(300);
  return matched.length;
}

// Take a full-page screenshot with a semantic name (delegates to ctx.shot if passed).
export async function shot(ctx, page, label) {
  return ctx.shot(page, label, { fullPage: true });
}

// Collect console/page errors as strings from CheckContext diagnostics for a given page.
export function pageErrors(ctx, page) {
  return ctx.diagOf(page).errors();
}

const BENIGN_URL_RE = /favicon\.ico|fonts\.(googleapis|gstatic)\.com/i;

// Errors that should fail a UI check: real console.error, uncaught page errors,
// failed app requests and unexpected 4xx/5xx responses. Fonts/favicon are ignored.
export function problems(ctx, page) {
  const d = ctx.diagOf(page);
  const consoleErrors = d.consoleErrors.filter((e) => !BENIGN_URL_RE.test(`${e.text} ${e.url}`));
  const pageErrors = d.pageErrors;
  const failedRequests = d.failedRequests.filter((r) => !BENIGN_URL_RE.test(r.url));
  const badResponses = d.badResponses.filter((r) => !BENIGN_URL_RE.test(r.url));
  return { consoleErrors, pageErrors, failedRequests, badResponses };
}

export function assertClean(ctx, page, { allowConsole = [], allowBad = [] } = {}) {
  const p = problems(ctx, page);
  const allowC = (text) => allowConsole.some((re) => (re instanceof RegExp ? re.test(text) : text.includes(re)));
  const allowB = (url, status) => allowBad.some((re) => (re instanceof RegExp ? re.test(`${status} ${url}`) : `${status} ${url}`.includes(re)));
  const c = p.consoleErrors.filter((e) => !allowC(e.text));
  const b = p.badResponses.filter((r) => !allowB(r.url, r.status));
  const f = p.failedRequests;
  const parts = [];
  for (const e of c) parts.push(`console.error: ${e.text}`);
  for (const e of p.pageErrors) parts.push(`pageerror: ${e.message}`);
  for (const r of f) parts.push(`request failed: ${r.method} ${r.url} (${r.failure})`);
  for (const r of b) parts.push(`HTTP ${r.status}: ${r.url}`);
  if (parts.length) {
    throw new Error(`UI diagnostics are not clean:\n  - ${parts.join('\n  - ')}`);
  }
}
