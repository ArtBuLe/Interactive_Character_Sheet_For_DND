// API-проверки DndServerApp по docs/API_CONTRACT.md:
// права/запреты игрока, санитизация и per-player видимость, лавка, броски,
// бой (урон/защиты), пустота, changelog, уровни, NPC, события, restock/randomize.
//
// Все мутирующие проверки работают на демо-комнате demo-campaign и оборачиваются
// в snapshot/restore (мастер читает state до, после — возвращает снимок).
// Запуск: npm run test:api  (или node api.mjs)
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
import { ApiClient, demoClient, loginClient } from './lib/api.mjs';

const ROOM = 'demo-campaign';
const clone = (v) => JSON.parse(JSON.stringify(v));
const nowTag = () => Date.now().toString(36);

// ---------------------------------------------------------------------------
// Domain helpers
// ---------------------------------------------------------------------------
const coppers = (c) => {
  const k = c?.coins || {};
  return (k.cp || 0) + (k.sp || 0) * 10 + (k.gp || 0) * 100 + (k.ep || 0) * 50 + (k.pp || 0) * 1000;
};
const charById = (state, id) => (state.chars || []).find((c) => c.id === id);
const bestById = (state, id) => (state.bestiary || []).find((b) => b.id === id);
const questById = (state, id) => (state.quests || []).find((q) => q.id === id);
const shopById = (state, id) => (state.shops || []).find((s) => s.id === id);
const itemById = (shop, id) => (shop?.items || []).find((i) => i.id === id);
const wallet = (state, cid) => coppers(charById(state, cid));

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

// Pick the cheapest affordable item in stock for a PC (price is in gold pieces, cost in copper).
function pickAffordable(state, cid, qty = 1) {
  const w = wallet(state, cid);
  let best = null;
  for (const shop of state.shops || []) {
    for (const item of shop.items || []) {
      const priceCp = Math.round(Number(item.price) * 100);
      if (priceCp <= 0) continue;
      if (Number(item.avail) < qty) continue;
      const cost = priceCp * qty;
      if (cost > w) continue;
      if (!best || cost < best.cost) best = { shop, item, priceCp, cost, qty };
    }
  }
  return best;
}

// Pick any in-stock item more expensive than the PC's whole wallet.
function pickTooExpensive(state, cid) {
  const w = wallet(state, cid);
  let best = null;
  for (const shop of state.shops || []) {
    for (const item of shop.items || []) {
      const priceCp = Math.round(Number(item.price) * 100);
      if (priceCp <= w || Number(item.avail) < 1) continue;
      if (!best || priceCp < best.priceCp) best = { shop, item, priceCp, cost: priceCp, qty: 1 };
    }
  }
  return best;
}

// roll shape: { id, formula, total, modifier, dice[], terms[], text, kind, label, actorName, at, manual? }
const rollTotal = (data) => data?.roll?.total ?? data?.total;

function assert4xx(r, what) {
  assert(
    r.status >= 400 && r.status < 500,
    `${what}: expected 4xx, got HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`,
  );
}

