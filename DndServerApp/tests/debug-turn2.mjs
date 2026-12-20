import { demoClient } from './lib/api.mjs';
const R='demo-campaign';
const m = await demoClient('master');
const p = await demoClient('player');
async function setTurn(){
  const r = await m.client.getState(R); const st = r.data.state;
  st.combat.turnIndex = st.combat.order.indexOf('k5');
  const k5=st.combat.tokens.find(t=>t.id==='k5'); k5.moveUsed=0; k5.act={a:false,b:false,r:false};
  const pr = await m.client.putState(R, st, r.data.version);
  console.log('setTurn PUT', pr.status, 'version', pr.data?.version);
}
await setTurn();
let ps = await p.client.getState(R);
console.log('player GET version', ps.data.version, 'turnIndex', ps.data.state.combat.turnIndex, 'cur', ps.data.state.combat.order[ps.data.state.combat.turnIndex]);
console.log('scenes active turnIndex', ps.data.state.scenes.find(s=>s.id===ps.data.state.activeScene)?.turnIndex);
// experiment A: only turnIndex changes to 3
let stA = JSON.parse(JSON.stringify(ps.data.state));
stA.combat.turnIndex = 3;
let rA = await p.client.putState(R, stA, ps.data.version);
console.log('A (only turnIndex->3):', rA.status, rA.text?.slice(0,220));
// experiment B: only own token moveUsed -> 5 (x,y same)
ps = await p.client.getState(R);
let stB = JSON.parse(JSON.stringify(ps.data.state));
stB.combat.tokens.find(t=>t.id==='k5').moveUsed = 5;
let rB = await p.client.putState(R, stB, ps.data.version);
console.log('B (moveUsed 5, same pos):', rB.status, rB.text?.slice(0,220));
// experiment C: move x,y
ps = await p.client.getState(R);
let stC = JSON.parse(JSON.stringify(ps.data.state));
const c5 = stC.combat.tokens.find(t=>t.id==='k5'); c5.x=8; c5.y=6; c5.moveUsed=5;
let rC = await p.client.putState(R, stC, ps.data.version);
console.log('C (move):', rC.status, rC.text?.slice(0,220));
// what does master see now?
let ms = await m.client.getState(R);
console.log('master now turnIndex', ms.data.state.combat.turnIndex, 'cur', ms.data.state.combat.order[ms.data.state.combat.turnIndex], 'k5', JSON.stringify(ms.data.state.combat.tokens.find(t=>t.id==='k5')).slice(0,120));
console.log('master scenes active turnIndex', ms.data.state.scenes.find(s=>s.id===ms.data.state.activeScene)?.turnIndex);
