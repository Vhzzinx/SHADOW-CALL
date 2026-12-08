import test from 'node:test';
import assert from 'node:assert/strict';
import {api} from './backend.mjs';
import {openDb} from './sqlite.mjs';

test('salas entre sessões independentes, mídia, chat e moderação', async () => {
  const db = openDb();
  const env = {DB:db,TURN_URLS:'turn:relay.example:3478,turns:relay.example:5349',TURN_SECRET:'test-only'};
  async function call(path, data, user, expected=200) {
    const method=data===undefined?'GET':'POST';
    const headers={'Content-Type':'application/json'};
    if (user) headers.Authorization='Bearer '+user.token;
    const res=await api(new Request('https://test.local/api/rooms'+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)}),env);
    const value=await res.json();
    assert.equal(res.status,expected,JSON.stringify(value));
    return value;
  }
  try {
    const host=await call('',{name:'Call pública',nick:'Dono',visibility:'public',password:'senha'},null,201);
    const path='/'+host.code+'/';
    assert.ok(host.owner);
    assert.equal(host.iceServers.length,2);
    assert.equal(host.iceServers[1].urls.length,2);
    assert.equal((await call('')).rooms[0].hasPassword,true);
    await call(path+'join',{nick:'Intruso',password:'errada'},null,403);
    const guest=await call(path+'join',{nick:'Convidado',password:'senha'},null,201);
    const viewer=await call(path+'join',{nick:'Espectador',password:'senha'},null,201);
    await call(path+'poll',undefined,null,401);
    for (const action of ['lock','kick','close']) await call(path+action,{id:host.id,locked:true},guest,403);
    await call(path+'lock',{locked:true},host);
    await call(path+'join',{nick:'Bloqueado',password:'senha'},null,403);
    await call(path+'state',{mic:true,screen:true},guest);
    await call(path+'signal',{to:host.id,payload:{description:{type:'offer',sdp:'test'}}},guest);
    await call(path+'chat',{text:'Olá guilda!'},guest);
    const state=await call(path+'poll?after=0',undefined,host);
    assert.equal(state.peers.length,3);
    assert.equal(state.peers.find(p=>p.id===guest.id).screen,true);
    assert.deepEqual(state.events.map(e=>e.type),['signal','chat']);
    assert.equal(state.events[1].payload.nick,'Convidado');
    assert.equal((await call(path+'poll?after='+state.cursor,undefined,host)).events.length,0);
    assert.deepEqual((await call(path+'poll',undefined,viewer)).events.map(e=>e.type),['chat']);
    await call(path+'state',{screen:false},guest);
    assert.equal((await call(path+'poll',undefined,host)).peers.find(p=>p.id===guest.id).mic,true);
    await call(path+'kick',{id:viewer.id},host);
    await call(path+'poll',undefined,viewer,403);
    await call(path+'leave',{},host);
    assert.equal((await call(path+'poll',undefined,guest)).ownerId,guest.id);
    await call(path+'close',{},guest);
    await call(path+'poll',undefined,guest,410);
    assert.deepEqual((await call('')).rooms,[]);
    const priv=await call('',{name:'Call privada',nick:'Dono'},null,201);
    assert.deepEqual((await call('')).rooms,[]);
    await call('/'+priv.code+'/join',{nick:'Só assisto'},null,201);
    await db.prepare('UPDATE peers SET seen=0 WHERE room=?').bind(priv.code).run();
    await call('/'+priv.code+'/poll',undefined,priv,403);
    await call('/'+priv.code+'/join',{nick:'Sala expirada'},null,409);
  } finally { db.close(); }
});