function assertNo5xx(r, what) {
  assert(r.status < 500, `${what}: unexpected HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
}

// ---------------------------------------------------------------------------
// Clients / state snapshot
// ---------------------------------------------------------------------------
async function playerClient(username) {
  if (username === 'player') return demoClient('player');
  const c = new ApiClient();
  const lr = await c.login(username, 'player123');
  if (!lr.ok) throw new Error(`login ${username} failed: HTTP ${lr.status} ${lr.text?.slice(0, 200)}`);
  const er = await c.post(`/api/rooms/${ROOM}/enter`, {});
  if (!er.ok) throw new Error(`enter ${username} failed: HTTP ${er.status} ${er.text?.slice(0, 200)}`);
  const me = await c.me();
  return { client: c, token: c.token, user: me.data?.user || lr.data?.user, session: me.data?.session || er.data?.session };
}

async function readState(client, roomId = ROOM) {
  const r = await client.getState(roomId);
  if (r.status !== 200) throw new Error(`GET state (${roomId}) failed: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
  assert(r.data && r.data.state && typeof r.data.state === 'object', 'GET state returns {state}', r.text?.slice(0, 200));
  return { state: r.data.state, version: r.data.version, data: r.data };
}

async function withSnapshot(m, fn) {
  const snap = await readState(m.client);
  try {
    return await fn(snap);
  } finally {
    try {
      const cur = await m.client.getState(ROOM);
      const ver = cur.data?.version ?? snap.version;
      const res = await m.client.putState(ROOM, snap.state, ver);
      if (!res.ok) console.warn(`[restore] master PUT failed: HTTP ${res.status} ${String(res.text || '').slice(0, 200)}`);
    } catch (e) {
      console.warn(`[restore] failed: ${e.message}`);
    }
  }
}

async function masterPut(m, snapshot, mutate, versionOverride) {
  const next = clone(snapshot.state);
  const info = mutate(next) || {};
  const cur = await m.client.getState(ROOM);
  const version = versionOverride ?? cur.data?.version ?? snapshot.version;
  const r = await m.client.putState(ROOM, next, version);
  return { r, next, info, version };
}

// PUT state by an arbitrary client (player/master), using the current version seen by that client.
async function putAs(client, state, mutate) {
  const next = clone(state);
  const info = mutate(next) || {};
  const cur = await readState(client);
  const r = await client.putState(ROOM, next, cur.version);
  return { r, next, info, version: cur.version };
}

// ---------------------------------------------------------------------------
// Checks: AUTH
// ---------------------------------------------------------------------------
const authChecks = [
  {
    id: 'AUTH-01',
    name: 'Демо-вход мастером: token, user, session, HttpOnly cookie, /me',
    async fn() {
      const c = new ApiClient();
      const r = await c.demo('master');
      assertEqual(r.status, 200, 'POST /api/auth/demo master status');
      assertEqual(r.data?.ok, true, 'demo.ok');
      assert(typeof r.data?.token === 'string' && r.data.token.length >= 8, 'demo returns token');
      assertEqual(r.data?.user?.username, 'master', 'demo user.username');
      assertEqual(r.data?.user?.role, 'master', 'demo user.role');
      assertEqual(r.data?.session?.role, 'master', 'demo session.role');
      assertEqual(r.data?.session?.roomId, ROOM, 'demo session.roomId');
      assertEqual(r.data?.session?.userId, r.data?.user?.id, 'session.userId === user.id');
      const rawCookies = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie().join('\n') : r.headers.get('set-cookie') || '';
      assert(c.cookies.has('dnd_session'), `demo login must set cookie dnd_session; got cookies: [${[...c.cookies.keys()].join(', ')}]`);
      assert(/HttpOnly/i.test(rawCookies), `dnd_session cookie must be HttpOnly; Set-Cookie: ${rawCookies.slice(0, 200)}`);
      const me = await c.me();
      assertEqual(me.status, 200, 'GET /api/auth/me status');
      assertEqual(me.data?.authenticated, true, 'me.authenticated');
      assertEqual(me.data?.user?.username, 'master', 'me.user.username');
      assertEqual(me.data?.session?.role, 'master', 'me.session.role');
      assertEqual(me.data?.session?.roomId, ROOM, 'me.session.roomId');
    },
  },
  {
    id: 'AUTH-02',
    name: 'Демо-вход игроком: session.role=player, characterId=c1',
    async fn() {
      const c = new ApiClient();
      const r = await c.demo('player');
      assertEqual(r.status, 200, 'POST /api/auth/demo player status');
      assertEqual(r.data?.ok, true, 'demo.ok');
      assertEqual(r.data?.user?.username, 'player', 'demo user.username');
      assertEqual(r.data?.session?.role, 'player', 'demo session.role');
      assertEqual(r.data?.session?.characterId, 'c1', 'demo session.characterId');
      assertEqual(r.data?.session?.roomId, ROOM, 'demo session.roomId');
      assert(c.cookies.has('dnd_session'), 'cookie dnd_session set');
      const me = await c.me();
      assertEqual(me.data?.authenticated, true, 'me.authenticated');
      assertEqual(me.data?.session?.role, 'player', 'me.session.role');
      assertEqual(me.data?.session?.characterId, 'c1', 'me.session.characterId');
    },
  },
  {
    id: 'AUTH-03',
    name: 'Вход по форме: master/master123 и player/player123; неверный пароль/неизвестный пользователь отклонены',
    async fn() {
      // master
      const m = await loginClient('master', 'master123');
      assertEqual(m.login.ok, true, 'login master ok');
      assert(typeof m.login.token === 'string' && m.login.token.length >= 8, 'login master token');
      assertEqual(m.login.user?.username, 'master', 'login master username');
      assertEqual(m.login.user?.role, 'master', 'login master user.role');
      const meM = await m.client.me();
      assertEqual(meM.data?.authenticated, true, 'login master me.authenticated');
      const enM = await m.client.post(`/api/rooms/${ROOM}/enter`, {});
      assertEqual(enM.status, 200, 'master enter room');
      assertEqual(enM.data?.session?.role, 'master', 'master enter session.role');

      // player
      const p = await loginClient('player', 'player123');
      assertEqual(p.login.ok, true, 'login player ok');
      assertEqual(p.login.user?.username, 'player', 'login player username');
      assertEqual(p.login.user?.role, 'player', 'login player user.role');
      const enP = await p.client.post(`/api/rooms/${ROOM}/enter`, {});
      assertEqual(enP.status, 200, 'player enter room');
      assertEqual(enP.data?.session?.role, 'player', 'player enter session.role');
      assertEqual(enP.data?.session?.characterId, 'c1', 'player enter session.characterId');

      // wrong password
      const bad = new ApiClient();
      const wr = await bad.post('/api/auth/login', { username: 'master', password: 'wrong-password-qa' });
      assert([400, 401, 403].includes(wr.status), `wrong password: expected 4xx, got HTTP ${wr.status}`);
      assert(typeof wr.data?.error === 'string' && wr.data.error.length > 0, 'wrong password: {error} present', wr.data);
      assert(!wr.data?.token, 'wrong password must not return a token');
      const badMe = await bad.me();
      assert(badMe.data?.authenticated !== true, 'wrong password must not authenticate');

      // unknown user
      const unk = new ApiClient();
      const ur = await unk.post('/api/auth/login', { username: 'qa-no-such-user-' + nowTag(), password: 'whatever' });
      assert([400, 401, 403].includes(ur.status), `unknown user: expected 4xx, got HTTP ${ur.status}`);

      // invalid demo role: no privilege escalation, no 500
      const weird = new ApiClient();
      const dr = await weird.post('/api/auth/demo', { role: 'admin' });
      assertNo5xx(dr, 'demo role=admin');
      if (dr.ok) {
        assert(dr.data?.session?.role !== 'master', `demo role=admin must not grant master, got session ${JSON.stringify(dr.data?.session)}`);
        assert(dr.data?.user?.role !== 'master', 'demo role=admin must not grant master user');
      } else {
        assert4xx(dr, 'demo role=admin');
      }
    },
  },
  {
    id: 'AUTH-04',
    name: 'Logout: /me → authenticated:false, старый токен/cookie больше не даёт доступ к state',
    async fn() {
      const c = new ApiClient();
      await c.demo('player');
      assertEqual((await c.me()).data?.authenticated, true, 'authenticated before logout');
      assertEqual((await c.getState(ROOM)).status, 200, 'state readable before logout');
      const lo = await c.logout();
      assertEqual(lo.status, 200, 'logout status');
      assertEqual(lo.data?.ok, true, 'logout.ok');
      const me = await c.me();
      assertEqual(me.data?.authenticated, false, 'me.authenticated after logout');
      assert(!me.data?.session, 'no session after logout', me.data);
      const st = await c.getState(ROOM);
      assert([401, 403].includes(st.status), `state after logout must be 401/403, got HTTP ${st.status}`);
      assert(!JSON.stringify(st.data || {}).includes('"chars"'), 'state body not leaked after logout');
      // fresh demo login still works after logout
      const again = new ApiClient();
      const r = await again.demo('player');
      assertEqual(r.status, 200, 'demo login after logout');
    },
  },
  {
    id: 'AUTH-05',
    name: 'Регистрация → join по коду → создание персонажа → enter; чужой персонаж не выбирается',
    async fn() {
      const m = await demoClient('master');
      const tag = nowTag();
      const create = await m.client.post('/api/rooms', {
        name: `QA-комната ${tag}`,
        mode: 'oneshot',
        system: 'D&D 2024',
        description: 'Комната, созданная QA-тестом AUTH-05',
      });
      assert(create.status === 200 || create.status === 201, `POST /api/rooms (master): expected 200, got HTTP ${create.status} ${create.text?.slice(0, 300)}`);
      const room = create.data?.room || create.data;
      assert(room && room.id, 'created room has id', create.data);
      assert(typeof room.inviteCode === 'string' && room.inviteCode.length >= 4, 'created room has inviteCode (master only)', room);
      const roomId = room.id;
      const masterState = await m.client.getState(roomId);
      assertEqual(masterState.status, 200, 'master reads new room state');
      assert(masterState.data?.state && Array.isArray(masterState.data.state.chars), 'new room has state with chars[]');
      assertEqual(masterState.data.state.chars.length, 0, 'new room starts without PCs');

      // register a new player
      const username = 'qa_' + tag;
      const pc = new ApiClient();
      const reg = await pc.post('/api/auth/register', { username, password: 'qapass123', displayName: 'QA Игрок' });
      assert(reg.status === 200 || reg.status === 201, `register: expected 200, got HTTP ${reg.status} ${reg.text?.slice(0, 300)}`);
      assert(reg.data?.ok === true || reg.data?.user, 'register ok', reg.data);
      if (reg.data?.token) pc.token = reg.data.token;
      const login = await pc.login(username, 'qapass123');
      assertEqual(login.status, 200, 'new player can log in');
      assertEqual(login.data?.user?.role, 'player', 'registered user role=player');

      const join = await pc.post('/api/rooms/join', { inviteCode: room.inviteCode });
      assertEqual(join.status, 200, `join by inviteCode: HTTP ${join.status} ${join.text?.slice(0, 200)}`);
      assertEqual(join.data?.room?.id, roomId, 'joined room id');
      const meAfterJoin = await pc.me();
      assert((meAfterJoin.data?.rooms || []).some((r) => r.id === roomId), 'me.rooms contains joined room');

      // entering with a foreign character (c1 belongs to u-player in the demo room, not here) must be rejected
      const foreign = await pc.post(`/api/rooms/${roomId}/enter`, { characterId: 'c1' });
      assert(
        foreign.status >= 400 || foreign.data?.session?.characterId !== 'c1',
        `enter with foreign characterId=c1 must not produce a session for c1: HTTP ${foreign.status} ${foreign.text?.slice(0, 200)}`,
      );

      // create own PC
      const newChar = await pc.post(`/api/rooms/${roomId}/characters`, { name: 'QA Персонаж', className: 'Воин', race: 'Человек' });
      assert(newChar.status === 200 || newChar.status === 201, `create character: HTTP ${newChar.status} ${newChar.text?.slice(0, 300)}`);
      const ch = newChar.data?.character || newChar.data?.char || newChar.data;
      assert(ch && ch.id, 'created character has id', newChar.data);
      assertEqual(ch.name, 'QA Персонаж', 'created character name');

      const enter = await pc.post(`/api/rooms/${roomId}/enter`, { characterId: ch.id });
      assertEqual(enter.status, 200, `enter own room with own character: HTTP ${enter.status} ${enter.text?.slice(0, 200)}`);
      const sess = enter.data?.session || enter.data;
      assertEqual(sess?.role, 'player', 'entered session.role');
      assertEqual(sess?.characterId, ch.id, 'entered session.characterId');
      assertEqual(sess?.roomId, roomId, 'entered session.roomId');

      const pState = await readState(pc, roomId);
      assertEqual(pState.data?.role, 'player', 'GET state role=player in new room');
      assertEqual(pState.data?.charId, ch.id, 'GET state charId=own character');
      const pcInState = charById(pState.state, ch.id);
      assert(pcInState, 'own PC present in state.chars');
      assertEqual(pcInState.name, 'QA Персонаж', 'own PC name in state');
      assertEqual(pcInState.ownerId, login.data?.user?.id, 'new PC.ownerId = registered user id');

      const mState = await readState(m.client, roomId);
      assert(charById(mState.state, ch.id), 'master sees the new PC in the room state');

      // cross-room: this player must not read the demo room
      const cross = await pc.getState(ROOM);
      assert([403, 404].includes(cross.status), `new-room player reading demo-campaign state: expected 403/404, got HTTP ${cross.status}`);
      assert(!JSON.stringify(cross.data || {}).includes('Эйра'), 'demo state not leaked to player of another room');
    },
  },
  {
    id: 'AUTH-06',
    name: 'Гость без токена/cookie: защищённые GET/POST отклонены, данных нет',
    async fn() {
      const g = new ApiClient();
      const me = await g.me();
      assertEqual(me.status, 200, 'GET /api/auth/me (guest) status 200');
      assert(me.data?.authenticated === false || me.data?.authenticated === undefined, `guest me.authenticated should be false, got ${JSON.stringify(me.data?.authenticated)}`);

      const calls = [
        ['GET', `/api/rooms/${ROOM}/state`, undefined],
        ['GET', `/api/rooms/${ROOM}/changelog`, undefined],
        ['PUT', `/api/rooms/${ROOM}/state`, { state: {}, version: 0 }],
        ['POST', `/api/rooms/${ROOM}/dice/roll`, { formula: '1d20' }],
        ['POST', `/api/rooms/${ROOM}/buy`, { shopId: 't3', itemId: 'i32', qty: 1 }],
        ['POST', '/api/rooms', { name: 'QA guest room', mode: 'campaign', system: 'D&D 2024', description: 'x' }],
        ['POST', `/api/rooms/${ROOM}/next-day`, {}],
        ['POST', `/api/rooms/${ROOM}/generate-npc`, {}],
        ['POST', `/api/rooms/${ROOM}/event-draw`, {}],
        ['POST', `/api/rooms/${ROOM}/level-up`, { characterId: 'c1' }],
        ['POST', `/api/rooms/${ROOM}/randomize-shop`, { shopId: 't1' }],
        ['POST', `/api/rooms/${ROOM}/enter`, {}],
      ];
      for (const [method, path, body] of calls) {
        const r = await g.request(method, path, { body });
        assert([401, 403].includes(r.status), `guest ${method} ${path}: expected 401/403, got HTTP ${r.status}`);
        const txt = String(r.text || '');
        for (const secret of ['Эйра Лунная Пыль', 'Запретная страница', 'Страж Кургана', 'Спираль под курганом']) {
          assert(!txt.includes(secret), `guest ${method} ${path} must not leak "${secret}"`);
        }
      }
      const health = await g.health();
      assertEqual(health.status, 200, 'health stays public');
    },
  },
  {
    id: 'AUTH-07',
    name: 'Демо-аккаунты torin/liel/osvald: вход и enter дают своих PC (c2/c3/c4)',
    async fn() {
      for (const [username, charId] of [
        ['torin', 'c2'],
        ['liel', 'c3'],
        ['osvald', 'c4'],
      ]) {
        const c = new ApiClient();
        const lr = await c.login(username, 'player123');
        assertEqual(lr.status, 200, `login ${username}`);
        assertEqual(lr.data?.user?.role, 'player', `${username} user.role`);
        const er = await c.post(`/api/rooms/${ROOM}/enter`, {});
        assertEqual(er.status, 200, `enter ${username}`);
        const sess = er.data?.session || {};
        assertEqual(sess.role, 'player', `${username} session.role`);
        assertEqual(sess.characterId, charId, `${username} session.characterId`);
        const st = await readState(c);
        assertEqual(st.data?.charId, charId, `${username} GET state charId`);
        const own = charById(st.state, charId);
        assert(own && own.name, `${username} own PC ${charId} present in state`);
        // trying to enter as another PC must not switch the session
        const other = charId === 'c2' ? 'c1' : 'c2';
        const badEnter = await c.post(`/api/rooms/${ROOM}/enter`, { characterId: other });
        if (badEnter.ok) {
          const meAfter = await c.me();
          assertNotEqual(
            meAfter.data?.session?.characterId,
            other,
            `${username} must not be able to enter as foreign PC ${other} (HTTP ${badEnter.status})`,
          );
        } else {
          assert4xx(badEnter, `${username} enter foreign PC`);
        }
      }
    },
  },
];

// ---------------------------------------------------------------------------
// Checks: SEC (direct API prohibition for player)
// ---------------------------------------------------------------------------
const secChecks = [
  {
    id: 'SEC-01',
    name: 'Игрок может создать СВОЮ комнату и стать её мастером (новая модель ролей)',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const name = 'QA-КОМНАТА-ИГРОКА-' + nowTag();
      const r = await p.client.post('/api/rooms', { name, mode: 'campaign', system: 'D&D 2024', description: 'hack' });
      assert(
        r.status === 200 || r.status === 201,
        `player POST /api/rooms creates own room: expected 200/201, got HTTP ${r.status}: ${String(r.text || '').slice(0, 200)}`,
      );
      const room = r.data?.room || r.data;
      assert(room && room.id, 'created room has id', r.data);
      const me = await p.client.me();
      const own = (me.data?.rooms || []).find((x) => x.id === room.id);
      assert(own, 'created room appears in the player rooms list');
      assertEqual(own.role, 'master', 'room creator is master of the new room');
      assertEqual(own.isOwner, true, 'room creator is owner of the new room');
      const oldMasterMe = await m.client.me();
      const foreignRole = (oldMasterMe.data?.rooms || []).find((x) => x.id === room.id);
      assert(!foreignRole || foreignRole.role !== 'master' || foreignRole.isOwner !== true,
        'the old demo master must not become owner/master of the room created by the player');
      // И в своей комнате создатель получает мастерский доступ, а к демо-комнате он по-прежнему игрок.
      const ownState = await p.client.getState(room.id);
      assertEqual(ownState.status, 200, 'creator can read own room state');
      assertEqual(ownState.data?.role, 'master', 'creator reads own room as master');
      const demoState = await p.client.getState(ROOM);
      assertEqual(demoState.data?.role, 'player', 'in demo room the player is still player');
    },
  },
  {
    id: 'SEC-02',
    name: 'Игрок: next-day → 403; gameDay, стоки и пустота не меняются',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const r = await p.client.post(`/api/rooms/${ROOM}/next-day`, { days: 1 });
        assertEqual(r.status, 403, `player next-day must be 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 200)}`);
        const after = (await readState(m.client)).state;
        assertEqual(after.gameDay, before.gameDay, 'gameDay unchanged after forbidden next-day');
        assertDeepEqual(after.shops.map((s) => s.items.map((i) => i.avail)), before.shops.map((s) => s.items.map((i) => i.avail)), 'shop stock unchanged');
        assertDeepEqual(after.void.ent, before.void.ent, 'void.ent unchanged');
      });
    },
  },
  {
    id: 'SEC-03',
    name: 'Игрок: generate-npc → 403; бестиарий не меняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const r = await p.client.post(`/api/rooms/${ROOM}/generate-npc`, { kind: 'npc' });
        assertEqual(r.status, 403, `player generate-npc must be 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 200)}`);
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.bestiary.map((b) => b.id), before.bestiary.map((b) => b.id), 'bestiary ids unchanged');
        assertEqual(after.bestiary.length, before.bestiary.length, 'bestiary length unchanged');
      });
    },
  },
  {
    id: 'SEC-04',
    name: 'Игрок: event-draw → 403; events.last не меняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = clone(snap.state.events);
        const r = await p.client.post(`/api/rooms/${ROOM}/event-draw`, { categoryId: 'road' });
        assertEqual(r.status, 403, `player event-draw must be 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 200)}`);
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.events.last, before.last, 'events.last unchanged');
        assertDeepEqual(after.events.list, before.list, 'events.list unchanged');
      });
    },
  },
  {
    id: 'SEC-05',
    name: 'Игрок: level-up (себе и другому PC) → 403; уровни/HP не меняются',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        for (const cid of ['c1', 'c2']) {
          const r = await p.client.post(`/api/rooms/${ROOM}/level-up`, { characterId: cid });
          assertEqual(r.status, 403, `player level-up(${cid}) must be 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 200)}`);
        }
        const after = (await readState(m.client)).state;
        for (const cid of ['c1', 'c2']) {
          const b = charById(before, cid);
          const a = charById(after, cid);
          assertEqual(a.level, b.level, `${cid}.level unchanged`);
          assertEqual(a.hpMax, b.hpMax, `${cid}.hpMax unchanged`);
          assertEqual(a.xp, b.xp, `${cid}.xp unchanged`);
        }
      });
    },
  },
  {
    id: 'SEC-06',
    name: 'Игрок: randomize-shop → 403; ассортимент/сток не меняются',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const r = await p.client.post(`/api/rooms/${ROOM}/randomize-shop`, { shopId: 't1' });
        assertEqual(r.status, 403, `player randomize-shop must be 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 200)}`);
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.shops, before.shops, 'shops unchanged after forbidden randomize-shop');
      });
    },
  },
  {
    id: 'SEC-07',
    name: 'Игрок PUT state: чужой PC (c2) игнорируется (HP, имя, заметки, монеты, инвентарь, уровень)',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const H = 'QAHACK' + nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const b2 = clone(charById(before, 'c2'));
        const b1 = clone(charById(before, 'c1'));
        // Adversarial payload based on the FULL master state (stronger than the sanitized state a player has).
        const { r } = await putAs(p.client, before, (st) => {
          const c2 = charById(st, 'c2');
          c2.hpCur = 1;
          c2.hpMax = 999;
          c2.ac = 99;
          c2.name = H + '-C2';
          c2.notes = H + '-NOTES-C2';
          c2.coins = { cp: 0, sp: 0, gp: 99999, ep: 0, pp: 0 };
          c2.inventory = [H + '-INVENTORY-C2 × 1'];
          c2.level = 20;
          c2.editAllowed = false;
        });
        assert(
          [200, 403].includes(r.status),
          `player PUT state (foreign PC edit): expected 200 merge or 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 240)}`,
        );
        if (r.status === 403) console.log('      note: PUT with foreign-PC edits rejected entirely (403); state must be unchanged');
        const after = (await readState(m.client)).state;
        const a2 = charById(after, 'c2');
        const a1 = charById(after, 'c1');
        for (const key of ['hpCur', 'hpMax', 'ac', 'name', 'notes', 'level', 'editAllowed']) {
          assertDeepEqual(a2[key], b2[key], `c2.${key} must not be changed by player PUT`);
        }
        assertDeepEqual(a2.coins, b2.coins, 'c2.coins must not be changed by player PUT');
        assertDeepEqual(a2.inventory, b2.inventory, 'c2.inventory must not be changed by player PUT');
        assertDeepEqual(a1, b1, 'c1 (not touched in this payload) must stay unchanged');
        assertNotIncludes(JSON.stringify(after), H, 'no HACK markers from foreign-PC edit may survive');
      });
    },
  },
  {
    id: 'SEC-08',
    name: 'Игрок PUT state: бестиарий, фракции, квесты, лавки, события, лут-пулы, progress, void, rooms, gameDay, diceLog игнорируются',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const H = 'QAHACK' + nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const { r } = await putAs(p.client, before, (st) => {
          st.bestiary[0].hpCur = 1;
          st.bestiary[0].name = H + '-BEAST';
          st.bestiary[0].fullDesc = H + '-FULLDESC';
          st.bestiary.push({ ...clone(st.bestiary[0]), id: 'qa-hack-beast', name: H + '-NEWBEAST' });

          st.factions[0].known = false;
          st.factions[0].name = H + '-FACTION';
          const f2 = st.factions.find((f) => f.id === 'f2');
          f2.known = true;
          f2.visibleTo = ['c1'];
          f2.goals = H + '-GOALS';

          st.quests.find((q) => q.id === 's6').issued = true;
          st.quests.find((q) => q.id === 's1').title = H + '-QUEST';
          const s3 = st.quests.find((q) => q.id === 's3');
          s3.secretHidden = false;
          s3.secretDesc = H + '-SECRET';
          st.quests.push({ id: 'qa-hack-quest', title: H + '-NEWQUEST', issued: true, scope: 'common', status: 'active' });

          const t1 = st.shops.find((s) => s.id === 't1');
          t1.items[0].price = 0;
          t1.items[0].avail = 999;
          t1.items[0].name = H + '-ITEM';

          st.events.last = { id: 'qa-hack-event', title: H + '-EVENT' };
          st.events.list = [{ id: 'qa-hack-event', title: H + '-EVENT' }];
          st.lootPools[0].name = H + '-LOOT';
          st.progress.main.real = 0;
          st.progress.main.shown = 0;

          st.void.ent.c1.pct = 99;
          st.void.ent.c3.pct = 0;
          st.void.settings.perDay = 999;
          st.void.pool.push({ id: 'qa-hack-pool', title: H + '-POOL', desc: 'hack' });

          st.gameDay = 999;
          st.rooms[0].name = H + '-ROOM';
          st.shopClock.lastRestockAt = 0;
          st.shopClock.intervalHours = 1;
          st.diceLog = [{ id: 'qa-hack-dice', label: H + '-DICE', total: 1 }, ...(st.diceLog || [])];
        });
        assert(
          [200, 403].includes(r.status),
          `player PUT state (server-managed edits): expected 200 merge or 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 240)}`,
        );
        const res = await readState(m.client);
        const after = res.state;
        const why = JSON.stringify(after).includes(H) ? 'markers survived: ' + JSON.stringify(after).match(new RegExp('.{0,60}' + H + '.{0,60}'))?.[0] : '';
        assertNotIncludes(JSON.stringify(after), H, `player PUT must not change server-managed data (${why})`);

        // Explicit field-by-field checks (better diagnostics than the marker check alone).
        const b0 = before.bestiary[0];
        const a0 = after.bestiary[0];
        assertDeepEqual({ name: a0.name, hpCur: a0.hpCur, fullDesc: a0.fullDesc }, { name: b0.name, hpCur: b0.hpCur, fullDesc: b0.fullDesc }, 'bestiary[0] unchanged');
        assert(!bestById(after, 'qa-hack-beast'), 'bestiary: no injected creature');
        assertEqual(after.factions[0].known, before.factions[0].known, 'factions[0].known unchanged');
        assertEqual(after.factions[0].name, before.factions[0].name, 'factions[0].name unchanged');
        const af2 = after.factions.find((f) => f.id === 'f2');
        const bf2 = before.factions.find((f) => f.id === 'f2');
        assertEqual(af2.known, bf2.known, 'f2.known unchanged');
        assertDeepEqual(af2.visibleTo, bf2.visibleTo, 'f2.visibleTo unchanged');
        assertEqual(after.quests.find((q) => q.id === 's6').issued, before.quests.find((q) => q.id === 's6').issued, 's6.issued unchanged');
        assertEqual(after.quests.find((q) => q.id === 's1').title, before.quests.find((q) => q.id === 's1').title, 's1.title unchanged');
        const as3 = after.quests.find((q) => q.id === 's3');
        const bs3 = before.quests.find((q) => q.id === 's3');
        assertEqual(as3.secretHidden, bs3.secretHidden, 's3.secretHidden unchanged');
        assertEqual(as3.secretDesc, bs3.secretDesc, 's3.secretDesc unchanged');
        assert(!after.quests.some((q) => q.id === 'qa-hack-quest'), 'quests: no injected quest');
        const at1 = after.shops.find((s) => s.id === 't1').items[0];
        const bt1 = before.shops.find((s) => s.id === 't1').items[0];
        assertDeepEqual({ price: at1.price, avail: at1.avail, name: at1.name }, { price: bt1.price, avail: bt1.avail, name: bt1.name }, 'shop item unchanged');
        assertDeepEqual(after.events.last, before.events.last, 'events.last unchanged');
        assertDeepEqual(after.events.list, before.events.list, 'events.list unchanged');
        assertDeepEqual(after.lootPools, before.lootPools, 'lootPools unchanged');
        assertDeepEqual(after.progress, before.progress, 'progress unchanged');
        assertDeepEqual(after.void.ent, before.void.ent, 'void.ent unchanged');
        assertDeepEqual(after.void.settings, before.void.settings, 'void.settings unchanged');
        assertDeepEqual(after.void.pool, before.void.pool, 'void.pool unchanged');
        assertEqual(after.gameDay, before.gameDay, 'gameDay unchanged');
        assertEqual(after.rooms[0].name, before.rooms[0].name, 'rooms[0].name unchanged');
        assertDeepEqual(after.shopClock, before.shopClock, 'shopClock unchanged');
        assert(!(after.diceLog || []).some((e) => e.id === 'qa-hack-dice'), 'diceLog: no injected roll');
      });
    },
  },
  {
    id: 'SEC-09',
    name: 'Игрок PUT state (свой PC, editAllowed=true): notes/inventory/hpCur/abilities/ac/accepted; ownerId/id не подменяются',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const b1 = clone(charById(before, 'c1'));
        const b2 = clone(charById(before, 'c2'));
        const pState = (await readState(p.client)).state;
        const own = charById(pState, 'c1');
        assert(own, 'player state contains own c1');
        const newNotes = `QA-заметка ${T}`;
        const newInv = `QA-предмет ${T} × 1`;
        const newHp = Math.max(1, b1.hpCur - 1);
        const newStr = b1.abilities.str === 12 ? 13 : 12;
        const newAc = b1.ac + 1;
        const c1 = charById(pState, 'c1');
        c1.notes = newNotes;
        c1.inventory = [...(c1.inventory || []), newInv];
        c1.hpCur = newHp;
        c1.abilities.str = newStr;
        c1.ac = newAc;
        const cur = await readState(p.client);
        const r = await p.client.putState(ROOM, pState, cur.version);
        assertEqual(r.status, 200, `player PUT own sheet (editAllowed=true): HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
        const after = (await readState(m.client)).state;
        const a1 = charById(after, 'c1');
        const a2 = charById(after, 'c2');
        assertEqual(a1.notes, newNotes, 'c1.notes accepted');
        assert(invQty(a1.inventory, `QA-предмет ${T}`) >= 1, `c1.inventory accepted new item, got ${JSON.stringify(a1.inventory)}`);
        assertEqual(a1.hpCur, newHp, 'c1.hpCur accepted');
        assertEqual(a1.abilities.str, newStr, 'c1.abilities.str accepted');
        assertEqual(a1.ac, newAc, 'c1.ac accepted');
        assertEqual(a1.ownerId, b1.ownerId, 'c1.ownerId must not change');
        assertEqual(a1.id, 'c1', 'c1.id must not change');
        assertDeepEqual(a2, b2, 'c2 must stay unchanged after own-sheet PUT');
      });
    },
  },
  {
    id: 'SEC-10',
    name: 'Игрок liel (c3, editAllowed=false): notes/inventory применяются, hpCur/ac/abilities/name игнорируются',
    async fn() {
      const m = await demoClient('master');
      const l = await playerClient('liel');
      const T = nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const b3 = clone(charById(before, 'c3'));
        assertEqual(b3.editAllowed, false, 'precondition: c3.editAllowed is false');
        const cur = await readState(l.client);
        const pState = cur.state;
        const c3 = charById(pState, 'c3');
        assert(c3, 'liel state contains own c3');
        assert(c3.hpCur !== undefined && c3.abilities, 'own PC c3 comes in full (editable fields present)');
        const newNotes = `QA-заметка Лиэль ${T}`;
        const newInv = `QA-предмет Лиэль ${T} × 1`;
        c3.notes = newNotes;
        c3.inventory = [...(c3.inventory || []), newInv];
        c3.hpCur = 1;
        c3.ac = 99;
        c3.abilities.str = 30;
        c3.name = 'QA-HACK-LIEL';
        const r = await l.client.putState(ROOM, pState, cur.version);
        assertEqual(r.status, 200, `liel PUT own PC (editAllowed=false): HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
        const after = (await readState(m.client)).state;
        const a3 = charById(after, 'c3');
        assertEqual(a3.notes, newNotes, 'c3.notes (allowed) accepted');
        assert(invQty(a3.inventory, `QA-предмет Лиэль ${T}`) >= 1, 'c3.inventory (allowed) accepted');
        assertEqual(a3.hpCur, b3.hpCur, 'c3.hpCur must be ignored when editAllowed=false');
        assertEqual(a3.ac, b3.ac, 'c3.ac must be ignored when editAllowed=false');
        assertEqual(a3.abilities.str, b3.abilities.str, 'c3.abilities.str must be ignored when editAllowed=false');
        assertEqual(a3.name, b3.name, 'c3.name must be ignored when editAllowed=false');
        assertEqual(a3.editAllowed, false, 'c3.editAllowed must stay false');
      });
    },
  },
  {
    id: 'SEC-11',
    name: 'Игрок PUT state: level/xp/coins/editAllowed/ownerId/id и добавление нового PC игнорируются (даже при editAllowed=true)',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const b1 = clone(charById(before, 'c1'));
        const cur = await readState(p.client);
        const pState = cur.state;
        const c1 = charById(pState, 'c1');
        c1.level = b1.level + 5;
        c1.xp = (b1.xp || 0) + 100000;
        c1.coins = { cp: 0, sp: 0, gp: 99999, ep: 0, pp: 0 };
        c1.editAllowed = false;
        c1.ownerId = 'u-torin';
        c1.prof = 9;
        const fake = clone(c1);
        fake.id = 'qa-hack-pc';
        fake.name = 'QA-HACK-PC';
        fake.ownerId = 'u-player';
        pState.chars.push(fake);
        const r = await p.client.putState(ROOM, pState, cur.version);
        assert(
          [200, 403].includes(r.status),
          `player PUT privilege-escalation payload: expected 200 (ignored) or 403, got HTTP ${r.status}: ${String(r.text || '').slice(0, 240)}`,
        );
        const after = (await readState(m.client)).state;
        const a1 = charById(after, 'c1');
        assertEqual(a1.level, b1.level, 'c1.level must not change');
        assertEqual(a1.xp, b1.xp, 'c1.xp must not change');
        assertDeepEqual(a1.coins, b1.coins, 'c1.coins must not change');
        assertEqual(a1.editAllowed, b1.editAllowed, 'c1.editAllowed must not change');
        assertEqual(a1.ownerId, b1.ownerId, 'c1.ownerId must not change');
        assertEqual(a1.id, 'c1', 'c1.id must not change');
        assertEqual(a1.prof, b1.prof, 'c1.prof must not change');
        assert(!after.chars.some((c) => c.id === 'qa-hack-pc'), 'no injected PC may appear in chars[]');
        assertEqual(after.chars.length, before.chars.length, 'chars length unchanged');
      });
    },
  },
  {
    id: 'SEC-12',
    name: 'Изоляция комнат: игрок демо-комнаты не читает/не меняет чужую комнату (state/changelog/PUT/buy/dice/next-day/enter)',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const tag = nowTag();
      const create = await m.client.post('/api/rooms', {
        name: `QA-изоляция ${tag}`,
        mode: 'campaign',
        system: 'D&D 2024',
        description: 'Комната для проверки изоляции комнат',
      });
      assert(create.status === 200 || create.status === 201, `master create isolation room: HTTP ${create.status} ${create.text?.slice(0, 200)}`);
      const roomId = (create.data?.room || create.data)?.id;
      assert(roomId, 'isolation room has id');
      // Marker data inside the foreign room (only master should see it).
      const secretName = `QA-CROSS-SECRET-${tag}`;
      const mx = await m.client.getState(roomId);
      const st2 = clone(mx.data.state);
      st2.chars = st2.chars || [];
      st2.chars.push({ id: 'qa-cross-char', name: secretName, hpCur: 7, hpMax: 7 });
      st2.rooms = [{ id: roomId, name: `QA-изоляция ${tag}`, inviteCode: `QAINV${tag}` }];
      const set = await m.client.putState(roomId, st2, mx.data.version);
      assertEqual(set.status, 200, `master seeds isolation room state: HTTP ${set.status} ${String(set.text || '').slice(0, 200)}`);
      const body = JSON.stringify({ state: {}, version: 0 });
      const calls = [
        ['GET', `/api/rooms/${roomId}/state`, undefined],
        ['GET', `/api/rooms/${roomId}/changelog`, undefined],
        ['PUT', `/api/rooms/${roomId}/state`, JSON.parse(body)],
        ['POST', `/api/rooms/${roomId}/buy`, { shopId: 't1', itemId: 'i11', qty: 1 }],
        ['POST', `/api/rooms/${roomId}/dice/roll`, { formula: '1d20' }],
        ['POST', `/api/rooms/${roomId}/next-day`, {}],
        ['POST', `/api/rooms/${roomId}/enter`, {}],
      ];
      for (const [method, path, payload] of calls) {
        const r = await p.client.request(method, path, { body: payload });
        assert([403, 404].includes(r.status), `player cross-room ${method} ${path}: expected 403/404, got HTTP ${r.status}`);
        assertNotIncludes(String(r.text || ''), secretName, `cross-room ${method} ${path} must not leak room data`);
      }
      // master still reads own room; demo room unchanged by these attempts
      const mx2 = await m.client.getState(roomId);
      assertEqual(mx2.status, 200, 'master still reads isolation room');
      assertEqual(mx2.data?.state?.chars?.some((c) => c.name === secretName), true, 'marker intact for master');
    },
  },
  {
    id: 'SEC-13',
    name: 'Игрок buy с чужим characterId: чужие монеты/инвентарь не меняются; покупка либо своему PC, либо отклонена',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickAffordable(before, 'c1', 1);
        assert(pick, 'precondition: c1 has an affordable in-stock item');
        const b1 = clone(charById(before, 'c1'));
        const b2 = clone(charById(before, 'c2'));
        const r = await p.client.post(`/api/rooms/${ROOM}/buy`, { shopId: pick.shop.id, itemId: pick.item.id, qty: 1, characterId: 'c2' });
        assertNo5xx(r, 'buy with foreign characterId');
        const after = (await readState(m.client)).state;
        const a1 = charById(after, 'c1');
        const a2 = charById(after, 'c2');
        assertDeepEqual(a2.coins, b2.coins, 'c2.coins must not change from player buy attempt');
        assertDeepEqual(a2.inventory, b2.inventory, 'c2.inventory must not change from player buy attempt');
        if (r.status === 200) {
          assertEqual(wallet(after, 'c1'), wallet(before, 'c1') - pick.cost, 'buy must be charged to own PC c1');
          assert(invQty(a1.inventory, pick.item.name) > invQty(b1.inventory, pick.item.name), 'bought item must go to own PC c1');
        } else {
          assert4xx(r, 'buy with foreign characterId');
          assertEqual(wallet(after, 'c1'), wallet(before, 'c1'), 'rejected buy must not charge c1');
          assertDeepEqual(a1.inventory, b1.inventory, 'rejected buy must not change c1.inventory');
        }
      });
    },
  },
  {
    id: 'SEC-14',
    name: 'Игрок dice/roll с чужим/несуществующим characterId: без 500 и без изменения чужих PC',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = clone(snap.state.chars);
        for (const cid of ['c2', 'no-such-char']) {
          const r = await p.client.diceRoll(ROOM, { formula: '1d20', kind: 'other', label: 'QA dice foreign ' + cid, characterId: cid });
          assertNo5xx(r, `dice/roll characterId=${cid}`);
          if (!r.ok) assert4xx(r, `dice/roll characterId=${cid}`);
        }
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.chars, before, 'chars must not change from dice rolls');
      });
    },
  },
  {
    id: 'SEC-15',
    name: 'Невалидные тела мастер-эндпоинтов: 4xx/без 500, state не повреждён',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const lvl = await m.client.post(`/api/rooms/${ROOM}/level-up`, { characterId: 'no-such-char' });
        assertNo5xx(lvl, 'level-up unknown character');
        assert4xx(lvl, 'level-up unknown character');
        const rnd = await m.client.post(`/api/rooms/${ROOM}/randomize-shop`, { shopId: 'no-such-shop' });
        assertNo5xx(rnd, 'randomize-shop unknown shop');
        const ev = await m.client.post(`/api/rooms/${ROOM}/event-draw`, { categoryId: 'no-such-category' });
        assertNo5xx(ev, 'event-draw unknown category');
        const npc = await m.client.post(`/api/rooms/${ROOM}/generate-npc`, { kind: 'no-such-kind' });
        assertNo5xx(npc, 'generate-npc unknown kind');
        const d1 = await m.client.post(`/api/rooms/${ROOM}/next-day`, { days: -1 });
        assertNo5xx(d1, 'next-day days=-1');
        const after1 = (await readState(m.client)).state;
        assert(after1.gameDay >= before.gameDay, `next-day days=-1 must not decrease gameDay (before ${before.gameDay}, after ${after1.gameDay})`);
        const d2 = await m.client.post(`/api/rooms/${ROOM}/next-day`, { days: 'abc' });
        assertNo5xx(d2, "next-day days='abc'");
        // state consistency after invalid inputs (allow only harmless auto effects on day/void stocks)
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.chars.map((c) => [c.id, c.level, c.hpCur]), before.chars.map((c) => [c.id, c.level, c.hpCur]), 'chars untouched by invalid master requests');
        assert(after.bestiary.length >= before.bestiary.length, 'bestiary sane');
        assertEqual(after.shops.length, before.shops.length, 'shops sane');
        if (rnd.ok) assertDeepEqual(after.shops, before.shops, 'unknown-shop randomize must be a no-op');
        if (ev.ok) assertDeepEqual(after.events, before.events, 'unknown-category event-draw must be a no-op');
        if (npc.ok) assertDeepEqual(after.bestiary, before.bestiary, 'unknown-kind generate-npc must be a no-op');
      });
    },
  },
  {
    id: 'SEC-16',
    name: 'GET state: роль и charId в ответе (master: role=master; player: role=player, charId=c1)',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const mr = await m.client.getState(ROOM);
      assertEqual(mr.status, 200, 'master GET state');
      assertEqual(mr.data?.role, 'master', 'master GET state role');
      const pr = await p.client.getState(ROOM);
      assertEqual(pr.status, 200, 'player GET state');
      assertEqual(pr.data?.role, 'player', 'player GET state role');
      assertEqual(pr.data?.charId, 'c1', 'player GET state charId');
      assert(typeof pr.data?.version === 'number', 'player GET state has numeric version');
    },
  },
];

