// Preflight перед финальным прогоном: проверяет, что демо-комната в чистом сидовом состоянии
// (нет следов прошлых прогонов/QA-маркеров/лишних QA-комнат), и печатает сводку.
// Запуск: node preflight.mjs  (или npm run test:preflight).  Код выхода 1, если state не чистый.
import fs from 'node:fs';
import path from 'node:path';
import { ARTIFACTS_DIR, BASE_URL, createRunDir, waitForServer } from './lib/harness.mjs';
import { ApiClient } from './lib/api.mjs';

const ROOM = 'demo-campaign';
const results = [];
const info = [];

function check(name, actual, expected, { soft = false } = {}) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, soft, actual, expected });
  const mark = ok ? 'PASS' : soft ? 'WARN' : 'FAIL';
  console.log(`${mark}  ${name}${ok ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

const { runDir, runId } = createRunDir('preflight');
console.log(`\n=== Preflight: чистота демо-состояния (${BASE_URL}) ===`);
console.log(`artifacts: ${runDir}\n`);
await waitForServer({ baseUrl: BASE_URL });

const master = new ApiClient();
const mr = await master.demo('master');
if (!mr.ok) {
  console.error(`Cannot demo-login as master: HTTP ${mr.status} ${mr.text?.slice(0, 200)}`);
  process.exit(1);
}
const stRes = await master.getState(ROOM);
const st = stRes.data.state;
const c1 = st.chars.find((c) => c.id === 'c1');
const c2 = st.chars.find((c) => c.id === 'c2');
const c3 = st.chars.find((c) => c.id === 'c3');
const c4 = st.chars.find((c) => c.id === 'c4');
const s3 = st.quests.find((q) => q.id === 's3');
const s6 = st.quests.find((q) => q.id === 's6');
const f2 = st.factions.find((f) => f.id === 'f2');
const t3 = st.shops.find((s) => s.id === 't3');
const i32 = t3?.items.find((i) => i.id === 'i32');

info.push(`version=${stRes.data.version} gameDay=${st.gameDay} rooms=${st.rooms?.length} bestiary=${st.bestiary?.length} quests=${st.quests?.length} factions=${st.factions?.length} shops=${st.shops?.length} diceLog=${st.diceLog?.length}`);
info.push(`c1: lvl=${c1?.level} hp=${c1?.hpCur}/${c1?.hpMax} coins=${JSON.stringify(c1?.coins)} inv=${c1?.inventory?.length}`);
info.push(`turn: index=${st.combat?.turnIndex} current=${st.combat?.order?.[st.combat?.turnIndex]} round=${st.combat?.round} started=${st.combat?.started}`);
info.push(`void: c1=${JSON.stringify(st.void?.ent?.c1)} c3=${JSON.stringify(st.void?.ent?.c3)} b1=${JSON.stringify(st.void?.ent?.b1)}`);

// --- core seed invariants ---
check('gameDay = 1', st.gameDay, 1);
check('4 PC (c1..c4)', st.chars.map((c) => c.id), ['c1', 'c2', 'c3', 'c4']);
check('c1 level 5', c1.level, 5);
check('c1 hp 26/32', [c1.hpCur, c1.hpMax], [26, 32]);
check('c1 coins 12gp 4sp 0cp', [c1.coins.gp, c1.coins.sp, c1.coins.cp], [12, 4, 0]);
check('c1 inventory = 2 items', c1.inventory.length, 2);
check('c2 hp 47/52', [c2.hpCur, c2.hpMax], [47, 52]);
check('c3 hp 33/38, editAllowed=false', [c3.hpCur, c3.hpMax, c3.editAllowed], [33, 38, false]);
check('c4 hp 41/44', [c4.hpCur, c4.hpMax], [41, 44]);
check('bestiary = 6', st.bestiary.length, 6);
check('quests = 10 (m1,m2,s1..s8)', st.quests.length, 10);
check('s6 (unissued) issued=false', s6?.issued, false);
check('s3.secretHidden=true', s3?.secretHidden, true);
check('f2 (hidden faction): known=false, visibleTo=[c4]', [f2?.known, f2?.visibleTo], [false, ['c4']]);
check('4 shops', st.shops.map((s) => s.id), ['t1', 't2', 't3', 't4']);
check('t3/i32 Рацион avail=14 total=20', [i32?.avail, i32?.total], [14, 20]);
check('void c1 pct=10 shownPct=9', [st.void?.ent?.c1?.pct, st.void?.ent?.c1?.shownPct], [10, 9]);
check('void c3 pct=35 shownPct=28', [st.void?.ent?.c3?.pct, st.void?.ent?.c3?.shownPct], [35, 28]);
check('progress.main real=62 shown=45', [st.progress?.main?.real, st.progress?.main?.shown], [62, 45]);
check('loot.last = null', st.loot?.last, null);
check('events.last = null', st.events?.last, null);
check('combat sc1: started=true, round=2, 8 tokens', [st.combat?.id, st.combat?.started, st.combat?.round, st.combat?.tokens?.length], ['sc1', true, 2, 8]);
check('combat turn: current=k5, turnIndex=4 (после смены сида)', [st.combat?.order?.[st.combat?.turnIndex], st.combat?.turnIndex], ['k5', 4], { soft: true });

// --- no leftovers from QA runs ---
check('c1.notes без QA-маркеров', /QA-|QAHACK|QAREVEAL/.test(c1.notes || ''), false);
check('quests без QA-квестов', st.quests.some((q) => /^qa-|QA-/.test(q.id || '')), false);
check('bestiary без QA-существ', st.bestiary.some((b) => /^qa-|^npc-[0-9a-f]{8}$/.test(b.id || '')), false);
check('events.last без QA-событий', /QA-/.test(JSON.stringify(st.events?.last || '')), false);
check('diceLog без QA-бросков', (st.diceLog || []).some((e) => /QA-/.test(JSON.stringify(e))), false);
check('void.castLog без QA-кастов', (st.void?.castLog || []).some((e) => /qa-|QA-/.test(JSON.stringify(e))), false);

// --- rooms: no leftover QA rooms ---
const me = await master.me();
const rooms = me.data?.rooms || [];
const qaRooms = rooms.filter((r) => /^QA-/.test(r.name || ''));
check('нет лишних QA-комнат (QA-комната/QA-изоляция)', qaRooms.map((r) => r.name), []);
info.push(`rooms in master /me: ${rooms.map((r) => r.name).join(' | ')}`);

// --- player view is sanitized & clean ---
const player = new ApiClient();
const pr = await player.demo('player');
if (pr.ok) {
  const ps = (await player.getState(ROOM)).data;
  const pst = ps.state;
  const pEnt = pst.void?.ent || {};
  check('player: role=player, charId=c1', [ps.role, ps.charId], ['player', 'c1']);
  check('player: void.ent only c1, pct=shown=9', [Object.keys(pEnt), pEnt.c1?.pct], [['c1'], 9]);
  check('player: no progress.main.real', /"real"\s*:/.test(JSON.stringify(pst)), false);
  check('player: s3 secret not present', JSON.stringify(pst).includes('Страница пишется сама'), false);
  check('player: f2 not present', (pst.factions || []).some((f) => f.id === 'f2'), false);
  check('player: state.session.characterId=c1', pst.session?.characterId, 'c1');
  info.push(`player: quests=${pst.quests?.length} factions=${pst.factions?.map((f) => f.id).join(',')} bestiary=${pst.bestiary?.map((b) => b.id).join(',')}`);
}

const failed = results.filter((r) => !r.ok && !r.soft);
const warned = results.filter((r) => !r.ok && r.soft);
const summary = {
  runId,
  runDir,
  baseUrl: BASE_URL,
  at: new Date().toISOString(),
  clean: failed.length === 0,
  failed: failed.length,
  warned: warned.length,
  info,
  results,
};
fs.writeFileSync(path.join(runDir, 'preflight.json'), JSON.stringify(summary, null, 2), 'utf8');
fs.writeFileSync(path.join(ARTIFACTS_DIR, 'latest-preflight.json'), JSON.stringify({ runId, runDir, clean: summary.clean, at: summary.at }, null, 2), 'utf8');

console.log('\n' + info.join('\n'));
console.log(`\nPREFLIGHT: ${summary.clean ? 'CLEAN ✅' : 'NOT CLEAN ❌'} — ${results.filter((r) => r.ok).length}/${results.length} ok, ${failed.length} failed, ${warned.length} warnings`);
if (warned.length) console.log('warnings: ' + warned.map((w) => w.name).join('; '));
if (failed.length) console.log('failed: ' + failed.map((w) => w.name).join('; '));
console.log(`report: ${path.join(runDir, 'preflight.json')}`);
process.exitCode = summary.clean ? 0 : 1;
