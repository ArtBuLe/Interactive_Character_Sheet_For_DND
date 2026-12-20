import { demoClient } from './lib/api.mjs';
const p = await demoClient('player');
const me = await p.client.me();
console.log('me.session', JSON.stringify(me.data?.session));
const st = await p.client.getState('demo-campaign');
console.log('state.role', st.data.role, 'charId', st.data.charId, 'session', JSON.stringify(st.data.state.session));
console.log('ownerIds', st.data.state.chars.map(c=>[c.id,c.ownerId]));
const put = await p.client.putState('demo-campaign', st.data.state, st.data.version);
console.log('noop PUT', put.status, put.text?.slice(0,160));
