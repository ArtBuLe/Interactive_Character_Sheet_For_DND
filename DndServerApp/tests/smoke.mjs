// Smoke-прогон DndServerApp: готовность :5080, /api/health, главная страница,
// демо-вход мастером/игроком, вход через форму, reload, ролевая навигация, консоль, скриншоты.
// Запуск: npm run test:smoke  (или node smoke.mjs)
import {
  BASE_URL,
  assert,
  assertIncludes,
  assertNotIncludes,
  assertEqual,
  runChecks,
  waitForServer,
} from './lib/harness.mjs';
import { ApiClient } from './lib/api.mjs';
import {
  activeScreen,
  assertClean,
  enterDefaultRoom,
  expectLoginError,
  fillLoginForm,
  loginDemo,
  loginForm,
  logout,
  navItems,
  pageText,
  sessionInfo,
  waitForLoginScreen,
  waitForWorkspace,
} from './lib/ui.mjs';

const MASTER_ONLY = ['best', 'events', 'void', 'chars', 'loot'];
const PLAYER_FORBIDDEN = ['best', 'events', 'void', 'chars', 'loot', 'rooms'];

async function meOf(page) {
  return page.evaluate(async () => {
    const res = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
    return { status: res.status, data: await res.json().catch(() => null) };
  });
}