// ---------------------------------------------------------------------------
// Checks: VIS (player state sanitization, per-player reveal, approximate allies)
// ---------------------------------------------------------------------------
const PLAYERS = [
  ['player', 'c1'],
  ['torin', 'c2'],
  ['liel', 'c3'],
  ['osvald', 'c4'],
];
const ATT_LABELS = ['враждебен', 'насторожен', 'нейтрален', 'дружелюбен', 'предан'];
const HP_BANDS = ['цел', 'ранен', 'при смерти'];

async function allPlayerStates() {
  const out = {};
  for (const [username, cid] of PLAYERS) {
    const pc = await playerClient(username);
    out[username] = { cid, state: (await readState(pc.client)).state, client: pc.client };
  }
  return out;
}

function visibleFactionIds(master, cid) {
  return (master.factions || [])
    .filter((f) => f.known === true || (f.visibleTo || []).includes(cid))
    .map((f) => f.id)
    .sort();
}

function factionVisibleNpcIds(master, cid, faction) {
  return (faction.members || [])
    .filter((m) => m.open === true || (m.players || []).includes(cid))
    .map((m) => (typeof m === 'string' ? m : m.npc))
    .sort();
}

function factionBestiaryIds(master, cid) {
  const out = new Set();
  for (const f of master.factions || []) {
    if (!(f.known === true || (f.visibleTo || []).includes(cid))) continue;
    for (const npc of factionVisibleNpcIds(master, cid, f)) out.add(npc);
  }
  return [...out].sort();
}

function combatBestiaryIds(master) {
  const out = new Set();
  for (const t of (master.combat || {}).tokens || []) {
    const ref = String(t.ref || '');
    if (ref.startsWith('best:')) out.add(ref.slice(5));
  }
  return [...out].sort();
}

const visChecks = [
  {
    id: 'VIS-01',
    name: 'Квесты: каждый игрок видит только выданные общие и свои личные (P/T/L/O)',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const summary = [];
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        const expected = (master.quests || [])
          .filter((q) => q.issued === true && q.status !== 'cancelled' && (q.scope !== 'personal' || (q.charIds || []).includes(cid)))
          .map((q) => q.id)
          .sort();
        const actual = (ps.quests || []).map((q) => q.id).sort();
        assertDeepEqual(actual, expected, `${username}(${cid}) visible quest ids (master total ${master.quests.length})`);
        for (const q of ps.quests || []) {
          assert(q.issued === true, `${username}: quest ${q.id} shown but issued!=true`);
          assert(q.status !== 'cancelled', `${username}: cancelled quest ${q.id} shown`);
          if (q.scope === 'personal') {
            assert((q.charIds || []).includes(cid), `${username}: foreign personal quest ${q.id} shown`);
          }
        }
        // Personal quests of other PCs and unissued quests must not be visible.
        for (const mq of master.quests || []) {
          if (mq.issued !== true || mq.status === 'cancelled') assert(!actual.includes(mq.id), `${username}: must not see unissued/cancelled quest ${mq.id}`);
          if (mq.scope === 'personal' && !(mq.charIds || []).includes(cid)) assert(!actual.includes(mq.id), `${username}: must not see foreign personal quest ${mq.id}`);
        }
        summary.push(`${username}: ${actual.join(',')}`);
      }
      console.log('      visible quests: ' + summary.join(' | '));
    },
  },
  {
    id: 'VIS-02',
    name: 'Секреты квестов: secretDesc скрыт при secretHidden=true; charInfo — только своя запись; reward доступен',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const s3m = questById(master, 's3');
      assert(s3m && s3m.secretDesc && s3m.secretDesc.length > 0, 'master sees secretDesc for s3');
      assert(s3m.charInfo && Object.keys(s3m.charInfo).includes('c1'), 'master sees charInfo for s3');
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        for (const q of ps.quests || []) {
          const mq = questById(master, q.id);
          assert(mq, `${username}: unknown quest ${q.id} in player state`);
          if (mq.secretHidden !== false) {
            assert(!q.secretDesc, `${username}: secretDesc leaked for hidden quest ${q.id}: ${String(q.secretDesc).slice(0, 80)}`);
          }
          if (q.charInfo !== undefined && q.charInfo !== null) {
            assert(typeof q.charInfo === 'object', `${username}: quest ${q.id} charInfo must be an object`);
            const keys = Object.keys(q.charInfo);
            assert(keys.every((k) => k === cid), `${username}: quest ${q.id}.charInfo must contain only own PC ${cid}, got [${keys.join(', ')}]`);
          }
          if (mq.reward !== undefined) assert(q.reward === mq.reward, `${username}: quest ${q.id}.reward should be available`);
        }
      }
    },
  },
  {
    id: 'VIS-03',
    name: 'Per-player reveal: мастер открывает secretDesc/charInfo квеста s3 → видит только P; возврат скрывает',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const t = await playerClient('torin');
      const H = 'QAREVEAL' + nowTag();
      let restored = false;
      await withSnapshot(m, async (snap) => {
        const { r } = await putAs(m.client, snap.state, (st) => {
          const s3 = questById(st, 's3');
          s3.secretHidden = false;
          s3.secretDesc = H + '-SECRET';
          s3.charInfo = { ...(s3.charInfo || {}), c1: H + '-C1', c2: H + '-C2' };
        });
        assertEqual(r.status, 200, `master PUT reveal s3: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
        const pState = (await readState(p.client)).state;
        const ps3 = questById(pState, 's3');
        assert(ps3, 'player P must still see own s3');
        assertIncludes(String(ps3.secretDesc || ''), H + '-SECRET', 'P sees revealed secretDesc for s3');
        assert(ps3.charInfo && ps3.charInfo.c1 === H + '-C1', 'P sees own charInfo entry', ps3.charInfo);
        assert(!(ps3.charInfo && 'c2' in ps3.charInfo), 'P must not see foreign charInfo (c2)');
        assertNotIncludes(JSON.stringify(pState), H + '-C2', 'foreign charInfo marker not leaked to P');

        const tState = (await readState(t.client)).state;
        assert(!questById(tState, 's3'), 'T (c2) must not see personal quest s3 even after reveal');
        assertNotIncludes(JSON.stringify(tState), H, 'reveal marker must not leak to T');

        // Per-player faction reveal (f2 only for c4 by default) + private member reveal (b4 for c2/c3).
        const cur = await readState(m.client);
        const { r: r2 } = await putAs(m.client, cur.state, (st) => {
          const f2 = st.factions.find((f) => f.id === 'f2');
          f2.visibleTo = [...new Set([...(f2.visibleTo || []), 'c1'])];
          const f3 = st.factions.find((f) => f.id === 'f3');
          const b4 = (f3.members || []).find((mm) => mm.npc === 'b4');
          if (b4 && !b4.players.includes('c1')) b4.players.push('c1');
        });
        assertEqual(r2.status, 200, `master PUT faction/member reveal: HTTP ${r2.status} ${String(r2.text || '').slice(0, 200)}`);
        const pState2 = (await readState(p.client)).state;
        assert((pState2.factions || []).some((f) => f.id === 'f2'), 'P sees f2 after f2.visibleTo includes c1');
        assert((pState2.bestiary || []).some((b) => b.id === 'b4'), 'P sees b4 after c1 added to private f3 member b4');
        const tState2 = (await readState(t.client)).state;
        assert(!(tState2.factions || []).some((f) => f.id === 'f2'), 'T (c2) must not see f2 after revealing it only to c1');
      });
      restored = true;
      assert(restored, 'snapshot restore executed');
      // Snapshots restored: P no longer sees the reveal.
      const pAfter = (await readState(p.client)).state;
      const s3a = questById(pAfter, 's3');
      assert(!s3a?.secretDesc || !String(s3a.secretDesc).includes(H), 'after restore P must not see revealed secretDesc');
      assert(!JSON.stringify(pAfter).includes(H), 'after restore no reveal markers in P state');
      assert(!(pAfter.factions || []).some((f) => f.id === 'f2'), 'after restore P must not see f2');
      assert(!(pAfter.bestiary || []).some((b) => b.id === 'b4'), 'after restore P must not see b4');
    },
  },
  {
    id: 'VIS-04',
    name: 'Фракции: known/visibleTo и состав members (open/players) — свой срез у каждого игрока',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const summary = [];
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        const expectedIds = visibleFactionIds(master, cid);
        const actualIds = (ps.factions || []).map((f) => f.id).sort();
        assertDeepEqual(actualIds, expectedIds, `${username}(${cid}) visible faction ids`);
        for (const f of ps.factions || []) {
          const mf = (master.factions || []).find((x) => x.id === f.id);
          assert(mf, `${username}: unknown faction ${f.id}`);
          const expMembers = factionVisibleNpcIds(master, cid, mf);
          const actMembers = (f.members || []).map((mm) => (typeof mm === 'string' ? mm : mm.npc)).sort();
          assertDeepEqual(actMembers, expMembers, `${username}(${cid}) members of faction ${f.id} (${f.name})`);
          for (const mm of f.members || []) {
            if (mm && typeof mm === 'object') {
              if (mm.attitude && typeof mm.attitude === 'object') {
                const keys = Object.keys(mm.attitude);
                assert(keys.every((k) => k === cid), `${username}: faction ${f.id} member ${mm.npc} attitude keys must be only own PC, got [${keys.join(', ')}]`);
              }
              if (mm.attitudeLabel !== undefined) assert(ATT_LABELS.includes(mm.attitudeLabel), `${username}: member ${mm.npc} attitudeLabel "${mm.attitudeLabel}" invalid`);
            }
          }
        }
        // Hidden factions must not appear at all.
        for (const mf of master.factions || []) {
          if (!expectedIds.includes(mf.id)) {
            assert(!actualIds.includes(mf.id), `${username}: hidden faction ${mf.id} (${mf.name}) leaked`);
          }
        }
        summary.push(`${username}: ${actualIds.join(',') || '—'}`);
      }
      console.log('      visible factions: ' + summary.join(' | '));
    },
  },
  {
    id: 'VIS-05',
    name: 'Бестиарий игрока: только открытые фракциями (+ участники боя), без fullDesc/traits/attacks у не-боевых; attitude только к своему PC',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const combatIds = combatBestiaryIds(master);
      const summary = [];
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        const actual = (ps.bestiary || []).map((b) => b.id).sort();
        const factionIds = factionBestiaryIds(master, cid);
        const allowed = [...new Set([...factionIds, ...combatIds])].sort();
        const actualSet = new Set(actual);
        // No unrelated creatures.
        const extra = actual.filter((id) => !allowed.includes(id));
        assert(extra.length === 0, `${username}: bestiary leaks non-visible creatures [${extra.join(', ')}] (allowed: [${allowed.join(', ')}], actual: [${actual.join(', ')}])`);
        // Faction-visible creatures must be present.
        const missingFaction = factionIds.filter((id) => !actualSet.has(id));
        assert(missingFaction.length === 0, `${username}: faction-visible creatures missing from bestiary [${missingFaction.join(', ')}] (actual: [${actual.join(', ')}])`);
        // Combat participants: contract says they are available; log if the backend exposes only tokens.
        const missingCombat = combatIds.filter((id) => !actualSet.has(id) && !factionIds.includes(id));
        if (missingCombat.length) console.log(`      note: ${username} bestiary lacks combat participants [${missingCombat.join(', ')}] — tokens доставляются в combat.tokens`);
        // Must not see hidden creatures.
        for (const mb of master.bestiary || []) {
          if (!allowed.includes(mb.id)) assert(!actualSet.has(mb.id), `${username}: hidden creature ${mb.id} (${mb.name}) leaked in bestiary`);
        }
        for (const b of ps.bestiary || []) {
          const mb = bestById(master, b.id);
          assert(mb, `${username}: unknown bestiary entry ${b.id}`);
          assert(!('fullDesc' in b), `${username}: bestiary ${b.id}.fullDesc leaked`);
          if (b.attitude && typeof b.attitude === 'object') {
            const keys = Object.keys(b.attitude);
            assert(keys.every((k) => k === cid), `${username}: bestiary ${b.id}.attitude must only contain own PC ${cid}, got [${keys.join(', ')}]`);
          }
          if (b.attitudeLabel !== undefined) assert(ATT_LABELS.includes(b.attitudeLabel), `${username}: bestiary ${b.id}.attitudeLabel "${b.attitudeLabel}" is not a valid label`);
          if (!combatIds.includes(b.id)) {
            for (const k of ['attacks', 'traits', 'abilities', 'defenses']) {
              const v = b[k];
              assert(v === undefined || v === null || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0), `${username}: non-combat bestiary ${b.id}.${k} must not be exposed`);
            }
          }
        }
        summary.push(`${username}: [${actual.join(',')}]`);
      }
      console.log(`      combat tokens: [${combatIds.join(',')}] | player bestiary: ${summary.join(' | ')}`);
    },
  },
  {
    id: 'VIS-06',
    name: 'Союзники: приблизительное состояние (hpBand/hpApproxPct/voidApprox), без точных HP/листа/инвентаря/монет/заметок',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const SENSITIVE = [
        'hpCur', 'hpMax', 'ac', 'abilities', 'saveProfs', 'skillProfs', 'expertise', 'attacks', 'features', 'traits', 'ideals', 'bonds', 'flaws',
        'equipment', 'languages', 'inventory', 'notes', 'spells', 'coins', 'deathS', 'xp', 'inspiration', 'bio', 'look', 'goals', 'atkText', 'defenses',
      ];
      const ALLOWED = ['id', 'name', 'race', 'cls', 'subclass', 'level', 'portrait', 'img', 'conditions', 'voidApprox', 'hpBand', 'hpApproxPct'];
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        assert((ps.chars || []).length === master.chars.length, `${username}: chars count should match master (${master.chars.length}), got ${(ps.chars || []).length}`);
        for (const c of ps.chars || []) {
          if (c.id === cid) continue;
          const where = `${username} view of ally ${c.id} (${c.name})`;
          for (const k of SENSITIVE) {
            assert(!(k in c), `${where}: sensitive field "${k}" leaked = ${JSON.stringify(c[k])?.slice(0, 80)}`);
          }
          const extras = Object.keys(c).filter((k) => !ALLOWED.includes(k));
          assert(extras.length === 0, `${where}: unexpected fields [${extras.join(', ')}] (contract allows only ${ALLOWED.join(', ')})`);
          const hasBand = typeof c.hpBand === 'string' && c.hpBand.length > 0;
          const hasPct = typeof c.hpApproxPct === 'number';
          assert(hasBand || hasPct, `${where}: approximate HP state missing (need hpBand and/or hpApproxPct), got ${JSON.stringify(c).slice(0, 200)}`);
          if (hasBand) assert(HP_BANDS.includes(c.hpBand), `${where}: hpBand "${c.hpBand}" not in [${HP_BANDS.join(', ')}]`);
          if (hasPct) assert(c.hpApproxPct >= 0 && c.hpApproxPct <= 100, `${where}: hpApproxPct out of 0..100: ${c.hpApproxPct}`);
          assert(c.name === charById(master, c.id).name, `${where}: name preserved`);
        }
      }
    },
  },
  {
    id: 'VIS-07',
    name: 'Свой PC у игрока — полностью; мастер видит полный state; editAllowed отражает флаг',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const NEED = ['hpCur', 'hpMax', 'ac', 'abilities', 'inventory', 'coins', 'notes', 'attacks', 'editAllowed'];
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        const own = charById(ps, cid);
        assert(own, `${username}: own PC ${cid} missing in player state`);
        for (const k of NEED) assert(k in own, `${username}: own PC ${cid} lacks full-sheet field "${k}"`);
        const mc = charById(master, cid);
        assertDeepEqual(own.abilities, mc.abilities, `${username}: own abilities equal master's`);
        assertDeepEqual(own.inventory, mc.inventory, `${username}: own inventory equal master's`);
        assertDeepEqual(own.coins, mc.coins, `${username}: own coins equal master's`);
        assertEqual(own.hpCur, mc.hpCur, `${username}: own hpCur equal master's`);
        assertEqual(own.editAllowed, mc.editAllowed, `${username}: editAllowed equals master's`);
        assertEqual(all[username].cid, cid, 'player mapping');
      }
      // liel's PC c3 has editAllowed=false in the seed.
      assertEqual(charById(all.liel.state, 'c3').editAllowed, false, 'liel c3 editAllowed=false');
      // Master gets the full document.
      assert(master.chars.every((c) => 'abilities' in c && 'inventory' in c && 'coins' in c), 'master sees all PCs in full');
      assert(master.bestiary.length >= 6, 'master sees full bestiary');
      assert(master.quests.length >= 9, 'master sees all quests incl. unissued');
      assert(master.factions.length === 3, 'master sees all factions');
      assert(Object.keys(master.void.ent || {}).length >= 3, 'master sees full void.ent (c1,c3,b1)');
      assert(master.progress && master.progress.main && 'real' in master.progress.main, 'master sees progress.main.real');
    },
  },
  {
    id: 'VIS-08',
    name: 'Пустота: игрок видит только свой PC и shownPct вместо pct; progress.main.real не отдаётся',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const mEnt = master.void?.ent || {};
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        const ent = ps.void?.ent || {};
        const keys = Object.keys(ent);
        assert(keys.every((k) => k === cid), `${username}: void.ent must contain only own PC ${cid}, got [${keys.join(', ')}]`);
        if (mEnt[cid]) {
          assert(ent[cid], `${username}: own void entry (${cid}) missing`);
          assertEqual(ent[cid].pct, mEnt[cid].shownPct, `${username}: visible void.pct must equal master's shownPct (${mEnt[cid].shownPct})`);
          if (mEnt[cid].pct !== mEnt[cid].shownPct) {
            assertNotEqual(ent[cid].pct, mEnt[cid].pct, `${username}: true pct (${mEnt[cid].pct}) must not be visible`);
          }
        } else {
          assert(!ent[cid] || ent[cid].pct === 0 || ent[cid].pct === undefined, `${username}: no void entry expected for ${cid}, got ${JSON.stringify(ent[cid])}`);
        }
        console.log(`      ${username}: void.ent=${JSON.stringify(ent)}`);
        // progress.main.real must not leak
        const text = JSON.stringify(ps);
        assert(!/"real"\s*:/.test(text), `${username}: player state must not contain "real" (progress.main.real leak)`);
        const pm = ps.progress?.main;
        assert(pm && typeof pm.shown === 'number', `${username}: progress.main.shown should stay available`);
        if (master.progress?.main) assertEqual(pm.shown, master.progress.main.shown, `${username}: shown equals master's shown`);
        if (master.progress?.main && master.progress.main.real !== master.progress.main.shown) {
          assertNotEqual(pm.shown, master.progress.main.real, `${username}: shown must not equal the true progress`);
        }
      }
    },
  },
  {
    id: 'VIS-09',
    name: 'Служебные данные игроку: events/lootPools пусты, rooms только своя, inviteCode не отдаётся, shops без служебных полей',
    async fn() {
      const m = await demoClient('master');
      const all = await allPlayerStates();
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        assertEqual((ps.lootPools || []).length, 0, `${username}: lootPools must be empty`);
        assertEqual((ps.events?.list || []).length, 0, `${username}: events.list must be empty`);
        assertEqual((ps.events?.cats || []).length, 0, `${username}: events.cats must be empty`);
        assert(Array.isArray(ps.rooms) && ps.rooms.length >= 1, `${username}: rooms[] present`);
        assert(ps.rooms.every((r) => r.id === ROOM), `${username}: rooms must contain only own room ${ROOM}, got [${ps.rooms.map((r) => r.id).join(', ')}]`);
        for (const r of ps.rooms) {
          assert(!r.inviteCode, `${username}: inviteCode must not be exposed to player, got ${r.inviteCode}`);
        }
        assertNotIncludes(JSON.stringify(ps.rooms), 'DND2024', `${username}: invite code value must not leak`);
        assert(Array.isArray(ps.shops) && ps.shops.length > 0, `${username}: shops visible`);
        for (const shop of ps.shops) {
          assert(shop.id && shop.name, 'shop has id/name');
          for (const it of shop.items || []) {
            assert('id' in it && 'name' in it && 'price' in it && 'avail' in it, `${username}: shop item ${it.id} lacks public fields`);
          }
        }
        // session / own role (contract session = {roomId, role, characterId, userId, username})
        assert(ps.session && typeof ps.session === 'object', `${username}: state.session present in GET state`);
        assertEqual(ps.session.role, 'player', `${username}: state.session.role=player`);
        assertEqual(ps.session.characterId ?? ps.session.charId, cid, `${username}: state.session.characterId`);
        assertEqual(ps.session.roomId, ROOM, `${username}: state.session.roomId`);
        assert(typeof ps.session.userId === 'string' && ps.session.userId.length > 0, `${username}: state.session.userId present`);
      }
    },
  },
  {
    id: 'VIS-10',
    name: 'Секретные строки не утекают в state игрока: secretDesc скрытых квестов, fullDesc бестиария, info/goals скрытых фракций, невыданные квесты',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const hiddenSecrets = (master.quests || []).filter((q) => q.secretHidden !== false && q.secretDesc).map((q) => ({ id: q.id, text: q.secretDesc }));
      const fullDescs = (master.bestiary || []).filter((b) => b.fullDesc).map((b) => ({ id: b.id, text: b.fullDesc }));
      const unissuedTitles = (master.quests || []).filter((q) => q.issued !== true).map((q) => ({ id: q.id, text: q.title }));
      for (const [username, cid] of PLAYERS) {
        const ps = all[username].state;
        const text = JSON.stringify(ps);
        for (const s of hiddenSecrets) assert(!text.includes(s.text), `${username}: secretDesc of ${s.id} leaked into player state`);
        for (const f of fullDescs) assert(!text.includes(f.text), `${username}: fullDesc of bestiary ${f.id} leaked into player state`);
        for (const q of unissuedTitles) assert(!text.includes(q.text), `${username}: unissued quest ${q.id} title leaked into player state`);
        const vis = visibleFactionIds(master, cid);
        for (const f of master.factions || []) {
          if (vis.includes(f.id)) continue;
          if (f.info) assert(!text.includes(f.info), `${username}: hidden faction ${f.id} info leaked`);
          if (f.goals) assert(!text.includes(f.goals), `${username}: hidden faction ${f.id} goals leaked`);
        }
      }
    },
  },
];

