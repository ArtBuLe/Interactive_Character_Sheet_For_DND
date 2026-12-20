import { demoClient } from './lib/api.mjs';
const R='demo-campaign';
const m=await demoClient('master'); const p=await demoClient('player');
let r=await m.client.getState(R); let st=r.data.state;
st.combat.turnIndex=st.combat.order.indexOf('k5');
const k5=st.combat.tokens.find(t=>t.id==='k5'); k5.moveUsed=0; k5.act={a:false,b:false,r:false};
let pr=await m.client.putState(R,st,r.data.version); console.log('setTurn', pr.status);
const ps=await p.client.getState(R); console.log('player GET', ps.status);
if(ps.status!==200){ console.log(ps.text?.slice(0,300)); process.exitCode=1; }
else {
const pst=ps.data.state;
const t=pst.combat.tokens.find(t=>t.id==='k5');
const occ=new Set(pst.combat.tokens.filter(x=>x.hp>0&&x.id!==t.id).map(x=>`${x.x},${x.y}`));
let cell=null; for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){const x=t.x+dx,y=t.y+dy;const ch=(pst.combat.map.grid[y]||'')[x];if(ch&&!['#','p','~'].includes(ch)&&!occ.has(`${x},${y}`)){cell={x,y,cost:5};break;}}
console.log('own token', t.id, t.x, t.y, '->', JSON.stringify(cell));
t.x=cell.x; t.y=cell.y; t.moveUsed=cell.cost;
const put=await p.client.putState(R,pst,ps.data.version); console.log('player move:', put.status, put.text?.slice(0,200));
const after=(await m.client.getState(R)).data.state.combat.tokens.find(t=>t.id==='k5'); console.log('after k5', after.x, after.y, 'moveUsed', after.moveUsed);
}
