// Диагностика боевого guard'а (только для отладки, не входит в npm test):
// после передачи хода мастером проверяем, какие именно изменения принимает PUT игрока.
import { BASE_URL } from './lib/harness.mjs';
import { demoClient } from './lib/api.mjs';

const R = 'demo-campaign';
const m = await demoClient('master');
const p = await demoClient('player');
const getM = async () => (await m.client.getState(R)).data;
const getP = async () => (await p.client.getState(R)).data;

const before = await getM();
const curTok = before.state.combat.order[before.state.combat.turnIndex];
console.log(`before: version=${before.version} turnIndex=${before.state.combat.turnIndex} current=${curTok}`);
const k5idx = before.state.combat.order.indexOf('k5');
{ // transfer turn to k5 (master)
  const st = before.state;
  st.combat.turnIndex = k5idx;
  const k5 = st.combat.tokens.find((t) => t.id === 'k5');
  k5.moveUsed = 0;
  k5.act = { a: false, b: false, r: false };
  const r = await m.client.putState(R, st, before.version);
  console.log(`master set turn -> k5: HTTP ${r.status} version=${r.data?.version}`);
}
const m1 = await getM();
const p1 = await getP();
console.log(`master sees: turn=${m1.state.combat.turnIndex} cur=${m1.state.combat.order[m1.state.combat.turnIndex]} scenesTurn=${m1.state.scenes.find((s) => s.id === m1.state.activeScene)?.turnIndex}`);
console.log(`player sees: turn=${p1.state.combat.turnIndex} cur=${p1.state.combat.order[p1.state.combat.turnIndex]} scenesTurn=${p1.state.scenes.find((s) => s.id === p1.state.activeScene)?.turnIndex} version=${p1.version}`);
console.log(`k5 ref=${p1.state.combat.tokens.find((t) => t.id === 'k5')?.ref}`);

async function attempt(label, mutate) {
  const ps = await getP();
  const st = JSON.parse(JSON.stringify(ps.state));
  mutate(st);
  const r = await p.client.putState(R, st, ps.version);
  console.log(`${label}: HTTP ${r.status} ${String(r.text || '').replace(/\s+/g, ' ').slice(0, 150)}`);
  return r;
}

await attempt('A only combat.log append', (st) => { (st.combat.log = st.combat.log || []).push({ t: 'QA diag log', c: 'lg-move' }); });
await attempt('B order rotated (k5 first) + turnIndex 0', (st) => {
  st.combat.order = ['k5', ...st.combat.order.filter((id) => id !== 'k5')];
  st.combat.turnIndex = 0;
});
await attempt('C only turnIndex 5', (st) => { st.combat.turnIndex = 5; });
await attempt('D k5 moveUsed=5 only', (st) => { st.combat.tokens.find((t) => t.id === 'k5').moveUsed = 5; });
const m2 = await getM();
console.log(`after: version=${m2.version} turn=${m2.state.combat.turnIndex} cur=${m2.state.combat.order[m2.state.combat.turnIndex]} k5.moveUsed=${m2.state.combat.tokens.find((t) => t.id === 'k5').moveUsed}`);