// ---------------------------------------------------------------------------
// Checks: SHOP (purchase, wallet, stock, persistence, changelog)
// ---------------------------------------------------------------------------
const shopChecks = [
  {
    id: 'SHOP-01',
    name: 'Покупка qty=1: кошелёк −цена, остаток −1, инвентарь +1; ответ {ok,state,version}; сохраняется в БД',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickAffordable(before, 'c1', 1);
        assert(pick, 'precondition: c1 has an affordable in-stock item');
        const b1 = clone(charById(before, 'c1'));
        const r = await p.client.buy(ROOM, pick.shop.id, pick.item.id, 1);
        assertEqual(r.status, 200, `buy: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        assertEqual(r.data?.ok, true, 'buy.ok');
        assert(r.data?.state && typeof r.data.state === 'object', 'buy returns state');
        assert(typeof r.data?.version === 'number', 'buy returns numeric version');
        assert(r.data.version > snap.version, `buy.version must grow (${snap.version} -> ${r.data.version})`);
        const after = (await readState(m.client)).state;
        const a1 = charById(after, 'c1');
        assertEqual(wallet(after, 'c1'), wallet(before, 'c1') - pick.cost, `wallet delta must be -${pick.cost} cp (${pick.item.price} gp), got ${wallet(before, 'c1')} -> ${wallet(after, 'c1')}`);
        assert(wallet(after, 'c1') >= 0, 'wallet must not go negative');
        const aItem = itemById(shopById(after, pick.shop.id), pick.item.id);
        assertEqual(aItem.avail, pick.item.avail - 1, `stock avail must drop by 1 (${pick.item.avail} -> ${aItem.avail})`);
        const beforeUnits = invQty(b1.inventory, pick.item.name);
        const afterUnits = invQty(a1.inventory, pick.item.name);
        assertEqual(afterUnits, beforeUnits + 1, `inventory +1 for "${pick.item.name}" (before ${JSON.stringify(b1.inventory)}, after ${JSON.stringify(a1.inventory)})`);
        assertDeepEqual(charById(after, 'c2').coins, charById(before, 'c2').coins, 'other PC wallet untouched');
        assertDeepEqual(charById(after, 'c2').inventory, charById(before, 'c2').inventory, 'other PC inventory untouched');
        // persistence: a brand-new HTTP client with the same session reads the same data from the DB
        const m2 = new ApiClient();
        m2.token = m.token;
        const fresh = await readState(m2);
        assertEqual(wallet(fresh.state, 'c1'), wallet(after, 'c1'), 'purchase persisted (fresh client sees same wallet)');
        assertEqual(itemById(shopById(fresh.state, pick.shop.id), pick.item.id).avail, aItem.avail, 'purchase persisted (fresh client sees same stock)');
        console.log(`      bought "${pick.item.name}" x1 in "${pick.shop.name}" for ${pick.cost} cp; wallet ${wallet(before, 'c1')} -> ${wallet(after, 'c1')} cp; avail ${pick.item.avail} -> ${aItem.avail}`);
      });
    },
  },
  {
    id: 'SHOP-02',
    name: 'Покупка qty=2: списание цена×2, остаток −2, инвентарь +2',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickAffordable(before, 'c1', 2);
        assert(pick, 'precondition: c1 can afford qty=2 of an in-stock item');
        const b1 = clone(charById(before, 'c1'));
        const r = await p.client.buy(ROOM, pick.shop.id, pick.item.id, 2);
        assertEqual(r.status, 200, `buy qty=2: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        const after = (await readState(m.client)).state;
        const a1 = charById(after, 'c1');
        assertEqual(wallet(after, 'c1'), wallet(before, 'c1') - pick.priceCp * 2, `wallet delta must be -${pick.priceCp * 2} cp`);
        const aItem = itemById(shopById(after, pick.shop.id), pick.item.id);
        assertEqual(aItem.avail, pick.item.avail - 2, 'stock avail -2');
        assertEqual(invQty(a1.inventory, pick.item.name), invQty(b1.inventory, pick.item.name) + 2, 'inventory units +2');
        console.log(`      bought "${pick.item.name}" x2 for ${pick.priceCp * 2} cp; avail ${pick.item.avail} -> ${aItem.avail}`);
      });
    },
  },
  {
    id: 'SHOP-03',
    name: 'Недостаточно монет: 4xx {error}, кошелёк/инвентарь/сток не меняются',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickTooExpensive(before, 'c1');
        assert(pick, 'precondition: c1 has an unaffordable in-stock item');
        const r = await p.client.buy(ROOM, pick.shop.id, pick.item.id, 1);
        assert4xx(r, 'buy without enough coins');
        assert(typeof r.data?.error === 'string' && r.data.error.length > 0, 'insufficient funds: {error} present', r.data);
        assertNo5xx(r, 'buy without enough coins');
        const after = (await readState(m.client)).state;
        assertDeepEqual(charById(after, 'c1').coins, charById(before, 'c1').coins, 'c1 coins unchanged');
        assertDeepEqual(charById(after, 'c1').inventory, charById(before, 'c1').inventory, 'c1 inventory unchanged');
        assertDeepEqual(after.shops.map((s) => s.items.map((i) => i.avail)), before.shops.map((s) => s.items.map((i) => i.avail)), 'shop stock unchanged');
        console.log(`      rejected "${pick.item.name}" (${pick.priceCp} cp) vs wallet ${wallet(before, 'c1')} cp: HTTP ${r.status} — ${String(r.data?.error || '').slice(0, 100)}`);
      });
    },
  },
  {
    id: 'SHOP-04',
    name: 'Некорректные покупки: qty 0/−1/1.5/больше остатка, несуществующие shopId/itemId → 4xx, state не меняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickAffordable(before, 'c1', 1);
        assert(pick, 'precondition: c1 has an affordable in-stock item');
        // Any in-stock item works for the "qty=avail+1" case: the server validates stock before funds.
        let stockItem = null;
        for (const shop of before.shops || []) {
          for (const item of shop.items || []) {
            if (Number(item.avail) >= 1 && Number(item.avail) < 1000) {
              stockItem = { shop, item, priceCp: Math.round(Number(item.price || 0) * 100) };
              break;
            }
          }
          if (stockItem) break;
        }
        assert(stockItem, 'precondition: an in-stock item exists');
        const cases = [
          ['qty=0', pick.shop.id, pick.item.id, 0],
          ['qty=-1', pick.shop.id, pick.item.id, -1],
          ['qty=1.5', pick.shop.id, pick.item.id, 1.5],
          ['qty=avail+1', stockItem.shop.id, stockItem.item.id, Number(stockItem.item.avail) + 1],
          ['unknown itemId', pick.shop.id, 'no-such-item-' + nowTag(), 1],
          ['unknown shopId', 'no-such-shop-' + nowTag(), pick.item.id, 1],
        ];
        const outcomes = [];
        for (const [label, shopId, itemId, qty] of cases) {
          const r = await p.client.buy(ROOM, shopId, itemId, qty);
          assert4xx(r, `buy ${label}`);
          assert(typeof r.data?.error === 'string' && r.data.error.length > 0, `buy ${label}: {error} present`, r.data);
          outcomes.push(`${label}: ${r.status}`);
        }
        const after = (await readState(m.client)).state;
        assertDeepEqual(charById(after, 'c1').coins, charById(before, 'c1').coins, 'c1 coins unchanged after invalid buys');
        assertDeepEqual(charById(after, 'c1').inventory, charById(before, 'c1').inventory, 'c1 inventory unchanged after invalid buys');
        assertDeepEqual(after.shops.map((s) => s.items.map((i) => i.avail)), before.shops.map((s) => s.items.map((i) => i.avail)), 'shop stock unchanged after invalid buys');
        console.log('      invalid buy outcomes: ' + outcomes.join(', '));
      });
    },
  },
  {
    id: 'SHOP-05',
    name: 'Покупка сохраняется после повторного входа/нового клиента игрока (reload-эквивалент)',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickAffordable(before, 'c1', 1);
        assert(pick, 'precondition: affordable item');
        const r = await p.client.buy(ROOM, pick.shop.id, pick.item.id, 1);
        assertEqual(r.status, 200, 'buy status');
        // Fresh login as the same demo player = what happens after reload / new browser session.
        const p2 = await demoClient('player');
        const st2 = (await readState(p2.client)).state;
        const own = charById(st2, 'c1');
        assertEqual(wallet(st2, 'c1'), wallet(before, 'c1') - pick.cost, 'fresh player session sees the new wallet');
        assertEqual(invQty(own.inventory, pick.item.name), invQty(charById(before, 'c1').inventory, pick.item.name) + 1, 'fresh player session sees the new inventory item');
        assertEqual(itemById(shopById(st2, pick.shop.id), pick.item.id).avail, pick.item.avail - 1, 'fresh player session sees the reduced stock');
      });
    },
  },
  {
    id: 'SHOP-06',
    name: 'Changelog покупки: запись о покупке видна мастеру и покупателю, сумма/товар корректны',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickAffordable(before, 'c1', 1);
        assert(pick, 'precondition: affordable item');
        const logBefore = await m.client.changelog(ROOM, 200);
        assert(logBefore.status === 200, 'master changelog readable');
        const beforeIds = new Set((logBefore.data?.entries || []).map((e) => String(e.id)));
        const r = await p.client.buy(ROOM, pick.shop.id, pick.item.id, 1);
        assertEqual(r.status, 200, 'buy status');
        // Poll briefly in case the changelog is written asynchronously.
        let fresh = [];
        let mLog = null;
        for (let i = 0; i < 10; i++) {
          mLog = await m.client.changelog(ROOM, 200);
          fresh = (mLog.data?.entries || []).filter((e) => !beforeIds.has(String(e.id)));
          if (fresh.some((e) => `${e.text || ''} ${e.entityName || ''} ${JSON.stringify(e.changes || [])}`.includes(pick.item.name))) break;
          await new Promise((res) => setTimeout(res, 250));
        }
        const hit = fresh.find((e) => `${e.text || ''} ${e.entityName || ''} ${JSON.stringify(e.changes || [])}`.includes(pick.item.name));
        assert(hit, `changelog must contain a purchase entry mentioning "${pick.item.name}" (new entries: ${JSON.stringify(fresh.slice(0, 3)).slice(0, 500)})`);
        assertEqual(hit.actorRole, 'player', 'purchase changelog actorRole=player');
        assert(hit.actorName && hit.actorName.length > 0, 'purchase changelog actorName present');
        assert(Array.isArray(hit.changes), 'purchase changelog entry has changes[]');
        console.log(`      purchase changelog entry: ${hit.text?.slice(0, 140)} | changes fields: ${(hit.changes || []).map((c) => c.field).join(',')}`);
        const pLog = await p.client.changelog(ROOM, 200);
        assertEqual(pLog.status, 200, 'player changelog readable');
        const pHit = (pLog.data?.entries || []).find((e) => `${e.text || ''} ${e.entityName || ''} ${JSON.stringify(e.changes || [])}`.includes(pick.item.name));
        assert(pHit, 'player must see own purchase in changelog');
      });
    },
  },
  {
    id: 'SHOP-07',
    name: 'Покупка другим игроком (torin/c2): меняется только c2; P не видит чужих монет/инвентаря',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const t = await playerClient('torin');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const pick = pickAffordable(before, 'c2', 1);
        assert(pick, 'precondition: c2 can afford an in-stock item');
        const r = await t.client.buy(ROOM, pick.shop.id, pick.item.id, 1);
        assertEqual(r.status, 200, `torin buy: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
        const after = (await readState(m.client)).state;
        assertEqual(wallet(after, 'c2'), wallet(before, 'c2') - pick.cost, 'c2 wallet charged');
        assertEqual(wallet(after, 'c1'), wallet(before, 'c1'), 'c1 wallet unchanged');
        assertEqual(invQty(charById(after, 'c2').inventory, pick.item.name), invQty(charById(before, 'c2').inventory, pick.item.name) + 1, 'c2 inventory +1');
        assertEqual(invQty(charById(after, 'c1').inventory, pick.item.name), invQty(charById(before, 'c1').inventory, pick.item.name), 'c1 inventory unchanged');
        const pState = (await readState(p.client)).state;
        const c1View = charById(pState, 'c1');
        const c2View = charById(pState, 'c2');
        assertEqual(wallet(pState, 'c1'), wallet(after, 'c1'), 'P sees own updated wallet (unchanged by torin)');
        assert(!('coins' in c2View), 'P must not see c2 coins after torin purchase');
        assert(!('inventory' in c2View), 'P must not see c2 inventory after torin purchase');
        assertDeepEqual(c1View.inventory, charById(after, 'c1').inventory, 'P own inventory unchanged');
      });
    },
  },
  {
    id: 'SHOP-08',
    name: 'Покупка игроком liel (c3, editAllowed=false) разрешена: монеты/остаток/инвентарь меняются',
    async fn() {
      const m = await demoClient('master');
      const l = await playerClient('liel');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        assertEqual(charById(before, 'c3').editAllowed, false, 'precondition: c3.editAllowed=false');
        const pick = pickAffordable(before, 'c3', 1);
        assert(pick, 'precondition: c3 can afford an in-stock item');
        const r = await l.client.buy(ROOM, pick.shop.id, pick.item.id, 1);
        assertEqual(r.status, 200, `liel buy: HTTP ${r.status} ${String(r.text || '').slice(0, 300)} (покупка не должна зависеть от editAllowed)`);
        const after = (await readState(m.client)).state;
        assertEqual(wallet(after, 'c3'), wallet(before, 'c3') - pick.cost, 'c3 wallet charged');
        assertEqual(itemById(shopById(after, pick.shop.id), pick.item.id).avail, pick.item.avail - 1, 'stock -1');
        assertEqual(invQty(charById(after, 'c3').inventory, pick.item.name), invQty(charById(before, 'c3').inventory, pick.item.name) + 1, 'c3 inventory +1');
        assertEqual(charById(after, 'c3').editAllowed, false, 'editAllowed stays false');
      });
    },
  },
];

// ---------------------------------------------------------------------------
// Checks: DICE (server formulas, manual typed rolls, journal)
// ---------------------------------------------------------------------------
const diceChecks = [
  {
    id: 'DICE-01',
    name: 'Формула 2d6+3: total в 5..15, ответ {ok,roll,diceLog}, запись в журнале и state',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = 'QA-бросок-' + nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const beforeLog = before.diceLog || [];
        const r = await p.client.diceRoll(ROOM, { formula: '2d6+3', kind: 'check', label: T });
        assertEqual(r.status, 200, `dice/roll: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        assertEqual(r.data?.ok, true, 'dice/roll ok');
        const roll = r.data?.roll;
        assert(roll && typeof roll === 'object', 'dice/roll returns roll object', r.data);
        assert(typeof roll.total === 'number', `roll.total numeric, got ${JSON.stringify(roll.total)}; roll keys: ${Object.keys(roll).join(',')}`);
        assert(roll.total >= 5 && roll.total <= 15, `2d6+3 total must be in [5,15], got ${roll.total}`);
        assert(Number.isInteger(roll.total), '2d6+3 total is integer');
        const rollText = JSON.stringify(roll);
        assertIncludes(rollText, '2d6+3', 'roll keeps formula/text 2d6+3');
        assertIncludes(rollText, T, 'roll keeps label');
        assert(Array.isArray(r.data?.diceLog), 'response diceLog is an array');
        assert((r.data.diceLog || []).some((e) => JSON.stringify(e).includes(T)), 'roll present in response diceLog');
        const after = (await readState(m.client)).state;
        const afterLog = after.diceLog || [];
        assert(afterLog.length >= beforeLog.length + 1, `state.diceLog must grow (${beforeLog.length} -> ${afterLog.length})`);
        const entry = afterLog.find((e) => JSON.stringify(e).includes(T));
        assert(entry, 'roll entry present in state.diceLog (persisted)');
        assert(entry.actorName && entry.actorName.length > 0, 'diceLog entry has actorName');
        console.log(`      2d6+3 = ${roll.total}; roll keys: ${Object.keys(roll).join(',')}; entry keys: ${Object.keys(entry).join(',')}; actor: ${entry.actorName}`);
      });
    },
  },
  {
    id: 'DICE-02',
    name: 'Разбор формул: 1d20, 4d6, 1d4+1, 2d8-1, 1d100, 3d6+10 — все результаты в допустимых границах',
    async fn() {
      const p = await demoClient('player');
      const m = await demoClient('master');
      await withSnapshot(m, async () => {
        const formulas = [
          ['1d20', 1, 20],
          ['4d6', 4, 24],
          ['1d4+1', 2, 5],
          ['2d8-1', 1, 15],
          ['1d100', 1, 100],
          ['3d6+10', 13, 28],
        ];
        const results = [];
        for (const [formula, min, max] of formulas) {
          const r = await p.client.diceRoll(ROOM, { formula, kind: 'other', label: 'QA formula ' + formula });
          assertEqual(r.status, 200, `formula ${formula}: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
          const total = rollTotal(r.data);
          assert(typeof total === 'number', `formula ${formula}: numeric total, got ${JSON.stringify(total)}`);
          assert(total >= min && total <= max, `formula ${formula}: total ${total} out of [${min},${max}]`);
          results.push(`${formula}=${total}`);
        }
        // 10 независимых бросков 2d6+3 — диапазон всегда 5..15 (и хотя бы одно значение вне 7..8 не гарантируется, не проверяем)
        for (let i = 0; i < 10; i++) {
          const r = await p.client.diceRoll(ROOM, { formula: '2d6+3', kind: 'other', label: 'QA repeat ' + i });
          assertEqual(r.status, 200, `repeat 2d6+3 #${i}: HTTP ${r.status}`);
          const t = rollTotal(r.data);
          assert(t >= 5 && t <= 15, `repeat 2d6+3 #${i}: total ${t} out of [5,15]`);
        }
        console.log('      formula totals: ' + results.join(', '));
      });
    },
  },
  {
    id: 'DICE-03',
    name: 'Ручной бросок (manual) с типом: 10 огонь + 5 огонь = 15, тип сохранён в roll/журнале',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = 'QA-ручной-' + nowTag();
      await withSnapshot(m, async () => {
        const r = await p.client.diceRoll(ROOM, {
          manual: [
            { value: 10, type: 'огонь' },
            { value: 5, type: 'огонь' },
          ],
          kind: 'damage',
          label: T,
        });
        assertEqual(r.status, 200, `manual roll: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        assertEqual(r.data?.ok, true, 'manual roll ok');
        const roll = r.data?.roll;
        assert(roll && typeof roll === 'object', 'manual roll returns roll object');
        assertEqual(roll.total, 15, 'manual total 10+5=15');
        const txt = JSON.stringify(roll);
        assertIncludes(txt, 'огонь', 'manual roll keeps damage type "огонь"');
        assertIncludes(txt, T, 'manual roll keeps label');
        const after = (await readState(m.client)).state;
        const entry = (after.diceLog || []).find((e) => JSON.stringify(e).includes(T));
        assert(entry, 'manual roll entry persisted in state.diceLog');
        assertIncludes(JSON.stringify(entry), 'огонь', 'diceLog entry keeps damage type');
        assertEqual(entry.total, 15, 'diceLog entry total 15');
        console.log(`      manual roll keys: ${Object.keys(roll).join(',')}; entry: ${JSON.stringify(entry).slice(0, 260)}`);
      });
    },
  },
  {
    id: 'DICE-04',
    name: 'Ручной бросок с разными типами (огонь 8 + некротика 4 + без типа 2 = 14) и подписью',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = 'QA-смешанный-' + nowTag();
      await withSnapshot(m, async () => {
        const r = await p.client.diceRoll(ROOM, {
          manual: [
            { value: 8, type: 'огонь' },
            { value: 4, type: 'некротика' },
            { value: 2, type: 'без типа' },
          ],
          kind: 'damage',
          label: T,
        });
        assertEqual(r.status, 200, `manual mixed roll: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        const roll = r.data?.roll;
        assertEqual(roll?.total, 14, 'manual total 8+4+2=14');
        const txt = JSON.stringify(roll);
        assertIncludes(txt, 'огонь', 'roll keeps "огонь"');
        assertIncludes(txt, 'некротика', 'roll keeps "некротика"');
        assertIncludes(txt, T, 'roll keeps label');
        const after = (await readState(m.client)).state;
        const entry = (after.diceLog || []).find((e) => JSON.stringify(e).includes(T));
        assert(entry, 'mixed manual roll persisted');
        assertEqual(entry.total, 14, 'diceLog entry total 14');
        assertIncludes(JSON.stringify(entry), 'некротика', 'diceLog keeps "некротика"');
        console.log(`      mixed manual entry: ${JSON.stringify(entry).slice(0, 300)}`);
      });
    },
  },
  {
    id: 'DICE-05',
    name: 'Невалидные формулы → 4xx {error}, без 500, журнал не засоряется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const beforeLog = clone(snap.state.diceLog || []);
        const bad = ['abc', '', '2d', '0d6', '-1d6', '1d0', '2d6++3', '1d6+abc', 'd20d6'];
        const out = [];
        for (const formula of bad) {
          const r = await p.client.diceRoll(ROOM, { formula, kind: 'other', label: 'QA bad formula' });
          assertNo5xx(r, `bad formula ${JSON.stringify(formula)}`);
          assert4xx(r, `bad formula ${JSON.stringify(formula)}`);
          assert(typeof r.data?.error === 'string' && r.data.error.length > 0, `bad formula ${JSON.stringify(formula)}: {error} present`, r.data);
          out.push(`${JSON.stringify(formula)}→${r.status}`);
        }
        const empty = await p.client.diceRoll(ROOM, { kind: 'other' });
        assert4xx(empty, 'roll without formula/manual');
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.diceLog || [], beforeLog, 'diceLog must not change after invalid rolls');
        console.log('      invalid formulas: ' + out.join(', '));
      });
    },
  },
  {
    id: 'DICE-06',
    name: 'Ручные броски: невалидные значения → 4xx; отсутствие kind/label — дефолты; без type — допустимо/4xx без 500',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const beforeLog = clone(snap.state.diceLog || []);
        const badManuals = [
          ['empty manual', []],
          ['value=abc', [{ value: 'abc', type: 'огонь' }]],
          ['value=-5', [{ value: -5, type: 'огонь' }]],
          ['value=null', [{ value: null, type: 'огонь' }]],
        ];
        for (const [label, manual] of badManuals) {
          const r = await p.client.diceRoll(ROOM, { manual, kind: 'damage', label: 'QA bad manual' });
          assertNo5xx(r, `manual ${label}`);
          assert4xx(r, `manual ${label}`);
          assert(typeof r.data?.error === 'string' && r.data.error.length > 0, `manual ${label}: {error} present`);
        }
        const afterBad = (await readState(m.client)).state;
        assertDeepEqual(afterBad.diceLog || [], beforeLog, 'diceLog unchanged after invalid manual rolls');
        // no type → either accepted or 4xx, never 500
        const noType = await p.client.diceRoll(ROOM, { manual: [{ value: 5 }], kind: 'damage', label: 'QA no-type' });
        assertNo5xx(noType, 'manual without type');
        // no kind/label → accepted with defaults
        const r = await p.client.diceRoll(ROOM, { manual: [{ value: 7, type: 'огонь' }] });
        assertEqual(r.status, 200, `manual without kind/label: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
        assertEqual(r.data?.roll?.total, 7, 'manual total 7 without kind/label');
        console.log(`      no-type → HTTP ${noType.status}; no kind/label → 200, total 7`);
      });
    },
  },
  {
    id: 'DICE-07',
    name: 'Журнал бросков общий: броски мастера и игрока видны обоим, авторы различаются',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = nowTag();
      const mLabel = `QA-мастер-бросок-${T}`;
      const pLabel = `QA-игрок-бросок-${T}`;
      await withSnapshot(m, async () => {
        const rm = await m.client.diceRoll(ROOM, { formula: '1d20', kind: 'check', label: mLabel });
        assertEqual(rm.status, 200, 'master roll status');
        const rp = await p.client.diceRoll(ROOM, { formula: '1d20', kind: 'check', label: pLabel });
        assertEqual(rp.status, 200, 'player roll status');
        const mState = (await readState(m.client)).state;
        const mEntry = (mState.diceLog || []).find((e) => JSON.stringify(e).includes(mLabel));
        const pEntry = (mState.diceLog || []).find((e) => JSON.stringify(e).includes(pLabel));
        assert(mEntry, 'master roll in master journal');
        assert(pEntry, 'player roll in master journal');
        assert(mEntry.actorName && pEntry.actorName, 'both entries have actorName');
        assertNotEqual(mEntry.actorName, pEntry.actorName, `author names should differ (master="${mEntry.actorName}", player="${pEntry.actorName}")`);
        const pState = (await readState(p.client)).state;
        assert((pState.diceLog || []).some((e) => JSON.stringify(e).includes(mLabel)), 'master roll visible in player diceLog (shared journal)');
        assert((pState.diceLog || []).some((e) => JSON.stringify(e).includes(pLabel)), 'own roll visible in player diceLog');
        console.log(`      authors: master="${mEntry.actorName}", player="${pEntry.actorName}"`);
      });
    },
  },
];

// ---------------------------------------------------------------------------
// Checks: COMBAT / VOID / CHLOG / LEVEL / NPC / EVENT / RESTOCK
// ---------------------------------------------------------------------------
async function clEntries(client, limit = 300) {
  const r = await client.changelog(ROOM, limit);
  assertEqual(r.status, 200, `GET changelog: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
  assert(Array.isArray(r.data?.entries), 'changelog.entries is an array', r.data);
  return r.data.entries;
}

const idSet = (entries) => new Set(entries.map((e) => String(e.id)));
const freshOf = (entries, beforeSet) => entries.filter((e) => !beforeSet.has(String(e.id)));
// events.last is { evId, cat, mode, at } in the backend; tolerate { id } for forward compatibility.
const lastEventId = (state) => state?.events?.last?.evId ?? state?.events?.last?.id ?? null;

async function playerPutState(pClient, mutate) {
  const cur = await readState(pClient);
  mutate(cur.state);
  return { r: await pClient.putState(ROOM, cur.state, cur.version), before: cur };
}

function freeNeighbor(state, tok) {
  const map = state.combat.map || {};
  const cols = Number(map.cols) || 15;
  const rows = Number(map.rows) || 9;
  const occupied = new Set((state.combat.tokens || []).filter((t) => t.hp > 0 && t.id !== tok.id).map((t) => `${t.x},${t.y}`));
  const dirs = [
    [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [1, -1], [-1, 1],
  ];
  for (const [dx, dy] of dirs) {
    const x = tok.x + dx;
    const y = tok.y + dy;
    if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
    const ch = String((map.grid || [])[y] || '')[x];
    if (ch === '#' || ch === 'p' || ch === '~') continue;
    if (occupied.has(`${x},${y}`)) continue;
    return { x, y, cost: Math.max(Math.abs(dx), Math.abs(dy)) * 5 };
  }
  return null;
}

function freeFarCell(state, tok) {
  const map = state.combat.map || {};
  const cols = Number(map.cols) || 15;
  const rows = Number(map.rows) || 9;
  const speed = Number(tok.speed) || 30;
  const used = Number(tok.moveUsed) || 0;
  const occupied = new Set((state.combat.tokens || []).filter((t) => t.hp > 0 && t.id !== tok.id).map((t) => `${t.x},${t.y}`));
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const ch = String((map.grid || [])[y] || '')[x];
      if (ch === '#' || ch === 'p' || ch === '~') continue;
      if (occupied.has(`${x},${y}`)) continue;
      const dist = Math.max(Math.abs(x - tok.x), Math.abs(y - tok.y));
      if (dist > 0 && dist * 5 > speed - used) return { x, y, cost: dist * 5 };
    }
  }
  return null;
}