const checks = [
  {
    id: 'SMOKE-01',
    name: 'GET /api/health — 200, ok:true, now/rooms/db',
    async fn() {
      const api = new ApiClient();
      const r = await api.health();
      assertEqual(r.status, 200, 'health status');
      assert(r.data && typeof r.data === 'object', 'health returns JSON object', r.text?.slice(0, 300));
      assertEqual(r.data.ok, true, 'health.ok');
      assert('now' in r.data, 'health.now present', r.data);
      assert('rooms' in r.data, 'health.rooms present', r.data);
      assert('db' in r.data, 'health.db present', r.data);
    },
  },
  {
    id: 'SMOKE-02',
    name: 'Главная страница: экран входа (демо-кнопки + форма), без ошибок',
    async fn(ctx) {
      const page = await ctx.openPage('home');
      await waitForLoginScreen(page);
      const title = await page.title();
      assert(/dungeon master|d&d/i.test(title), `title should identify the app, got "${title}"`);
      const entry = page.locator('#entry-root');
      const text = await entry.innerText();
      assertIncludes(text, 'Вход', 'login screen heading');
      assertIncludes(text, 'Мастер', 'demo master option');
      assertIncludes(text, 'Игрок', 'demo player option');
      assert((await page.locator('#entry-root [data-eact="demo"][data-role="master"]').count()) === 1, 'demo master button exists');
      assert((await page.locator('#entry-root [data-eact="demo"][data-role="player"]').count()) === 1, 'demo player button exists');
      const form = page.locator('#entry-root form[data-eform="login"]');
      assert((await form.count()) === 1, 'login form exists');
      assert((await form.locator('input[name="username"]').count()) === 1, 'username input exists');
      assert((await form.locator('input[name="password"]').count()) === 1, 'password input exists');
      assert((await form.locator('button[type="submit"]').count()) === 1, 'login submit exists');
      await ctx.shot(page, 'home-login', { fullPage: true });
      assertClean(ctx, page);
    },
  },
  {
    id: 'SMOKE-03',
    name: 'Демо-вход мастером: оболочка мастера, сессия master, навигация',
    async fn(ctx) {
      const page = await ctx.openPage('demo-master');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      const info = await sessionInfo(page);
      assert(info && info.role === 'master', `session.role should be master, got ${JSON.stringify(info)}`);
      assertEqual(info.roomId, 'demo-campaign', 'master session roomId');
      const me = await meOf(page);
      assertEqual(me.status, 200, 'GET /api/auth/me status');
      assertEqual(me.data?.authenticated, true, 'me.authenticated');
      assertEqual(me.data?.session?.role, 'master', 'me.session.role');
      assertEqual(me.data?.user?.username, 'master', 'me.user.username');
      const nav = await navItems(page);
      const ids = nav.map((n) => n.screen);
      for (const s of ['chars', 'best', 'events', 'quests', 'factions', 'void', 'shop', 'combat']) {
        assert(ids.includes(s), `master nav should include "${s}", got [${ids.join(', ')}]`);
      }
      assert(!ids.includes('sheet'), `master must not see player-only "sheet", got [${ids.join(', ')}]`);
      assert(ids.includes(await activeScreen(page)), 'an active master nav item exists');
      const screenText = await page.locator('#screen').innerText();
      assert(screenText.trim().length > 20, 'master workspace screen is rendered (not empty)');
      console.log(`      master nav: ${nav.map((n) => `${n.screen}(${n.text})`).join(', ')}`);
      await ctx.shot(page, 'master-demo', { fullPage: true });
      assertClean(ctx, page);
    },
  },
  {
    id: 'SMOKE-04',
    name: 'Мастер: reload сохраняет сессию и рабочее пространство',
    async fn(ctx) {
      const page = await ctx.openPage('master-reload');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'master', timeout: 30000 });
      const info = await sessionInfo(page);
      assert(info && info.role === 'master', `after reload session.role=master, got ${JSON.stringify(info)}`);
      const me = await meOf(page);
      assertEqual(me.data?.authenticated, true, 'after reload me.authenticated');
      const nav = await navItems(page);
      assert(nav.length >= 8, `master nav still rendered after reload (got ${nav.length} items)`);
      await ctx.shot(page, 'master-reload', { fullPage: true });
      assertClean(ctx, page);
    },
  },
  {
    id: 'SMOKE-05',
    name: 'Демо-вход игроком: оболочка игрока, сессия player/c1, нет мастер-разделов',
    async fn(ctx) {
      const page = await ctx.openPage('demo-player');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      const info = await sessionInfo(page);
      assert(info && info.role === 'player', `session.role should be player, got ${JSON.stringify(info)}`);
      assertEqual(info.characterId, 'c1', 'player session characterId');
      assertEqual(info.roomId, 'demo-campaign', 'player session roomId');
      const me = await meOf(page);
      assertEqual(me.data?.authenticated, true, 'me.authenticated');
      assertEqual(me.data?.session?.role, 'player', 'me.session.role');
      const nav = await navItems(page);
      const ids = nav.map((n) => n.screen);
      for (const s of ['sheet', 'quests', 'factions', 'shop', 'combat']) {
        assert(ids.includes(s), `player nav should include "${s}", got [${ids.join(', ')}]`);
      }
      for (const s of PLAYER_FORBIDDEN) {
        assert(!ids.includes(s), `player nav must not include master-only/forbidden "${s}", got [${ids.join(', ')}]`);
      }
      assert(nav.every((n) => n.act === 'pnav'), `player nav items should all be pnav, got ${nav.map((n) => n.act).join(',')}`);
      const text = await page.locator('#screen').innerText();
      assert(text.trim().length > 20, 'player workspace screen is rendered (not empty)');
      const body = await pageText(page);
      assertNotIncludes(body, 'События', 'player page must not show master "События" nav');
      assertNotIncludes(body, 'Бестиарий', 'player page must not show master "Бестиарий" nav');
      console.log(`      player nav: ${nav.map((n) => `${n.screen}(${n.text})`).join(', ')}`);
      await ctx.shot(page, 'player-demo', { fullPage: true });
      assertClean(ctx, page);
    },
  },
  {
    id: 'SMOKE-06',
    name: 'Игрок: reload сохраняет сессию и рабочее пространство',
    async fn(ctx) {
      const page = await ctx.openPage('player-reload');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkspace(page, { role: 'player', timeout: 30000 });
      const info = await sessionInfo(page);
      assert(info && info.role === 'player', `after reload session.role=player, got ${JSON.stringify(info)}`);
      assertEqual(info.characterId, 'c1', 'after reload characterId');
      const me = await meOf(page);
      assertEqual(me.data?.authenticated, true, 'after reload me.authenticated');
      await ctx.shot(page, 'player-reload', { fullPage: true });
      assertClean(ctx, page);
    },
  },
  {
    id: 'SMOKE-07',
    name: 'Вход через форму мастером (master/master123) → лобби → комната',
    async fn(ctx) {
      const page = await ctx.openPage('form-master');
      await loginForm(page, 'master', 'master123', 'master');
      await waitForWorkspace(page, { role: 'master' });
      const info = await sessionInfo(page);
      assert(info && info.role === 'master', `form login master role, got ${JSON.stringify(info)}`);
      const me = await meOf(page);
      assertEqual(me.data?.user?.username, 'master', 'me.user.username');
      const nav = await navItems(page);
      assert(nav.length >= 8, `master nav after form login (got ${nav.length})`);
      await ctx.shot(page, 'form-master', { fullPage: true });
      assertClean(ctx, page);
    },
  },
  {
    id: 'SMOKE-08',
    name: 'Вход через форму игроком (player/player123) → лобби → комната',
    async fn(ctx) {
      const page = await ctx.openPage('form-player');
      await loginForm(page, 'player', 'player123', 'player');
      await waitForWorkspace(page, { role: 'player' });
      const info = await sessionInfo(page);
      assert(info && info.role === 'player', `form login player role, got ${JSON.stringify(info)}`);
      assertEqual(info.characterId, 'c1', 'form login player characterId');
      const me = await meOf(page);
      assertEqual(me.data?.user?.username, 'player', 'me.user.username');
      await ctx.shot(page, 'form-player', { fullPage: true });
      assertClean(ctx, page);
    },
  },
  {
    id: 'SMOKE-09',
    name: 'Неверный пароль: понятная ошибка, сессия не создаётся',
    async fn(ctx) {
      const page = await ctx.openPage('wrong-password');
      await waitForLoginScreen(page);
      await fillLoginForm(page, 'master', 'definitely-wrong-password');
      const message = await expectLoginError(page);
      assert(message.length > 3, `visible error message expected, got "${message}"`);
      console.log(`      error message: ${message.replace(/\s+/g, ' ').slice(0, 160)}`);
      await page.waitForTimeout(400);
      assert(await page.evaluate(() => document.body.classList.contains('entry-open')), 'entry screen stays open after failed login');
      const me = await meOf(page);
      assert(me.data?.authenticated !== true, `failed login must not create a session, got ${JSON.stringify(me.data)}`);
      await ctx.shot(page, 'wrong-password', { fullPage: true });
      // 401 from /api/auth/login is expected here; the browser may also log it as a console error.
      assertClean(ctx, page, {
        allowConsole: [/401/i, /Failed to load resource/i],
        allowBad: [/\/api\/auth\/login/],
      });
    },
  },
  {
    id: 'SMOKE-10',
    name: 'Выход и смена роли: мастер → выход → игрок; оболочка переключается',
    async fn(ctx) {
      const page = await ctx.openPage('role-switch');
      await loginDemo(page, 'master');
      await waitForWorkspace(page, { role: 'master' });
      const masterNav = (await navItems(page)).map((n) => n.screen);
      assert(masterNav.includes('best'), 'master nav before logout');
      await logout(page);
      await waitForLoginScreen(page);
      const meAfterLogout = await meOf(page);
      assert(meAfterLogout.data?.authenticated !== true, 'after logout me.authenticated should be false');
      await loginDemo(page, 'player');
      await waitForWorkspace(page, { role: 'player' });
      const playerNav = (await navItems(page)).map((n) => n.screen);
      assert(playerNav.includes('sheet'), `player nav after switch, got [${playerNav.join(', ')}]`);
      for (const s of PLAYER_FORBIDDEN) {
        assert(!playerNav.includes(s), `player nav after switch must not include "${s}"`);
      }
      const info = await sessionInfo(page);
      assert(info && info.role === 'player' && info.characterId === 'c1', `session after role switch: ${JSON.stringify(info)}`);
      await ctx.shot(page, 'role-switch-player', { fullPage: true });
      assertClean(ctx, page);
    },
  },
];

const report = await runChecks({
  title: 'DndServerApp — smoke (готовность, вход, роли, консоль)',
  name: 'smoke',
  checks,
  baseUrl: BASE_URL,
});

export default report;
