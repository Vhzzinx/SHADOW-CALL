const enc = new TextEncoder();
const MINUTE = 60_000;
const LEASE = 2 * MINUTE;
const DAY = 24 * 60 * MINUTE;
const MAX_PEERS = 8;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
const random = size => crypto.getRandomValues(new Uint8Array(size));
const json = (data, status = 200) => Response.json(data, {status, headers:{'Cache-Control':'no-store'}});
class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function reject(status, message) { throw new ApiError(status, message); }
function field(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    reject(400, label + ' inválido.');
  return value.trim();
}
async function body(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) reject(415,'Envie dados JSON.');
  if (+request.headers.get('content-length') > 65536) reject(413,'Mensagem grande demais.');
  const reader = request.body?.getReader();
  if (!reader) reject(400,'Faltam dados.');
  const parts = [];
  let size = 0;
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 65536) { await reader.cancel(); reject(413,'Mensagem grande demais.'); }
    parts.push(value);
  }
  try {
    const data = JSON.parse(await new Blob(parts).text());
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  reject(400,'Dados inválidos.');
}
const hash = async value => hex(await crypto.subtle.digest('SHA-256',enc.encode(value)));
async function passwordHash(password,salt) {
  const key = await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:enc.encode(salt)},key,256));
}
function equal(a,b) {
  if (!a || !b || a.length !== b.length) return false;
  let delta = 0;
  for (let i=0;i<a.length;i++) delta |= a.charCodeAt(i)^b.charCodeAt(i);
  return delta === 0;
}
async function ice(env,id,now) {
  const urls = (v,prefix) => String(v || '').split(',').map(s=>s.trim()).filter(s=>prefix.test(s));
  const stun = urls(env.STUN_URLS || 'stun:stun.l.google.com:19302',/^stuns?:/);
  const servers = stun.length ? [{urls:stun}] : [];
  const turns = urls(env.TURN_URLS,/^turns?:/);
  if (env.TURN_SECRET && turns.length) {
    const username = Math.floor(now/1000+86400)+':'+id;
    const key = await crypto.subtle.importKey('raw',enc.encode(env.TURN_SECRET),{name:'HMAC',hash:'SHA-1'},false,['sign']);
    const digest = await crypto.subtle.sign('HMAC',key,enc.encode(username));
    servers.push({urls:turns,username,credential:btoa(String.fromCharCode(...new Uint8Array(digest)))});
  }
  return servers;
}
function password(value) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length>128) reject(400,'A senha pode ter até 128 caracteres.');
  return value;
}
async function handle(request,env) {
  const url = new URL(request.url);
  const match = /^\/api\/rooms(?:\/([a-zA-Z0-9]{8})\/(join|poll|chat|signal|state|lock|kick|leave|close))?\/?$/.exec(url.pathname);
  if (!match) reject(404,'Endereço inválido.');
  const code = match[1]?.toUpperCase();
  const action = match[2];
  const now = Date.now(), cutoff = now - LEASE;
  const db = env.DB;
  const q = (sql,...args) => args.length ? db.prepare(sql).bind(...args) : db.prepare(sql);
  const active = id => q('SELECT * FROM peers WHERE id=? AND room=? AND seen>=?',id,code,cutoff).first();
  async function rate(key,maximum,period) {
    const bucket = Math.floor(now/period);
    const res = await q('INSERT INTO limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 WHERE count<?',key+':'+bucket,(bucket+1)*period,maximum).run();
    if (!res.meta.changes) reject(429,'Muitas tentativas. Aguarde um pouco e tente novamente.');
  }
  if (action === 'poll' || (!action && request.method === 'GET')) {
    if (request.method !== 'GET') reject(405,'Método inválido.');
  } else if (request.method !== 'POST') reject(405,'Método inválido.');
  if (!action && request.method === 'GET') {
    const {results} = await q("SELECT r.code,r.name,r.locked,r.password_hash IS NOT NULL AS hasPassword,count(p.id) AS count FROM rooms r JOIN peers p ON p.room=r.code AND p.seen>=? WHERE r.visibility='public' AND r.closed=0 GROUP BY r.code ORDER BY r.created DESC LIMIT 100",cutoff).all();
    const {online} = await q("SELECT count(*) AS online FROM peers p JOIN rooms r ON r.code=p.room WHERE r.closed=0 AND p.seen>=?",cutoff).first();
    return json({online,rooms:results.map(r=>({...r,locked:!!r.locked,hasPassword:!!r.hasPassword}))});
  }
  const data = request.method === 'POST' ? await body(request) : {};
  if (!action || action === 'join') {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    await rate('entry:'+await hash(ip),60,MINUTE);
    const nick = field(data.nick,32,'Apelido');
    const pass = password(data.password);
    const id = crypto.randomUUID(), token = id+'.'+hex(random(32)), auth = await hash(token);
    const mic = Number(data.mic === true), camera = Number(data.camera === true);
    let currentCode = code;
    if (!action) {
      const name = field(data.name,60,'Nome da sala');
      const visibility = data.visibility ?? 'private';
      if (!['private','public'].includes(visibility)) reject(400,'Visibilidade inválida.');
      const salt = pass ? hex(random(16)) : null;
      const stored = pass ? await passwordHash(pass,salt) : null;
      currentCode = Array.from(random(8),n=>alphabet[n%alphabet.length]).join('');
      await db.batch([
        q('DELETE FROM rooms WHERE created<? AND NOT EXISTS(SELECT 1 FROM peers WHERE room=rooms.code AND seen>=?)',now-DAY,cutoff),
        q('DELETE FROM limits WHERE expires<?',now),
        q('DELETE FROM events WHERE created<?',now-DAY),
        q('INSERT INTO rooms(code,name,owner,visibility,password_hash,salt,created) VALUES(?,?,?,?,?,?,?)',currentCode,name,id,visibility,stored,salt,now),
        q('INSERT INTO peers(id,room,auth,nick,joined,seen,mic,camera) VALUES(?,?,?,?,?,?,?,?)',id,currentCode,auth,nick,now,now,mic,camera)
      ]);
    } else {
      const room = await q('SELECT * FROM rooms WHERE code=?',code).first();
      if (!room) reject(404,'Sala não encontrada. Confira o código.');
      if (room.closed) reject(410,'A sala foi encerrada.');
      if (room.locked) reject(403,'O dono bloqueou novas entradas.');
      if (room.password_hash && !equal(await passwordHash(pass,room.salt),room.password_hash)) reject(403,'Senha incorreta.');
      const insert = await q('INSERT INTO peers(id,room,auth,nick,joined,seen,mic,camera) SELECT ?,?,?,?,?,?,?,? FROM rooms WHERE code=? AND closed=0 AND locked=0 AND (SELECT count(*) FROM peers WHERE room=? AND seen>=?) BETWEEN 1 AND ?',id,code,auth,nick,now,now,mic,camera,code,code,cutoff,MAX_PEERS-1).run();
      if (!insert.meta.changes) reject(409,'A sala está cheia, bloqueada ou expirou.');
    }
    return json({code:currentCode,id,token,owner:!action,iceServers:await ice(env,id,now)},201);
  }
  const tok = /^Bearer ([\w-]{36}\.[a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!tok) reject(401,'Entre na sala para continuar.');
  const id = tok.split('.')[0];
  const room = await q('SELECT * FROM rooms WHERE code=?',code).first();
  if (!room || room.closed) reject(410,'A sala foi encerrada.');
  const me = await active(id);
  if (!me || !equal(await hash(tok),me.auth)) reject(403,'Sua sessão terminou ou você foi removido.');
  if (action === 'poll') {
    const after = Number(url.searchParams.get('after') || 0);
    if (!Number.isSafeInteger(after) || after<0) reject(400,'Cursor inválido.');
    // A missed lease transfers ownership to the longest-standing connected peer.
    const updates = await db.batch([
      q('UPDATE peers SET seen=? WHERE id=? AND seen>=?',now,id,cutoff),
      q('UPDATE rooms SET owner=(SELECT id FROM peers WHERE room=? AND seen>=? ORDER BY joined,id LIMIT 1) WHERE code=? AND closed=0 AND NOT EXISTS(SELECT 1 FROM peers WHERE id=rooms.owner AND seen>=?) AND EXISTS(SELECT 1 FROM peers WHERE room=? AND seen>=?)',code,cutoff,code,cutoff,code,cutoff)
    ]);
    if (!updates[0].meta.changes) reject(403,'Sua sessão terminou.');
    const [state,people,history] = await Promise.all([
      q('SELECT name,owner AS ownerId,locked,closed FROM rooms WHERE code=?',code).first(),
      q('SELECT id,nick,mic,camera,screen FROM peers WHERE room=? AND seen>=? ORDER BY joined,id',code,cutoff).all(),
      q('SELECT seq,type,sender AS "from",data FROM events WHERE room=? AND seq>? AND (target=? OR (target IS NULL AND created>=?)) ORDER BY seq LIMIT 200',code,after,id,me.joined).all()
    ]);
    if (!state || state.closed) reject(410,'A sala foi encerrada.');
    return json({name:state.name,ownerId:state.ownerId,locked:!!state.locked,peers:people.results.map(p=>({...p,mic:!!p.mic,camera:!!p.camera,screen:!!p.screen})),events:history.results.map(({data,...e})=>({...e,payload:JSON.parse(data)})),cursor:history.results.at(-1)?.seq ?? after});
  }
  if (action === 'signal' || action === 'chat') {
    let target=null, payload;
    if (action==='signal') {
      if (typeof data.to!=='string' || data.to===id || !data.payload || typeof data.payload!=='object') reject(400,'Sinal inválido.');
      target=data.to;
      if (!await active(target)) reject(404,'O participante saiu.');
      await rate('signal:'+id,900,MINUTE);
      payload=data.payload;
    } else {
      await rate('chat:'+id,60,MINUTE);
      payload={nick:me.nick,text:field(data.text,2000,'Mensagem'),time:now};
    }
    const saved=await q('INSERT INTO events(room,target,sender,type,data,created) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM peers JOIN rooms ON rooms.code=peers.room WHERE peers.id=? AND rooms.closed=0)',code,target,id,action,JSON.stringify(payload),now,id).run();
    if (!saved.meta.changes) reject(403,'Sua sessão terminou.');
  } else if (action === 'state') {
    const keys=['mic','camera','screen'].filter(key=>Object.hasOwn(data,key));
    if (!keys.length || keys.some(key=>typeof data[key]!=='boolean')) reject(400,'Estado de mídia inválido.');
    await q('UPDATE peers SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?',...keys.map(k=>Number(data[k])),id).run();
  } else if (action === 'leave') {
    await db.batch([q('DELETE FROM peers WHERE id=?',id),q('UPDATE rooms SET closed=1 WHERE code=? AND NOT EXISTS(SELECT 1 FROM peers WHERE room=? AND seen>=?)',code,code,cutoff)]);
  } else {
    if (room.owner!==id) reject(403,'Apenas o dono pode fazer isso.');
    let change;
    if (action==='kick') {
      if (typeof data.id!=='string' || data.id===id) reject(400,'Escolha outro participante.');
      change = q('DELETE FROM peers WHERE room=? AND id=? AND EXISTS(SELECT 1 FROM rooms WHERE code=? AND owner=? AND closed=0)',code,data.id,code,id);
    } else if (action==='lock') {
      if (typeof data.locked!=='boolean') reject(400,'Bloqueio inválido.');
      change = q('UPDATE rooms SET locked=? WHERE code=? AND owner=? AND closed=0',+data.locked,code,id);
    } else change=q('UPDATE rooms SET closed=1 WHERE code=? AND owner=? AND closed=0',code,id);
    if (!(await change.run()).meta.changes) reject(409,'A sala ou o participante mudou. Atualize a sala.');
  }
  return json({ok:true});
}
export async function api(request,env) {
  try { return await handle(request,env); }
  catch (error) {
    if (error instanceof ApiError) return json({error:error.message},error.status);
    console.error('Falha na API da sala',error.name,error.message);
    return json({error:'O servidor não conseguiu concluir a operação.'},500);
  }
}