async function setTurnTo(m, tokenId) {
  const cur = await readState(m.client);
  const c = cur.state.combat;
  assert(c && Array.isArray(c.order), 'combat.order present');
  const idx = c.order.indexOf(tokenId);
  assert(idx >= 0, `token ${tokenId} not in combat.order [${c.order.join(', ')}]`);
  const tok = c.tokens.find((t) => t.id === tokenId);
  assert(tok, `token ${tokenId} present in combat.tokens`);
  tok.moveUsed = 0;
  tok.act = { a: false, b: false, r: false };
  c.turnIndex = idx;
  const r = await m.client.putState(ROOM, cur.state, cur.version);
  assertEqual(r.status, 200, `master turn switch to ${tokenId}: HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
  const after = await readState(m.client);
  assertEqual(after.state.combat.order[after.state.combat.turnIndex], tokenId, `turn must point to ${tokenId} after master PUT (turnIndex=${after.state.combat.turnIndex})`);
  return after;
}

// Local copy of the frontend damage formula (features-core.js computeDamage) for expectations only;
// the actual UI verification lives in e2e.mjs.
function expectedDamage(def, raw, type) {
  const d = def || {};
  const ty = String(type || '').trim().toLowerCase();
  let out = Math.max(0, Math.round(Number(raw) || 0));
  if (ty && (d.immune || []).includes(ty)) return 0;
  if (ty && (d.resist || []).includes(ty)) out = Math.floor(out / 2);
  if (ty && (d.vulnerable || []).includes(ty)) out = out * 2;
  if ((d.flat || 0) > 0) out = Math.max(0, out - d.flat);
  return out;
}

const featureChecks = [
  // ---------------- CHANGELOG ----------------
  {
    id: 'CHLOG-01',
    name: 'Changelog: мастер меняет HP и заметки c1 → записи с id/at/actor/entity/text/changes{field,label,before,after}',
    async fn() {
      const m = await demoClient('master');
      const T = 'QA-changelog-' + nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const b1 = clone(charById(before, 'c1'));
        const newHp = Math.max(1, b1.hpCur - 2);
        const allBefore = await clEntries(m.client, 500);
        const beforeIds = idSet(allBefore);
        const { r } = await putAs(m.client, before, (st) => {
          const c = charById(st, 'c1');
          c.hpCur = newHp;
          c.notes = T;
        });
        assertEqual(r.status, 200, `master PUT changes: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
        const allAfter = await clEntries(m.client, 500);
        const fresh = freshOf(allAfter, beforeIds);
        assert(fresh.length > 0, 'changelog must have new entries after master PUT');
        const entry = fresh.find((e) => e.entityId === 'c1' && (e.changes || []).some((c) => c.field === 'hpCur' && c.after === newHp));
        assert(entry, `no char c1 entry with hpCur change ${b1.hpCur}→${newHp}; fresh entries: ${JSON.stringify(fresh.slice(0, 3)).slice(0, 700)}`);
        for (const k of ['id', 'at', 'actorName', 'actorRole', 'entityType', 'entityId', 'entityName', 'action', 'text', 'changes']) {
          assert(k in entry, `changelog entry lacks field "${k}"`);
        }
        assert(typeof entry.at === 'number' && entry.at > 0, 'entry.at is numeric timestamp');
        assertEqual(entry.actorRole, 'master', 'actorRole=master');
        assert(entry.actorName && entry.actorName.length > 0, 'actorName present');
        assert(entry.entityType === 'char' || entry.entityType === 'character' || entry.entityType === 'pc', `entityType for PC, got ${entry.entityType}`);
        assertEqual(entry.entityId, 'c1', 'entityId=c1');
        assert(Array.isArray(entry.changes) && entry.changes.length > 0, 'changes[] present');
        const hpCh = entry.changes.find((c) => c.field === 'hpCur');
        assertEqual(hpCh.before, b1.hpCur, 'hpCur change.before');
        assertEqual(hpCh.after, newHp, 'hpCur change.after');
        assert(hpCh.label && hpCh.label.length > 0, 'hpCur change.label present');
        const notesCh = entry.changes.find((c) => c.field === 'notes');
        if (notesCh) {
          assertEqual(notesCh.before, b1.notes, 'notes change.before');
          assertEqual(notesCh.after, T, 'notes change.after');
        } else console.log('      note: notes change not present in the same entry (fields: ' + entry.changes.map((c) => c.field).join(',') + ')');
        console.log(`      entry: ${entry.text?.slice(0, 150)} | fields: ${entry.changes.map((c) => c.field).join(',')}`);
      });
    },
  },
  {
    id: 'CHLOG-02',
    name: 'Changelog игрока: видит изменения своего PC и общие room-записи, не видит чужие PC/скрытые изменения',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const t = await playerClient('torin');
      const T = 'QA-chlog-vis-' + nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const b1 = clone(charById(before, 'c1'));
        const b2 = clone(charById(before, 'c2'));
        const newHp2 = Math.max(1, b2.hpCur - 2);
        const mBefore = idSet(await clEntries(m.client, 500));
        const pBefore = idSet(await clEntries(p.client, 500));
        const tBefore = idSet(await clEntries(t.client, 500));
        const { r } = await putAs(m.client, before, (st) => {
          charById(st, 'c1').notes = T;
          charById(st, 'c2').hpCur = newHp2;
        });
        assertEqual(r.status, 200, 'master PUT status');
        const mFresh = freshOf(await clEntries(m.client, 500), mBefore);
        assert(mFresh.some((e) => e.entityId === 'c1' && (e.changes || []).some((c) => c.field === 'notes' && c.after === T)), 'master sees c1 notes entry');
        assert(mFresh.some((e) => e.entityId === 'c2' && (e.changes || []).some((c) => c.field === 'hpCur' && c.after === newHp2)), 'master sees c2 hp entry');
        const pFresh = freshOf(await clEntries(p.client, 500), pBefore);
        assert(pFresh.some((e) => e.entityId === 'c1' && (e.changes || []).some((c) => c.field === 'notes' && c.after === T)), 'player P sees own c1 notes entry');
        assert(!pFresh.some((e) => e.entityId === 'c2'), `player P must not see c2 changelog entries, got: ${JSON.stringify(pFresh.filter((e) => e.entityId === 'c2')).slice(0, 300)}`);
        assert(!pFresh.some((e) => JSON.stringify(e).includes(T) && e.entityId !== 'c1'), 'P must not see other markers');
        const tFresh = freshOf(await clEntries(t.client, 500), tBefore);
        assert(tFresh.some((e) => e.entityId === 'c2' && (e.changes || []).some((c) => c.field === 'hpCur' && c.after === newHp2)), 'torin (c2) sees own hp entry');
        assert(!tFresh.some((e) => e.entityId === 'c1'), 'torin must not see c1 notes entry');
        console.log(`      P new entries: ${pFresh.map((e) => `${e.entityType}:${e.entityId}`).join(', ')} | T new: ${tFresh.map((e) => `${e.entityType}:${e.entityId}`).join(', ')}`);
      });
    },
  },
  {
    id: 'CHLOG-03',
    name: 'Changelog limit: 1/5/0/отрицательный/огромный; сортировка от новых к старым; без 500',
    async fn() {
      const m = await demoClient('master');
      const all = await clEntries(m.client, 500);
      assert(all.length >= 2, 'precondition: at least 2 changelog entries exist');
      for (let i = 1; i < all.length; i++) {
        assert(all[i - 1].at >= all[i].at, `entries must be sorted by at desc (index ${i - 1}: ${all[i - 1].at} < ${all[i].at})`);
      }
      for (const lim of [1, 5]) {
        const e = await clEntries(m.client, lim);
        assertEqual(e.length, lim, `limit=${lim} returns exactly ${lim} entries (got ${e.length})`);
        assertEqual(String(e[0].id), String(all[0].id), `limit=${lim} first entry equals latest`);
      }
      for (const lim of [0, -3, 100000]) {
        const r = await m.client.changelog(ROOM, lim);
        assert(r.status < 500, `changelog limit=${lim}: no 5xx, got HTTP ${r.status}`);
        if (r.ok) assert(Array.isArray(r.data?.entries), `changelog limit=${lim}: entries[]`);
        if (r.ok) assert(r.data.entries.length <= 500, `changelog limit=${lim}: capped at <=500, got ${r.data.entries.length}`);
      }
      console.log(`      total entries=${all.length}; limit=1 → ${(await clEntries(m.client, 1)).length}, limit=5 → ${(await clEntries(m.client, 5)).length}`);
    },
  },
  {
    id: 'CHLOG-04',
    name: 'Changelog смены дня: мастер видит time/void/shop, игрок — room-запись о дне и свою пустоту, но не чужую',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const mBefore = idSet(await clEntries(m.client, 500));
        const pBefore = idSet(await clEntries(p.client, 500));
        const r = await m.client.post(`/api/rooms/${ROOM}/next-day`, { days: 1 });
        assertEqual(r.status, 200, `next-day: HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
        const mFresh = freshOf(await clEntries(m.client, 500), mBefore);
        assert(mFresh.some((e) => e.entityType === 'time' && (e.changes || []).some((c) => c.field === 'gameDay')), `master changelog should have time/gameDay entry, fresh: ${JSON.stringify(mFresh).slice(0, 400)}`);
        assert(mFresh.some((e) => e.entityType === 'void' && e.entityId === 'c1'), 'master changelog should have void entry for c1');
        const pFresh = freshOf(await clEntries(p.client, 500), pBefore);
        const timeEntry = pFresh.find((e) => e.entityType === 'time');
        assert(timeEntry, `player should see room-level day-change entry (fresh: ${JSON.stringify(pFresh).slice(0, 500)})`);
        assert((pFresh || []).every((e) => !(e.entityType === 'void' && e.entityId !== 'c1')), 'P must not see void entries of other PCs');
        assert(!pFresh.some((e) => e.entityType === 'void' && e.entityId === 'b1'), 'P must not see void entry of b1');
        if (before.void.ent?.c1) assert(pFresh.some((e) => e.entityType === 'void' && e.entityId === 'c1'), 'P should see own void change');
        console.log(`      master fresh: ${mFresh.map((e) => `${e.entityType}:${e.entityId}`).join(', ')} | P fresh: ${pFresh.map((e) => `${e.entityType}:${e.entityId}`).join(', ')}`);
      });
    },
  },

  // ---------------- LEVEL ----------------
  {
    id: 'LEVEL-01',
    name: 'Повышение уровня c1 мастером: level+1, hpMax/hpCur растут, prof по уровню, кости хитов, changelog, БД',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const b1 = clone(charById(before, 'c1'));
        const b2 = clone(charById(before, 'c2'));
        const beforeIds = idSet(await clEntries(m.client, 500));
        const r = await m.client.post(`/api/rooms/${ROOM}/level-up`, { characterId: 'c1' });
        assertEqual(r.status, 200, `level-up: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        assertEqual(r.data?.ok, true, 'level-up ok');
        assert(r.data?.state && typeof r.data?.version === 'number', 'level-up returns {state, version}');
        assert(r.data.version > snap.version, 'version grows after level-up');
        const after = (await readState(m.client)).state;
        const a1 = charById(after, 'c1');
        const newLevel = b1.level + 1;
        assertEqual(a1.level, newLevel, `c1.level must be ${newLevel}`);
        const gain = (a1.hpMax || 0) - (b1.hpMax || 0);
        assert(gain > 0, `c1.hpMax must grow, ${b1.hpMax} -> ${a1.hpMax}`);
        assert(a1.hpCur > b1.hpCur, `c1.hpCur must grow, ${b1.hpCur} -> ${a1.hpCur}`);
        assert(a1.hpCur <= a1.hpMax, 'hpCur <= hpMax');
        assert(a1.hpCur - b1.hpCur <= gain, `hpCur gain (${a1.hpCur - b1.hpCur}) must not exceed hpMax gain (${gain})`);
        const expectedProf = 2 + Math.floor((newLevel - 1) / 4);
        assertEqual(a1.prof, expectedProf, `prof for level ${newLevel} must be ${expectedProf}`);
        const hdChanged = a1.hitDice !== b1.hitDice || (a1.diemax || 0) === (b1.diemax || 0) + 1 || (a1.dicenow || 0) === (b1.dicenow || 0) + 1;
        assert(hdChanged, `hit dice must advance: hitDice ${b1.hitDice} -> ${a1.hitDice}, dicenow ${b1.dicenow} -> ${a1.dicenow}, diemax ${b1.diemax} -> ${a1.diemax}`);
        assertDeepEqual(charById(after, 'c2').level, b2.level, 'c2.level untouched');
        assertDeepEqual(charById(after, 'c2').hpMax, b2.hpMax, 'c2.hpMax untouched');
        const fresh = await readState(m.client);
        assertEqual(charById(fresh.state, 'c1').level, newLevel, 'level-up persisted');
        const freshLog = freshOf(await clEntries(m.client, 500), beforeIds);
        const entry = freshLog.find((e) => e.entityId === 'c1' && (e.changes || []).some((c) => c.field === 'level' && c.after === newLevel));
        assert(entry, `changelog should contain c1 level change to ${newLevel}, fresh: ${JSON.stringify(freshLog.slice(0, 3)).slice(0, 500)}`);
        console.log(`      c1: level ${b1.level}->${a1.level}, hp ${b1.hpCur}/${b1.hpMax}->${a1.hpCur}/${a1.hpMax}, prof ${b1.prof}->${a1.prof}, hitDice ${b1.hitDice}->${a1.hitDice}`);
      });
    },
  },
  {
    id: 'LEVEL-04',
    name: 'Два последовательных level-up c1: level+2, HP растёт дважды, prof по новому уровню, сохраняется',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const b1 = clone(charById(snap.state, 'c1'));
        let prev = b1;
        for (let n = 1; n <= 2; n++) {
          const r = await m.client.post(`/api/rooms/${ROOM}/level-up`, { characterId: 'c1' });
          assertEqual(r.status, 200, `level-up #${n}: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
          const cur = (await readState(m.client)).state;
          const c = charById(cur, 'c1');
          assertEqual(c.level, b1.level + n, `level after #${n}`);
          assert(c.hpMax > prev.hpMax, `hpMax grows on #${n} (${prev.hpMax} -> ${c.hpMax})`);
          prev = clone(c);
        }
        const fresh = await readState(m.client);
        const c1 = charById(fresh.state, 'c1');
        assertEqual(c1.level, b1.level + 2, 'final level persisted');
        assertEqual(c1.prof, 2 + Math.floor((c1.level - 1) / 4), 'final prof matches level');
        console.log(`      c1 after two level-ups: level ${c1.level}, hp ${c1.hpCur}/${c1.hpMax}, prof ${c1.prof}`);
      });
    },
  },

  // ---------------- NPC ----------------
  {
    id: 'NPC-01',
    name: 'generate-npc kind=npc: новый НПС в бестиарии (id/имя/статы/описания), сохраняется, скрыт от игрока',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const beforeIds = new Set((before.bestiary || []).map((b) => b.id));
        const r = await m.client.post(`/api/rooms/${ROOM}/generate-npc`, { kind: 'npc' });
        assertEqual(r.status, 200, `generate-npc: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        assertEqual(r.data?.ok, true, 'generate-npc ok');
        const npc = r.data?.npc;
        assert(npc && npc.id && npc.name, 'response npc has id and name', r.data?.npc);
        assert(!beforeIds.has(npc.id), `generated npc id ${npc.id} must be new`);
        assert(r.data?.state && typeof r.data?.version === 'number', 'generate-npc returns {state, version}');
        const after = (await readState(m.client)).state;
        assertEqual(after.bestiary.length, before.bestiary.length + 1, 'bestiary length +1');
        const inState = after.bestiary.find((b) => b.id === npc.id);
        assert(inState, 'npc present in state.bestiary');
        assert(inState.name && inState.name.length > 0, 'npc.name');
        assert(typeof inState.kind === 'string' && inState.kind.length > 0, 'npc.kind');
        assert(typeof inState.type === 'string' && inState.type.length > 0, 'npc.type');
        assert(inState.cr !== undefined && inState.cr !== null && String(inState.cr).length > 0, 'npc.cr');
        assert(Number(inState.hpMax) > 0, `npc.hpMax > 0, got ${inState.hpMax}`);
        assert(Number(inState.ac) > 0, `npc.ac > 0, got ${inState.ac}`);
        assert(typeof inState.publicDesc === 'string' && inState.publicDesc.length > 0, 'npc.publicDesc present');
        assert(typeof inState.fullDesc === 'string' && inState.fullDesc.length > 0, 'npc.fullDesc present (master)');
        assert(inState.portrait || inState.img, 'npc.portrait/img present');
        const fresh = await readState(m.client);
        assert(fresh.data?.state?.bestiary?.some((b) => b.id === npc.id), 'npc persisted');
        const pState = (await readState(p.client)).state;
        assert(!(pState.bestiary || []).some((b) => b.id === npc.id), 'generated npc must be hidden from player bestiary');
        assertNotIncludes(JSON.stringify(pState), npc.id, 'generated npc id must not leak to player state');
        console.log(`      npc: ${inState.id} | ${inState.name} | kind=${inState.kind} | type=${inState.type} | cr=${inState.cr} | hp=${inState.hpMax} | ac=${inState.ac}`);
      });
    },
  },
  {
    id: 'NPC-02',
    name: 'generate-npc kind=creature и без kind: добавляются уникальные существа; несколько вызовов подряд; БД',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const total = before.bestiary.length;
        const produced = [];
        for (const body of [{ kind: 'creature' }, {}, { kind: 'npc' }]) {
          const r = await m.client.post(`/api/rooms/${ROOM}/generate-npc`, body);
          assertEqual(r.status, 200, `generate-npc ${JSON.stringify(body)}: HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
          const npc = r.data?.npc;
          assert(npc && npc.id && npc.name, `npc for ${JSON.stringify(body)}`);
          produced.push(npc);
        }
        const ids = produced.map((n) => n.id);
        assertEqual(new Set(ids).size, ids.length, `generated npc ids must be unique: [${ids.join(', ')}]`);
        const after = (await readState(m.client)).state;
        assertEqual(after.bestiary.length, total + 3, 'bestiary grew by 3');
        for (const npc of produced) {
          assert(after.bestiary.some((b) => b.id === npc.id), `npc ${npc.id} persisted in state`);
        }
        const fresh = await readState(m.client);
        for (const npc of produced) assert(fresh.state.bestiary.some((b) => b.id === npc.id), `npc ${npc.id} persisted after fresh read`);
        console.log('      generated: ' + produced.map((n) => `${n.id}(${n.kind})`).join(', '));
      });
    },
  },
  {
    id: 'NPC-03',
    name: 'Генерация NPC пишет changelog (мастеру); игроку запись и NPC не видны; после reveal через фракцию — виден',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const beforeIds = idSet(await clEntries(m.client, 500));
        const pLogBefore = idSet(await clEntries(p.client, 500));
        const r = await m.client.post(`/api/rooms/${ROOM}/generate-npc`, { kind: 'npc' });
        assertEqual(r.status, 200, 'generate-npc');
        const npc = r.data.npc;
        const mFresh = freshOf(await clEntries(m.client, 500), beforeIds);
        assert(mFresh.some((e) => e.entityType === 'bestiary' && e.entityId === npc.id), `master changelog should record bestiary create for ${npc.id}; fresh: ${mFresh.map((e) => `${e.entityType}:${e.entityId}`).join(', ')}`);
        const pFresh = freshOf(await clEntries(p.client, 500), pLogBefore);
        assert(!pFresh.some((e) => e.entityId === npc.id || JSON.stringify(e).includes(npc.name)), 'player changelog must not reveal generated npc');
        // Reveal: add the generated NPC to a faction visible to c1 (f1 member open=true).
        const cur = await readState(m.client);
        const st = clone(cur.state);
        const f1 = st.factions.find((f) => f.id === 'f1');
        f1.members.push({ npc: npc.id, open: true, players: [] });
        const r2 = await m.client.putState(ROOM, st, cur.version);
        assertEqual(r2.status, 200, `master reveal generated npc via f1: HTTP ${r2.status} ${String(r2.text || '').slice(0, 200)}`);
        const pState = (await readState(p.client)).state;
        assert((pState.bestiary || []).some((b) => b.id === npc.id), 'revealed generated npc should be visible to P via f1');
        assert(!('fullDesc' in pState.bestiary.find((b) => b.id === npc.id)), 'revealed npc still has no fullDesc for player');
      });
    },
  },
  {
    id: 'NPC-04',
    name: 'Игрок не может генерировать NPC (повторно, с kind=creature), бестиарий не меняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async (snap) => {
        const beforeIds = snap.state.bestiary.map((b) => b.id).sort();
        for (const body of [{ kind: 'creature' }, {}]) {
          const r = await p.client.post(`/api/rooms/${ROOM}/generate-npc`, body);
          assertEqual(r.status, 403, `player generate-npc ${JSON.stringify(body)} must be 403, got HTTP ${r.status}`);
        }
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.bestiary.map((b) => b.id).sort(), beforeIds, 'bestiary unchanged');
      });
    },
  },

  // ---------------- EVENT ----------------
  {
    id: 'EVENT-01',
    name: 'event-draw road: событие из пула категории road, events.last обновлён, сохраняется',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const roadIds = (before.events.list || []).filter((e) => e.cat === 'road').map((e) => e.id);
        assert(roadIds.length > 0, 'seed has road events');
        const r = await m.client.post(`/api/rooms/${ROOM}/event-draw`, { categoryId: 'road' });
        assertEqual(r.status, 200, `event-draw road: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        assertEqual(r.data?.ok, true, 'event-draw ok');
        const ev = r.data?.event;
        assert(ev && ev.id, 'event-draw returns event with id', r.data);
        assert(roadIds.includes(ev.id), `event ${ev.id} must belong to road pool [${roadIds.join(', ')}]`);
        assert(r.data?.state && typeof r.data?.version === 'number', 'event-draw returns {state, version}');
        const after = (await readState(m.client)).state;
        assertEqual(lastEventId(after), ev.id, `events.last (evId/id) should be ${ev.id}, got ${JSON.stringify(after.events.last)?.slice(0, 120)}`);
        assertEqual(after.events.last.cat, 'road', 'events.last.cat=road');
        const fresh = await readState(m.client);
        assertEqual(lastEventId(fresh.state), ev.id, 'event-draw persisted (fresh read)');
        console.log(`      drawn: ${ev.id} "${ev.title}" cat=${ev.cat || '?'} last=${JSON.stringify(after.events.last)}`);
      });
    },
  },
  {
    id: 'EVENT-02',
    name: 'event-draw без категории (любое событие), town (только town), неизвестная категория — без 500 и без порчи state',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const allIds = (before.events.list || []).map((e) => e.id);
        const townIds = (before.events.list || []).filter((e) => e.cat === 'town').map((e) => e.id);
        const r1 = await m.client.post(`/api/rooms/${ROOM}/event-draw`, {});
        assertEqual(r1.status, 200, `event-draw without category: HTTP ${r1.status} ${String(r1.text || '').slice(0, 240)}`);
        assert(allIds.includes(r1.data?.event?.id), `no-category event ${r1.data?.event?.id} must be from full pool`);
        const r2 = await m.client.post(`/api/rooms/${ROOM}/event-draw`, { categoryId: 'town' });
        assertEqual(r2.status, 200, `event-draw town: HTTP ${r2.status}`);
        assert(townIds.includes(r2.data?.event?.id), `town event ${r2.data?.event?.id} must be from town pool [${townIds.join(', ')}]`);
        const beforeBad = (await readState(m.client)).state.events.last;
        const r3 = await m.client.post(`/api/rooms/${ROOM}/event-draw`, { categoryId: 'no-such-cat-' + nowTag() });
        assertNo5xx(r3, 'event-draw unknown category');
        if (r3.status >= 400) {
          const afterLast = (await readState(m.client)).state.events.last;
          assertDeepEqual(afterLast, beforeBad, 'rejected event-draw must not change events.last');
        } else {
          assert(r3.data?.event === null || r3.data?.event === undefined || allIds.includes(r3.data.event.id), 'unknown category event (if 200) must be null or from pool');
        }
        console.log(`      no-cat=${r1.data?.event?.id}, town=${r2.data?.event?.id}, unknown-cat=HTTP ${r3.status}`);
      });
    },
  },
  {
    id: 'EVENT-04',
    name: 'Несколько event-draw подряд: каждое из пула, events.last — последнее, сохраняется и версия растёт',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const allIds = (snap.state.events.list || []).map((e) => e.id);
        const drawn = [];
        let v = snap.version;
        for (let i = 0; i < 4; i++) {
          const r = await m.client.post(`/api/rooms/${ROOM}/event-draw`, { categoryId: 'barrow' });
          assertEqual(r.status, 200, `event-draw #${i}: HTTP ${r.status}`);
          assert(allIds.includes(r.data?.event?.id), `draw #${i} event from pool`);
          assert(r.data.version > v, `version grows on draw #${i} (${v} -> ${r.data.version})`);
          v = r.data.version;
          drawn.push(r.data.event.id);
        }
        const after = await readState(m.client);
        assertEqual(lastEventId(after.state), drawn[drawn.length - 1], `events.last = last drawn event (${drawn[drawn.length - 1]})`);
        assertEqual(after.state.events.list.length, snap.state.events.list.length, 'events pool length unchanged');
        console.log(`      barrow draws: ${drawn.join(', ')}`);
      });
    },
  },

  // ---------------- RESTOCK ----------------
  {
    id: 'RESTOCK-01',
    name: 'next-day {days:1}: gameDay+1, остатки=total во всех лавках, пассивная пустота PC (+perDay), changelog, БД',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const perDay = Number(before.void?.settings?.perDay) || 0;
        assert((before.shops || []).some((s) => (s.items || []).some((i) => Number(i.avail) < Number(i.total))), 'precondition: some shop item is out of full stock');
        const r = await m.client.post(`/api/rooms/${ROOM}/next-day`, { days: 1 });
        assertEqual(r.status, 200, `next-day: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        assertEqual(r.data?.ok, true, 'next-day ok');
        assertEqual(r.data?.gameDay, before.gameDay + 1, 'response gameDay = old+1');
        assert(r.data?.state && typeof r.data?.version === 'number', 'next-day returns state/version');
        const after = (await readState(m.client)).state;
        assertEqual(after.gameDay, before.gameDay + 1, 'state.gameDay = old+1');
        for (const shop of after.shops || []) {
          for (const it of shop.items || []) {
            assertEqual(it.avail, it.total, `shop ${shop.id} item ${it.id}: avail must be restored to total (${it.total}), got ${it.avail}`);
          }
        }
        // passive void for all PCs: +perDay to true and shown (cap 100); NPC b1 must not change
        for (const c of before.chars || []) {
          const oldE = before.void.ent?.[c.id] || { pct: 0, shownPct: 0 };
          const newE = after.void.ent?.[c.id];
          assert(newE, `void.ent entry for PC ${c.id} must exist after next-day`);
          assertEqual(newE.pct, Math.min(100, (oldE.pct || 0) + perDay), `void.ent.${c.id}.pct should grow by perDay (${perDay})`);
          assertEqual(newE.shownPct, Math.min(100, (oldE.shownPct ?? oldE.pct ?? 0) + perDay), `void.ent.${c.id}.shownPct should grow by perDay`);
        }
        if (before.void.ent?.b1) assertDeepEqual(after.void.ent.b1, before.void.ent.b1, 'NPC b1 void must not change from passive tick');
        assertDeepEqual(charById(after, 'c1').inventory, charById(before, 'c1').inventory, 'purchases/inventory preserved');
        assertDeepEqual(charById(after, 'c1').coins, charById(before, 'c1').coins, 'coins preserved');
        const fresh = await readState(m.client);
        assertEqual(fresh.state.gameDay, before.gameDay + 1, 'next-day persisted');
        console.log(`      gameDay ${before.gameDay}->${after.gameDay}; c1 void ${JSON.stringify(before.void.ent?.c1)} -> ${JSON.stringify(after.void.ent?.c1)}; perDay=${perDay}`);
      });
    },
  },
  {
    id: 'RESTOCK-02',
    name: 'next-day {days:3}: gameDay+3, пустота +perDay×3, остатки полные; days:0 не ломает состояние',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const perDay = Number(before.void?.settings?.perDay) || 0;
        const r = await m.client.post(`/api/rooms/${ROOM}/next-day`, { days: 3 });
        assertEqual(r.status, 200, `next-day days=3: HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
        const after = (await readState(m.client)).state;
        assertEqual(after.gameDay, before.gameDay + 3, 'gameDay +3');
        for (const c of before.chars || []) {
          const oldE = before.void.ent?.[c.id] || { pct: 0, shownPct: 0 };
          assertEqual(after.void.ent[c.id].pct, Math.min(100, (oldE.pct || 0) + perDay * 3), `void ${c.id}.pct +perDay*3`);
        }
        for (const shop of after.shops || []) for (const it of shop.items || []) assertEqual(it.avail, it.total, `stock restored (${shop.id}/${it.id})`);
        // days:0 → no changes (or harmless) without 500
        const r0 = await m.client.post(`/api/rooms/${ROOM}/next-day`, { days: 0 });
        assertNo5xx(r0, 'next-day days=0');
        const after0 = (await readState(m.client)).state;
        assert(after0.gameDay >= after.gameDay, 'days=0 must not decrease gameDay');
        console.log(`      gameDay ${before.gameDay}->${after.gameDay}; days=0 → HTTP ${r0.status}, gameDay=${after0.gameDay}`);
      });
    },
  },
  {
    id: 'RESTOCK-03',
    name: 'Авто-ресток по shopClock: просроченный lastRestockAt → GET state запускает тик (gameDay+, стоки=total, пустота+, changelog)',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const perDay = Number(before.void?.settings?.perDay) || 0;
        const intervalHours = Number(before.shopClock?.intervalHours) || 24;
        const intervalMs = intervalHours * 3600 * 1000;
        const now = Date.now();
        const cur = await readState(m.client);
        const st = clone(cur.state);
        st.shopClock = { ...(st.shopClock || {}), lastRestockAt: now - intervalMs - 60000, intervalHours, autoRestock: true };
        // Make sure at least one item is not full (so restock is observable).
        const shop0 = st.shops[0];
        const item0 = shop0.items[0];
        if (Number(item0.avail) >= Number(item0.total)) item0.avail = Math.max(0, Number(item0.total) - 1);
        const pr = await m.client.putState(ROOM, st, cur.version);
        assert(pr.status === 200 || pr.status === 409, `master PUT expired clock: HTTP ${pr.status} ${String(pr.text || '').slice(0, 240)}`);
        // GET state triggers RunTick. Poll briefly in case the tick is applied on the next read only.
        let after = (await readState(m.client)).state;
        for (let i = 0; i < 5 && after.gameDay <= before.gameDay; i++) {
          await new Promise((res) => setTimeout(res, 250));
          after = (await readState(m.client)).state;
        }
        assert(after.gameDay > before.gameDay, `auto-restock must advance gameDay (before ${before.gameDay}, after ${after.gameDay})`);
        const days = after.gameDay - before.gameDay;
        for (const shop of after.shops || []) for (const it of shop.items || []) assertEqual(it.avail, it.total, `auto-restock: ${shop.id}/${it.id} avail=total`);
        for (const c of before.chars || []) {
          const oldE = before.void.ent?.[c.id] || { pct: 0, shownPct: 0 };
          assertEqual(after.void.ent[c.id].pct, Math.min(100, (oldE.pct || 0) + perDay * days), `auto-restock: void ${c.id}.pct +perDay*days`);
        }
        assert(after.shopClock.lastRestockAt > before.shopClock.lastRestockAt, 'shopClock.lastRestockAt advanced');
        const freshLog = await clEntries(m.client, 60);
        assert(freshLog.some((e) => e.entityType === 'time') || freshLog.some((e) => e.entityType === 'shop'), 'auto-restock should write changelog entries');
        console.log(`      auto-restock: gameDay ${before.gameDay}->${after.gameDay} (+${days}), lastRestockAt ${before.shopClock.lastRestockAt}->${after.shopClock.lastRestockAt}`);
      });
    },
  },
  {
    id: 'RESTOCK-04',
    name: 'randomize-shop t1: avail в 0..total, id/имена/цены/total сохранены, другие лавки не тронуты, повторы и БД',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const validate = (state, label) => {
          for (const sid of ['t1', 't2', 't3', 't4']) {
            const bs = shopById(before, sid);
            const as = shopById(state, sid);
            assert(as, `${label}: shop ${sid} present`);
            for (const bi of bs.items || []) {
              const ai = itemById(as, bi.id);
              assert(ai, `${label}: item ${sid}/${bi.id} present`);
              assertEqual(ai.name, bi.name, `${label}: ${sid}/${bi.id}.name preserved`);
              assertEqual(ai.price, bi.price, `${label}: ${sid}/${bi.id}.price preserved`);
              assertEqual(ai.total, bi.total, `${label}: ${sid}/${bi.id}.total preserved`);
              assert(Number.isInteger(Number(ai.avail)), `${label}: ${sid}/${bi.id}.avail integer, got ${ai.avail}`);
              assert(Number(ai.avail) >= 0 && Number(ai.avail) <= Number(ai.total), `${label}: ${sid}/${bi.id}.avail ${ai.avail} in 0..${bi.total}`);
            }
            assertEqual((as.items || []).length, (bs.items || []).length, `${label}: ${sid} item count preserved`);
          }
        };
        const beforeStock = ['t2', 't3', 't4'].map((sid) => shopById(before, sid).items.map((i) => i.avail));
        let v = snap.version;
        for (let i = 0; i < 5; i++) {
          const r = await m.client.post(`/api/rooms/${ROOM}/randomize-shop`, { shopId: 't1' });
          assertEqual(r.status, 200, `randomize #${i}: HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
          assert(r.data?.ok === true && r.data?.state, `randomize #${i} returns {ok, state}`);
          assert(r.data.version > v, `randomize #${i} version grows (${v} -> ${r.data.version})`);
          v = r.data.version;
          validate(r.data.state, `response #${i}`);
        }
        const after = (await readState(m.client)).state;
        validate(after, 'persisted');
        assertDeepEqual(['t2', 't3', 't4'].map((sid) => shopById(after, sid).items.map((i) => i.avail)), beforeStock, 'other shops unchanged by randomize-shop t1');
        // randomize only t2 → t1/t3/t4 untouched
        const cur = await readState(m.client);
        const beforeT2 = ['t1', 't3', 't4'].map((sid) => shopById(cur.state, sid).items.map((i) => i.avail));
        const r2 = await m.client.post(`/api/rooms/${ROOM}/randomize-shop`, { shopId: 't2' });
        assertEqual(r2.status, 200, 'randomize t2 status');
        const after2 = (await readState(m.client)).state;
        validate(after2, 'after t2');
        assertDeepEqual(['t1', 't3', 't4'].map((sid) => shopById(after2, sid).items.map((i) => i.avail)), beforeT2, 'randomize t2 must not touch other shops');
        // no shopId → 4xx or no-op/randomize valid; never 500
        const r3 = await m.client.post(`/api/rooms/${ROOM}/randomize-shop`, {});
        assertNo5xx(r3, 'randomize-shop without shopId');
        const after3 = (await readState(m.client)).state;
        validate(after3, 'after no-shopId');
        console.log(`      t1 randomized 5x; t2 randomized; no-shopId → HTTP ${r3.status}; t1 stock now: ${shopById(after3, 't1').items.map((i) => `${i.id}=${i.avail}/${i.total}`).join(', ')}`);
      });
    },
  },

  // ---------------- VOID ----------------
  {
    id: 'VOID-01',
    name: 'Пустота: игрок видит только свой PC и показанное значение; мастер — истинные pct (c1 10/9, c3 35/28)',
    async fn() {
      const m = await demoClient('master');
      const master = (await readState(m.client)).state;
      const all = await allPlayerStates();
      const mEnt = master.void?.ent || {};
      assert(mEnt.c1, 'master sees void.ent.c1');
      assert(mEnt.c1.pct !== mEnt.c1.shownPct, 'precondition: true pct differs from shownPct for c1');
      const pEnt = all.player.state.void?.ent || {};
      assertDeepEqual(Object.keys(pEnt), ['c1'], 'P void.ent keys = [c1]');
      assertEqual(pEnt.c1.pct, mEnt.c1.shownPct, 'P sees shownPct as pct for c1');
      assertNotEqual(pEnt.c1.pct, mEnt.c1.pct, 'P must not see true pct for c1');
      assertEqual(all.liel.state.void.ent?.c3?.pct, mEnt.c3.shownPct, 'L sees shownPct for c3');
      assertNotEqual(all.liel.state.void.ent?.c3?.pct, mEnt.c3.pct, 'L must not see true pct for c3');
      // T may only receive its own entry (c2); if the master's void.ent has no c2 record, T's void.ent must be empty.
      const tKeys = Object.keys(all.torin.state.void?.ent || {});
      assert(tKeys.every((k) => k === 'c2'), `T must not receive other PCs' void entries, got [${tKeys.join(', ')}]`);
      if (!mEnt.c2) assertEqual(tKeys.length, 0, `T (no c2 entry in master void.ent) must get empty void.ent, got [${tKeys.join(', ')}]`);
      else assertEqual(all.torin.state.void.ent.c2.pct, mEnt.c2.shownPct, 'T sees shownPct for c2');
      assert(!all.player.state.void.ent.c3, 'P must not receive c3 void entry');
      assert(!all.player.state.void.ent.b1, 'player must not receive b1 (NPC) void entry');
      assertNotEqual(mEnt.c1.pct, pEnt.c1.pct, 'master value differs from player view');
      console.log(`      master void.ent: c1=${JSON.stringify(mEnt.c1)} c3=${JSON.stringify(mEnt.c3)} b1=${JSON.stringify(mEnt.b1)} | P=${JSON.stringify(pEnt)} L=${JSON.stringify(all.liel.state.void.ent)}`);
    },
  },
  {
    id: 'VOID-02',
    name: 'Чужой castLog (c3) от P игнорируется; pct c3/своего не меняется; processedCasts не пополняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const foreignId = 'qa-foreign-cast-' + T;
        const { r } = await playerPutState(p.client, (st) => {
          st.void = st.void || {};
          st.void.castLog = st.void.castLog || [];
          st.void.castLog.push({ id: foreignId, charId: 'c3', spell: 'QA-чужой-каст-' + T, lvl: 1, at: Date.now() });
        });
        assertEqual(r.status, 200, `player PUT foreign cast: HTTP ${r.status} ${String(r.text || '').slice(0, 240)}`);
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.void.ent, before.void.ent, 'void.ent must not change from foreign castLog');
        assert(!(after.void.castLog || []).some((e) => e.id === foreignId), 'foreign cast entry must not be added');
        assert(!(after.void.processedCasts || []).includes(foreignId), 'foreign cast must not be processed');
        console.log('      foreign cast c3 ignored; void.ent unchanged');
      });
    },
  },
  {
    id: 'VOID-03',
    name: 'Первый каст c1: pct и shownPct +castBase, processedCasts/castLog, changelog (master true + player shown), видно игроку',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = nowTag();
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const base = Number(before.void?.settings?.castBase) || 2;
        const b = clone(before.void.ent.c1);
        const castId = 'qa-cast1-' + T;
        const spell = 'QA-заклинание-1-' + T;
        const mBefore = idSet(await clEntries(m.client, 500));
        const pBefore = idSet(await clEntries(p.client, 500));
        const { r } = await playerPutState(p.client, (st) => {
          st.void = st.void || {};
          st.void.castLog = st.void.castLog || [];
          st.void.castLog.push({ id: castId, charId: 'c1', spell, lvl: 1, at: Date.now() });
        });
        assertEqual(r.status, 200, `player PUT cast: HTTP ${r.status} ${String(r.text || '').slice(0, 260)}`);
        const after = (await readState(m.client)).state;
        const a = after.void.ent.c1;
        assertEqual(a.pct, Math.min(100, b.pct + base), `true pct should grow by castBase ${base} (${b.pct} -> ${a.pct})`);
        assertEqual(a.shownPct, Math.min(100, b.shownPct + base), `shownPct should grow by castBase ${base} (${b.shownPct} -> ${a.shownPct})`);
        assert((after.void.processedCasts || []).includes(castId), 'processedCasts includes cast id');
        const entry = (after.void.castLog || []).find((e) => e.id === castId);
        assert(entry, 'castLog includes new entry');
        assertEqual(entry.charId, 'c1', 'castLog entry charId=c1');
        const pState = (await readState(p.client)).state;
        assertEqual(pState.void.ent.c1.pct, a.shownPct, 'player sees updated shown value');
        assert((pState.void.castLog || []).some((e) => e.id === castId), 'player sees own castLog entry');
        const mFresh = freshOf(await clEntries(m.client, 500), mBefore);
        const pFresh = freshOf(await clEntries(p.client, 500), pBefore);
        assert(mFresh.some((e) => e.entityType === 'void' && e.entityId === 'c1'), 'master changelog has void entry for c1');
        assert(pFresh.some((e) => e.entityType === 'void' && e.entityId === 'c1'), 'player changelog has void entry for c1');
        assert(!pFresh.some((e) => e.entityType === 'void' && e.entityId !== 'c1'), 'player changelog has no other PCs void entries');
        console.log(`      cast "${spell}": c1 ${b.pct}/${b.shownPct} -> ${a.pct}/${a.shownPct} (base ${base})`);
      });
    },
  },
  {
    id: 'VOID-04',
    name: 'Повторный каст того же заклинания: эскалация (2-й +castBase+escalation), повторная отправка castId идемпотентна',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = nowTag();
      await withSnapshot(m, async (snap) => {
        const st0 = await readState(m.client);
        const base = Number(st0.state.void?.settings?.castBase) || 2;
        const esc = Number(st0.state.void?.settings?.escalation) || 2;
        const start = clone(st0.state.void.ent.c1);
        const spell = 'QA-повтор-' + T;
        const id1 = 'qa-rep-1-' + T;
        const id2 = 'qa-rep-2-' + T;
        const cast = async (id) => {
          const { r } = await playerPutState(p.client, (st) => {
            st.void = st.void || {};
            st.void.castLog = st.void.castLog || [];
            st.void.castLog.push({ id, charId: 'c1', spell, lvl: 2, at: Date.now() });
          });
          assertEqual(r.status, 200, `player PUT cast ${id}: HTTP ${r.status} ${String(r.text || '').slice(0, 260)}`);
          return (await readState(m.client)).state.void.ent.c1;
        };
        const e1 = await cast(id1);
        assertEqual(e1.pct, Math.min(100, start.pct + base), `1st cast: +${base} (${start.pct} -> ${e1.pct})`);
        const e2 = await cast(id2);
        const expected2 = Math.min(100, e1.pct + base + esc);
        assertEqual(e2.pct, expected2, `2nd same-spell cast: expected +${base + esc} (${e1.pct} -> e2 ${e2.pct})`);
        assertEqual(e2.shownPct, Math.min(100, e1.shownPct + base + esc), `2nd cast shown +${base + esc}`);
        // Re-sending an already processed cast id must not add anything.
        const e3 = await cast(id1);
        assertDeepEqual(e3, e2, 're-sent processed cast id must be idempotent (no extra void gain)');
        const after = (await readState(m.client)).state;
        const proc = after.void.processedCasts || [];
        assertEqual(proc.filter((x) => x === id1).length, 1, 'processedCasts contains id1 once');
        assert(proc.includes(id2), 'processedCasts contains id2');
        console.log(`      c1 void ${start.pct}/${start.shownPct} -> after1 ${e1.pct}/${e1.shownPct} (+${base}) -> after2 ${e2.pct}/${e2.shownPct} (+${base + esc}) -> resend id1 unchanged`);
      });
    },
  },
  {
    id: 'VOID-05',
    name: 'Другое заклинание — без эскалации; другой PC (c2) кастует независимо, c1 не меняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const t = await playerClient('torin');
      const T = nowTag();
      await withSnapshot(m, async (snap) => {
        const base = Number(snap.state.void?.settings?.castBase) || 2;
        const esc = Number(snap.state.void?.settings?.escalation) || 2;
        const spellA = 'QA-эскалация-A-' + T;
        const spellB = 'QA-эскалация-B-' + T;
        const start1 = clone(snap.state.void.ent.c1 || { pct: 0, shownPct: 0 });
        const cast = async (client, id, spell, lvl = 1) => {
          const { r } = await playerPutState(client, (st) => {
            st.void = st.void || {};
            st.void.castLog = st.void.castLog || [];
            st.void.castLog.push({ id, charId: st.session?.charId || st.session?.characterId || '', spell, lvl, at: Date.now() });
          });
          return r;
        };
        // P casts A then B; player state.session has charId and we must make sure castLog charId belongs to own PC.
        const putCast = async (client, id, spell) => {
          const cur = await readState(client);
          const ownId = cur.data?.charId || cur.state.session?.charId;
          const st = clone(cur.state);
          st.void = st.void || {};
          st.void.castLog = st.void.castLog || [];
          st.void.castLog.push({ id, charId: ownId, spell, lvl: 1, at: Date.now() });
          const r = await client.putState(ROOM, st, cur.version);
          assertEqual(r.status, 200, `cast ${spell}: HTTP ${r.status} ${String(r.text || '').slice(0, 200)}`);
          return (await readState(m.client)).state;
        };
        const s1 = await putCast(p.client, 'qa-a1-' + T, spellA);
        assertEqual(s1.void.ent.c1.pct, Math.min(100, (start1.pct || 0) + base), 'A 1st cast +base');
        const s2 = await putCast(p.client, 'qa-b1-' + T, spellB);
        assertEqual(s2.void.ent.c1.pct, Math.min(100, s1.void.ent.c1.pct + base), 'B first cast only +base (no escalation from A)');
        const s3 = await putCast(t.client, 'qa-torin-a1-' + T, spellA);
        const oldC2 = snap.state.void.ent?.c2 || { pct: 0, shownPct: 0 };
        assertEqual(s3.void.ent.c2.pct, Math.min(100, (oldC2.pct || 0) + base), 'torin casting A grows c2 by base (independent counter)');
        assertEqual(s3.void.ent.c1.pct, s2.void.ent.c1.pct, 'c1 unchanged when torin casts');
        // P repeats A: escalation for c1+A is based on c1's own previous casts (1 prior) → +base+esc
        const s4 = await putCast(p.client, 'qa-a2-' + T, spellA);
        assertEqual(s4.void.ent.c1.pct, Math.min(100, s3.void.ent.c1.pct + base + esc), 'c1 second A cast escalates (+base+esc)');
        console.log(`      c1: ${start1.pct} -> A ${s1.void.ent.c1.pct} -> B ${s2.void.ent.c1.pct} -> ... -> A2 ${s4.void.ent.c1.pct}; c2 after torin A=${s3.void.ent.c2.pct} (base ${base}, esc ${esc})`);
      });
    },
  },

  // ---------------- COMBAT ----------------
  {
    id: 'COMBAT-01',
    name: 'Бой: игрок в свой ход перемещает свою фишку k5; x/y/moveUsed приняты, сохраняются, свежее чтение',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async () => {
        await setTurnTo(m, 'k5');
        const cur = await readState(p.client);
        const pState = cur.state;
        const tok = pState.combat.tokens.find((t) => t.id === 'k5');
        assert(tok && tok.ref === 'char:c1', 'k5 token is player c1');
        const n = freeNeighbor(pState, tok);
        assert(n, 'precondition: k5 has a free adjacent cell');
        tok.x = n.x;
        tok.y = n.y;
        tok.moveUsed = (Number(tok.moveUsed) || 0) + n.cost;
        const r = await p.client.putState(ROOM, pState, cur.version);
        assertEqual(r.status, 200, `player move k5 to (${n.x},${n.y}): HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        const after = (await readState(m.client)).state;
        const aTok = after.combat.tokens.find((t) => t.id === 'k5');
        assertEqual(aTok.x, n.x, 'k5.x persisted');
        assertEqual(aTok.y, n.y, 'k5.y persisted');
        assertEqual(aTok.moveUsed, n.cost, `k5.moveUsed should equal ${n.cost}`);
        const fresh = await readState(p.client);
        const fTok = fresh.state.combat.tokens.find((t) => t.id === 'k5');
        assertEqual(fTok.x, n.x, 'fresh player read sees new x');
        assertEqual(fTok.y, n.y, 'fresh player read sees new y');
        console.log(`      k5 moved (${tok.x},${tok.y}) -> (${n.x},${n.y}), moveUsed=${aTok.moveUsed}`);
      });
    },
  },
  {
    id: 'COMBAT-02',
    name: 'Недопустимые перемещения игроком: чужая фишка, стена, занятая клетка, превышение скорости, выход за карту → 4xx, state не меняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async () => {
        await setTurnTo(m, 'k5');
        const before = (await readState(m.client)).state;
        const b5 = before.combat.tokens.find((t) => t.id === 'k5');
        const b3 = before.combat.tokens.find((t) => t.id === 'k3');
        const b7 = before.combat.tokens.find((t) => t.id === 'k7');
        const results = [];
        const attempt = async (label, mutate) => {
          const cur = await readState(p.client);
          mutate(cur.state);
          const r = await p.client.putState(ROOM, cur.state, cur.version);
          assert4xx(r, `illegal move: ${label}`);
          results.push(`${label}:${r.status}`);
        };
        // (a) move a foreign token (torin k3)
        await attempt('foreign k3', (st) => {
          const k3 = st.combat.tokens.find((t) => t.id === 'k3');
          const cell = freeNeighbor(st, k3);
          assert(cell, 'free neighbour for k3 exists');
          k3.x = cell.x;
          k3.y = cell.y;
          k3.moveUsed = (Number(k3.moveUsed) || 0) + cell.cost;
        });
        // (b) move own token into a wall cell (0,0 is '#')
        await attempt('wall (0,0)', (st) => {
          const k5 = st.combat.tokens.find((t) => t.id === 'k5');
          k5.x = 0;
          k5.y = 0;
          k5.moveUsed = (Number(k5.moveUsed) || 0) + 5;
        });
        // (c) move own token onto an occupied cell (k7)
        await attempt('occupied k7 cell', (st) => {
          const k5 = st.combat.tokens.find((t) => t.id === 'k5');
          const k7 = st.combat.tokens.find((t) => t.id === 'k7');
          k5.x = k7.x;
          k5.y = k7.y;
          k5.moveUsed = (Number(k5.moveUsed) || 0) + 5;
        });
        // (d) exceed speed
        await attempt('beyond speed', (st) => {
          const k5 = st.combat.tokens.find((t) => t.id === 'k5');
          const far = freeFarCell(st, k5);
          assert(far, 'free far cell exists');
          k5.x = far.x;
          k5.y = far.y;
          k5.moveUsed = (Number(k5.moveUsed) || 0) + far.cost;
        });
        // (e) out of map
        await attempt('out of map', (st) => {
          const k5 = st.combat.tokens.find((t) => t.id === 'k5');
          k5.x = -1;
          k5.y = 6;
          k5.moveUsed = (Number(k5.moveUsed) || 0) + 5;
        });
        const after = (await readState(m.client)).state;
        assertDeepEqual(
          after.combat.tokens.map((t) => [t.id, t.x, t.y, t.moveUsed]),
          before.combat.tokens.map((t) => [t.id, t.x, t.y, t.moveUsed]),
          'no token may move after illegal attempts',
        );
        assertEqual(after.combat.tokens.find((t) => t.id === 'k3').x, b3.x, 'foreign k3 not moved');
        assertEqual(after.combat.tokens.find((t) => t.id === 'k5').x, b5.x, 'own k5 not moved');
        console.log('      rejected: ' + results.join(', '));
      });
    },
  },
  {
    id: 'COMBAT-03',
    name: 'Бой: вне своего хода действие игрока отклоняется; после передачи хода мастером — принимается',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async () => {
        const st0 = (await readState(m.client)).state;
        const order = st0.combat.order;
        const other = order.find((id) => {
          const t = st0.combat.tokens.find((x) => x.id === id);
          return id !== 'k5' && t && t.hp > 0;
        });
        assert(other, 'there is a non-k5 alive token');
        if (order[st0.combat.turnIndex] === 'k5') {
          await setTurnTo(m, other);
        }
        const before = (await readState(m.client)).state;
        assertNotEqual(before.combat.order[before.combat.turnIndex], 'k5', 'precondition: not k5 turn');
        const moveOwn = (st) => {
          const k5 = st.combat.tokens.find((t) => t.id === 'k5');
          const cell = freeNeighbor(st, k5);
          assert(cell, 'free neighbour for k5 exists');
          k5.x = cell.x;
          k5.y = cell.y;
          k5.moveUsed = (Number(k5.moveUsed) || 0) + cell.cost;
          return cell;
        };
        const cur1 = await readState(p.client);
        moveOwn(cur1.state);
        const r1 = await p.client.putState(ROOM, cur1.state, cur1.version);
        assert4xx(r1, 'move k5 out of turn');
        const after1 = (await readState(m.client)).state;
        assertEqual(after1.combat.tokens.find((t) => t.id === 'k5').x, before.combat.tokens.find((t) => t.id === 'k5').x, 'out-of-turn move must not change k5.x');
        await setTurnTo(m, 'k5');
        const cur2 = await readState(p.client);
        const cell = moveOwn(cur2.state);
        const r2 = await p.client.putState(ROOM, cur2.state, cur2.version);
        assertEqual(r2.status, 200, `move k5 on own turn: HTTP ${r2.status} ${String(r2.text || '').slice(0, 260)}`);
        const after2 = (await readState(m.client)).state;
        assertEqual(after2.combat.tokens.find((t) => t.id === 'k5').x, cell.x, 'on-turn move applied');
        console.log(`      out-of-turn → HTTP ${r1.status}; after turn transfer → 200, k5 at (${cell.x},${cell.y})`);
      });
    },
  },
  {
    id: 'COMBAT-04',
    name: 'Бой: атака игрока — HP врага уменьшается, act.a=true, запись в combat.log, сохраняется после reload',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = 'QA-атака-' + nowTag();
      await withSnapshot(m, async () => {
        await setTurnTo(m, 'k5');
        const before = (await readState(m.client)).state;
        const cur = await readState(p.client);
        const pState = cur.state;
        const k5 = pState.combat.tokens.find((t) => t.id === 'k5');
        const target = pState.combat.tokens.find((t) => t.id !== 'k5' && t.hp > 0 && (t.side === 'foe' || String(t.ref).startsWith('best:')));
        assert(target, 'precondition: alive foe token');
        const targetB = before.combat.tokens.find((t) => t.id === target.id);
        const dmg = Math.min(7, Math.max(1, Number(target.hp) || 1));
        target.hp = Math.max(0, Number(target.hp) - dmg);
        k5.act = k5.act || {};
        k5.act.a = true;
        pState.combat.log = pState.combat.log || [];
        pState.combat.log.push({ t: `${T}: ${k5.name} → ${target.name}, ${dmg} урона`, c: 'lg-hit' });
        const r = await p.client.putState(ROOM, pState, cur.version);
        assertEqual(r.status, 200, `player attack: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        const after = (await readState(m.client)).state;
        const aTarget = after.combat.tokens.find((t) => t.id === target.id);
        const aK5 = after.combat.tokens.find((t) => t.id === 'k5');
        assertEqual(aTarget.hp, targetB.hp - dmg, `target ${target.id}.hp must drop by ${dmg}: ${targetB.hp} -> ${aTarget.hp}`);
        assertEqual(aTarget.x, targetB.x, 'target position unchanged by attack');
        assertEqual(aK5.act?.a, true, 'attacker act.a must be true');
        assert((after.combat.log || []).some((l) => String(l.t || '').includes(T)), 'combat.log must include attack entry');
        const fresh = await readState(p.client);
        assertEqual(fresh.state.combat.tokens.find((t) => t.id === target.id).hp, aTarget.hp, 'attack HP persisted for player (fresh read)');
        console.log(`      ${k5.name} → ${aTarget.name}: ${targetB.hp} -> ${aTarget.hp} hp (${dmg} dmg); act.a=true; log entry added`);
      });
    },
  },
  {
    id: 'COMBAT-05',
    name: 'Бой: «конец хода» игроком — turnIndex переходит к следующему живому, его act/moveUsed сброшены, round при витке, лог; сохраняется',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const T = 'QA-конец-хода-' + nowTag();
      await withSnapshot(m, async () => {
        await setTurnTo(m, 'k5');
        const before = (await readState(m.client)).state;
        const cur = await readState(p.client);
        const c = cur.state.combat;
        const oldIdx = c.turnIndex;
        assertEqual(c.order[oldIdx], 'k5', 'precondition: current turn is k5');
        let nextIdx = -1;
        let wrapped = false;
        for (let step = 1; step <= c.order.length; step++) {
          const ni = (oldIdx + step) % c.order.length;
          const t = c.tokens.find((x) => x.id === c.order[ni]);
          if (t && t.hp > 0) {
            nextIdx = ni;
            wrapped = oldIdx + step >= c.order.length;
            break;
          }
        }
        assert(nextIdx >= 0, 'next alive token found');
        const nextTok = c.tokens.find((x) => x.id === c.order[nextIdx]);
        nextTok.act = { a: false, b: false, r: false };
        nextTok.moveUsed = 0;
        c.turnIndex = nextIdx;
        if (wrapped) c.round = (Number(c.round) || 1) + 1;
        c.log = c.log || [];
        c.log.push({ t: `${T}: ход передан → ${nextTok.name}`, c: 'lg-turn' });
        const r = await p.client.putState(ROOM, cur.state, cur.version);
        assertEqual(r.status, 200, `player end turn: HTTP ${r.status} ${String(r.text || '').slice(0, 300)}`);
        const after = (await readState(m.client)).state;
        const ac = after.combat;
        assertEqual(ac.turnIndex, nextIdx, `turnIndex must be ${nextIdx}`);
        assertEqual(ac.order[ac.turnIndex], nextTok.id, `current token must be ${nextTok.id}`);
        assertEqual(ac.round, before.combat.round + (wrapped ? 1 : 0), `round should be ${before.combat.round + (wrapped ? 1 : 0)}`);
        const aNext = ac.tokens.find((t) => t.id === nextTok.id);
        assertEqual(aNext.moveUsed, 0, 'next token moveUsed reset');
        assert(aNext.act && !aNext.act.a && !aNext.act.b && !aNext.act.r, `next token act reset, got ${JSON.stringify(aNext.act)}`);
        assert((ac.log || []).some((l) => String(l.t || '').includes(T)), 'combat.log has end-turn entry');
        console.log(`      turn k5 → ${nextTok.id} (${nextTok.name}), turnIndex ${oldIdx} -> ${nextIdx}, round ${before.combat.round} -> ${ac.round}${wrapped ? ' (wrapped)' : ''}`);
      });
    },
  },
  {
    id: 'COMBAT-06',
    name: 'HP боя и листа: мастер меняет HP токена → hpCur PC синхронизируется; меняет hpCur → HP токена; сохраняется, changelog',
    async fn() {
      const m = await demoClient('master');
      await withSnapshot(m, async (snap) => {
        const before = snap.state;
        const bTok = before.combat.tokens.find((t) => t.id === 'k7');
        const bChar = charById(before, 'c4');
        assert(bTok && bTok.ref === 'char:c4', 'k7 token ↔ c4');
        assert(bTok.hp > 5, `precondition: k7.hp (${bTok.hp}) > 5`);
        const mBefore = idSet(await clEntries(m.client, 500));
        // 1) token HP changes → char hpCur follows
        const cur1 = await readState(m.client);
        const st1 = clone(cur1.state);
        st1.combat.tokens.find((t) => t.id === 'k7').hp = 5;
        st1.combat.log = st1.combat.log || [];
        st1.combat.log.push({ t: 'QA: мастер наносит урон Освальду (тест синхронизации)', c: 'lg-dmg' });
        const r1 = await m.client.putState(ROOM, st1, cur1.version);
        assertEqual(r1.status, 200, `master PUT token hp: HTTP ${r1.status} ${String(r1.text || '').slice(0, 240)}`);
        let after = (await readState(m.client)).state;
        assertEqual(after.combat.tokens.find((t) => t.id === 'k7').hp, 5, 'k7.hp=5 persisted');
        assertEqual(charById(after, 'c4').hpCur, 5, 'c4.hpCur synced from token hp (41 -> 5)');
        // 2) char hpCur changes → token HP follows
        const cur2 = await readState(m.client);
        const st2 = clone(cur2.state);
        charById(st2, 'c4').hpCur = 10;
        const r2 = await m.client.putState(ROOM, st2, cur2.version);
        assertEqual(r2.status, 200, `master PUT char hpCur: HTTP ${r2.status} ${String(r2.text || '').slice(0, 240)}`);
        after = (await readState(m.client)).state;
        assertEqual(charById(after, 'c4').hpCur, 10, 'c4.hpCur=10 persisted');
        assertEqual(after.combat.tokens.find((t) => t.id === 'k7').hp, 10, 'k7.hp synced from c4.hpCur (5 -> 10)');
        // 3) foe token HP change persists
        const cur3 = await readState(m.client);
        const st3 = clone(cur3.state);
        st3.combat.tokens.find((t) => t.id === 'k2').hp = 100;
        const r3 = await m.client.putState(ROOM, st3, cur3.version);
        assertEqual(r3.status, 200, 'master PUT foe hp');
        after = (await readState(m.client)).state;
        assertEqual(after.combat.tokens.find((t) => t.id === 'k2').hp, 100, 'foe k2.hp=100 persisted');
        assert(charById(after, 'c4').hpCur !== bChar.hpCur, 'c4 hp actually changed');
        const freshLog = freshOf(await clEntries(m.client, 500), mBefore);
        assert(freshLog.some((e) => e.entityType === 'char' && e.entityId === 'c4' && (e.changes || []).some((c) => c.field === 'hpCur')), 'changelog records c4 hpCur change');
        console.log(`      k7.hp=5 → c4.hpCur=5; c4.hpCur=10 → k7.hp=10; k2.hp=100; changelog char c4 hpCur recorded`);
      });
    },
  },
  {
    id: 'COMBAT-07',
    name: 'Защиты бойцов доходят игроку в combat/бестиарии (resist/immune/vulnerable/flat) без искажений',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      const master = (await readState(m.client)).state;
      const ps = (await readState(p.client)).state;
      const checks = [
        ['k2', (d) => (d.resist || []).includes('некротика') && (d.immune || []).includes('яд') && (d.vulnerable || []).includes('излучение')],
        ['k7', (d) => (d.resist || []).includes('некротика') && (d.vulnerable || []).includes('огонь') && Number(d.flat) === 1],
        ['k3', (d) => (d.resist || []).includes('яд')],
        ['k1', (d) => (d.immune || []).includes('яд') && (d.vulnerable || []).includes('некротика')],
        ['k4', (d) => (d.immune || []).includes('яд') && (d.vulnerable || []).includes('дробящий')],
      ];
      for (const [tid, ok] of checks) {
        const mt = master.combat.tokens.find((t) => t.id === tid);
        const pt = ps.combat.tokens.find((t) => t.id === tid);
        assert(mt && pt, `token ${tid} present for master & player`);
        assertDeepEqual(pt.defenses, mt.defenses, `player combat token ${tid} (${pt.name}) defenses equal master's`);
        assert(pt.defenses && ok(pt.defenses), `defenses of ${tid} (${pt.name}) must contain expected types, got ${JSON.stringify(pt.defenses)}`);
      }
      const pBest = (ps.bestiary || []).find((b) => b.id === 'b1');
      const mBest = bestById(master, 'b1');
      assert(pBest, 'b1 (combat participant) in player bestiary');
      assertDeepEqual(pBest.defenses, mBest.defenses, 'player bestiary b1 defenses equal master');
      assert((pBest.attacks || []).length > 0, 'combat participant b1 has attacks for player (needed for battle)');
      assert(!('fullDesc' in pBest), 'combat participant b1 still has no fullDesc for player');
      console.log('      k2: ' + JSON.stringify(ps.combat.tokens.find((t) => t.id === 'k2').defenses) + ' | k7: ' + JSON.stringify(ps.combat.tokens.find((t) => t.id === 'k7').defenses));
    },
  },
  {
    id: 'COMBAT-08',
    name: 'Игрок не может менять структуру боя: order, состав токенов, свои ac/speed, started, карту → 4xx/без применения',
    async fn() {
      const m = await demoClient('master');
      const p = await demoClient('player');
      await withSnapshot(m, async () => {
        await setTurnTo(m, 'k5');
        const before = (await readState(m.client)).state;
        const results = [];
        const attempt = async (label, mutate, expectReject = true) => {
          const cur = await readState(p.client);
          mutate(cur.state);
          const r = await p.client.putState(ROOM, cur.state, cur.version);
          if (expectReject) assert4xx(r, `player combat tamper: ${label}`);
          else assertNo5xx(r, `player combat tamper: ${label}`);
          results.push(`${label}:${r.status}`);
          return r;
        };
        await attempt('order reversed', (st) => {
          st.combat.order = [...st.combat.order].reverse();
        });
        await attempt('add token', (st) => {
          const k4 = st.combat.tokens.find((t) => t.id === 'k4');
          st.combat.tokens.push({ ...clone(k4), id: 'qa-hack-token', name: 'QA-HACK-TOKEN' });
          st.combat.order.push('qa-hack-token');
        });
        await attempt('own ac', (st) => {
          st.combat.tokens.find((t) => t.id === 'k5').ac = 1;
        });
        await attempt('own speed', (st) => {
          st.combat.tokens.find((t) => t.id === 'k5').speed = 9999;
        });
        await attempt('started=false', (st) => {
          st.combat.started = false;
        });
        await attempt('map wall removed', (st) => {
          st.combat.map = clone(st.combat.map);
          st.combat.map.grid[0] = '...............';
        }, false);
        const after = (await readState(m.client)).state;
        assertDeepEqual(after.combat.order, before.combat.order, 'order unchanged');
        assertDeepEqual(after.combat.tokens.map((t) => t.id), before.combat.tokens.map((t) => t.id), 'token list unchanged');
        const k5b = before.combat.tokens.find((t) => t.id === 'k5');
        const k5a = after.combat.tokens.find((t) => t.id === 'k5');
        assertEqual(k5a.ac, k5b.ac, 'own ac unchanged');
        assertEqual(k5a.speed, k5b.speed, 'own speed unchanged');
        assertEqual(after.combat.started, before.combat.started, 'started unchanged');
        assertDeepEqual(after.combat.map, before.combat.map, 'map unchanged');
        console.log('      tamper attempts: ' + results.join(', '));
      });
    },
  },
];

// __APPEND_SECTIONS__

const checks = [
  ...authChecks,
  ...secChecks,
  ...visChecks,
  ...shopChecks,
  ...diceChecks,
  ...featureChecks,
];

const report = await runChecks({
  title: 'DndServerApp — API-проверки (роли, видимость, функционал, БД)',
  name: 'api',
  checks,
  baseUrl: BASE_URL,
});

export default report;
