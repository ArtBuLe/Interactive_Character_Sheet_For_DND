import { demoClient } from './lib/api.mjs';
const m=await demoClient('master'); const r=await m.client.getState('demo-campaign'); const s=r.data.state;
const c=(id)=>s.chars.find(x=>x.id===id);
console.log('version',r.data.version,'gameDay',s.gameDay,'turnIndex',s.combat.turnIndex,'current',s.combat.order[s.combat.turnIndex]);
console.log('k5', JSON.stringify({x:s.combat.tokens.find(t=>t.id==='k5').x,y:s.combat.tokens.find(t=>t.id==='k5').y,moveUsed:s.combat.tokens.find(t=>t.id==='k5').moveUsed,act:s.combat.tokens.find(t=>t.id==='k5').act}));
console.log('k7.hp', s.combat.tokens.find(t=>t.id==='k7').hp, 'c4.hpCur', c('c4').hpCur, 'c4.hpMax', c('c4').hpMax);
console.log('combat.log len', (s.combat.log||[]).length, JSON.stringify((s.combat.log||[]).slice(-3)));
console.log('bestiary', s.bestiary.length, 'quests', s.quests.length, 'c1 coins', JSON.stringify(c('c1').coins), 'c1 lvl', c('c1').level);
