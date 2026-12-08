import { MediaRoom } from './media.js';

const $ = id => document.getElementById(id);
const make = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const stop = stream => stream?.getTracks().forEach(track => track.stop());
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const nickKey = 'shadow-live-nick';
let call, draft, noticeTimer, meterContext, meterFrame, publicRequest = 0;
let draftNumber = 0;
const local = {mic:null, camera:null, screen:null};

function notice(message) {
  if ($('prejoin').open && draft) {
    let feedback = $('prejoinFeedback');
    if (!feedback) {
      feedback = make('p'); feedback.id = 'prejoinFeedback'; feedback.setAttribute('role','status');
      $('prejoinSubmit').before(feedback);
    }
    feedback.textContent = message;
    feedback.scrollIntoView({block:'nearest'});
    return;
  }
  $('toast').textContent = message;
  $('toast').hidden = false;
  $('toast').classList.add('visible');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('toast').hidden = true; $('toast').classList.remove('visible'); }, 5500);
}
function storedNick() {
  try { return localStorage.getItem(nickKey) || ''; } catch { return ''; }
}
async function api(path, body, session, options = {}) {
  const headers = {};
  if (session) headers.Authorization = 'Bearer ' + session.token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), session ? 12000 : 90000);
  try {
    const defaultOrigin = location.hostname === 'vhzzinx.github.io' ? 'https://shadow-live.onrender.com' : location.origin;
    const origin = document.querySelector('meta[name="shadow-api"]')?.content || defaultOrigin;
    const response = await fetch(origin + '/api/rooms' + path, {
      method:body === undefined ? 'GET':'POST', headers,
      cache:'no-store', body:body === undefined ? undefined:JSON.stringify(body),
      signal:abort.signal, ...options
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error || 'O servidor não conseguiu concluir a ação.');
      error.status = response.status;
      throw error;
    }
    return data;
  } catch (error) {
    if (error.status) throw error;
    throw new Error('Falha na conexão com o servidor. Confira sua internet e tente novamente.');
  } finally { clearTimeout(timeout); }
}
const action = (s, name, payload) => api('/' + s.code + '/' + name, payload, s);
function mediaError(error, kind) {
  if (error.name === 'NotAllowedError') return kind === 'screen'
    ? 'Compartilhamento cancelado ou bloqueado pelo navegador.'
    : 'Permissão negada. Libere o dispositivo nas permissões deste site.';
  if (error.name === 'NotFoundError') return 'Dispositivo indisponível. Confira se ele está conectado.';
  if (error.name === 'NotReadableError') return 'O dispositivo está em uso ou o sistema bloqueou a captura.';
  return error.message || 'Não foi possível iniciar a captura.';
}
async function capture(kind) {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) throw new Error('A captura exige HTTPS ou localhost e um navegador compatível.');
  if (kind === 'screen') {
    if (!devices.getDisplayMedia) throw new Error('Este navegador permite assistir. Para transmitir, use um computador compatível.');
    return devices.getDisplayMedia({video:true, audio:true, systemAudio:'include', windowAudio:'window'});
  }
  return devices.getUserMedia(kind === 'mic'
    ? {audio:{echoCancellation:true, noiseSuppression:true}, video:false}
    : {video:{width:{ideal:640}, height:{ideal:360}}, audio:false});
}
function stopMeter() {
  cancelAnimationFrame(meterFrame);
  if (meterContext) meterContext.close().catch(() => {});
  meterContext = null;
  $('micMeter').value = 0;
}
async function startMeter(stream) {
  stopMeter();
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return;
  const context = meterContext = new Context();
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  await context.resume();
  const update = () => {
    if (meterContext !== context) return;
    analyser.getByteTimeDomainData(samples);
    const power = samples.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / samples.length;
    $('micMeter').value = Math.min(1, Math.sqrt(power) * 4) * ($('micMeter').max || 1);
    meterFrame = requestAnimationFrame(update);
  };
  update();
}
function clearLocal() {
  stopMeter();
  for (const kind of Object.keys(local)) { stop(local[kind]); local[kind] = null; }
  $('previewVideo').srcObject = null;
}
function bindPressed(id, active) {
  $(id).setAttribute('aria-pressed', String(active));
  $(id).classList.toggle('active', active);
}
function stylePreview() {
  for (const [kind,id] of [['mic','testMic'], ['camera','testCam']]) {
    bindPressed(id, !!local[kind]);
    $(id).disabled = $('watchOnly').checked || !!draft?.joining;
  }
  $('previewVideo').srcObject = local.camera;
  $('previewVideo').muted = true;
  $('previewVideo').hidden = !local.camera;
  if (local.camera) $('previewVideo').play().catch(() => {});
}
function openDraft(code = '') {
  if (call || draft) return;
  draft = {code, num:++draftNumber, joining:false, useMic:true};
  $('prejoinForm').reset();
  $('prejoinFeedback')?.remove();
  $('nickInput').value = storedNick();
  $('prejoinTitle').textContent = code ? 'Entrar na sala ' + code : 'Criar sala';
  $('createFields').hidden = !!code;
  $('roomName').required = !code;
  $('prejoinSubmit').textContent = code ? 'Entrar na sala' : 'Criar e entrar';
  $('prejoinSubmit').disabled = false;
  $('watchOnly').disabled = false;
  $('roomName').value = code ? '' : 'Call da SHADOW';
  $('prejoinCancel').disabled = false;
  stylePreview();
  $('prejoin').showModal();
  $('nickInput').focus();
}
function closeDraft() {
  if (!draft || draft.joining) return;
  draft = null;
  clearLocal();
  $('prejoin').close();
}
async function preview(kind) {
  const d = draft, btn = $(kind === 'mic' ? 'testMic':'testCam');
  if (!d || d.joining || btn.disabled) return;
  btn.disabled = true;
  try {
    if (local[kind]) {
      stop(local[kind]); local[kind] = null;
      if (kind === 'mic') { d.useMic = false; stopMeter(); }
    } else {
      const stream = await capture(kind);
      if (draft !== d || d.joining || $('watchOnly').checked) { stop(stream); return; }
      local[kind] = stream;
      if (kind === 'mic') { d.useMic = true; startMeter(stream).catch(() => {}); }
    }
  } catch (e) { notice(mediaError(e, kind)); }
  finally { if (draft === d) stylePreview(); }
}
function checkCode(value) {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(code)) { notice('Digite o código de 8 caracteres do convite.'); return; }
  openDraft(code);
}
async function publicRooms() {
  const request = ++publicRequest;
  $('refreshRooms').disabled = true;
  try {
    const {rooms,online} = await api('');
    if (request !== publicRequest) return;
    const indicator = $('onlineTotal');
    indicator.hidden = !Number.isInteger(online);
    if (!indicator.hidden) indicator.textContent = online + ' online';
    const list = $('publicRooms');
    list.replaceChildren();
    if (!rooms.length) list.append(make('p', 'Nenhuma sala pública aberta agora.', 'empty-state'));
    for (const item of rooms) {
      const row = make('button', undefined, 'public-room');
      const info = make('div',undefined,'room-info');
      info.append(make('strong', item.name), make('small', item.count + ' na sala' + (item.hasPassword ? ' · Com senha':'')));
      const join = make('span', item.locked ? 'Bloqueada':'Entrar');
      row.disabled = item.locked;
      row.onclick = () => openDraft(item.code);
      row.append(info, join); list.append(row);
    }
  } catch (e) {
    if (request !== publicRequest) return;
    $('onlineTotal').hidden = true;
    if (location.hostname === 'vhzzinx.github.io' && !call) {
      const entry = new URL('https://shadow-live.onrender.com/');
      const code = new URL(location.href).searchParams.get('sala');
      if (code && /^[A-Z0-9]{8}$/i.test(code)) entry.searchParams.set('sala',code);
      location.replace(entry.href);
      return;
    }
    if (request === publicRequest) $('publicRooms').replaceChildren(make('p', e.message, 'empty-state'));
  } finally { if (request === publicRequest) $('refreshRooms').disabled = false; }
}
function flags() { return {mic:!!local.mic, camera:!!local.camera, screen:!!local.screen}; }
function play(el, stream, s) {
  if (el.srcObject === stream) return;
  el.srcObject = stream || null;
  if (stream) el.play().catch(error => {
    if (call === s && error.name === 'NotAllowedError' && !el.muted) s.audioUnlock.hidden = false;
  });
}
function activeStage(s) {
  const p = s.peers.find(person => person.id === s.focus && person.screen);
  $('stage').hidden = !p;
  const video = $('stageVideo');
  video.muted = !p || p.id === s.id;
  const remote = p && p.id !== s.id;
  $('liveSound').hidden = !remote;
  const hasSound = local.screen?.getAudioTracks().some(track => track.readyState === 'live');
  $('shareSoundHint').hidden = !local.screen || hasSound;
  if (p) {
    $('stageTitle').textContent = 'Tela de ' + p.nick;
    video.volume = s.screenVolumes.get(p.id) ?? 1;
    $('liveVolume').value = Math.round(video.volume * 100);
  }
  play(video, p ? (p.id === s.id ? local.screen : s.streams.get(p.id)?.screen) : null, s);
}
function participant(s,p) {
  const mine = s.id === p.id;
  const card = make('article', undefined,'participant');
  const tile = make('div',undefined,'participant-media');
  const avatar = make('div', Array.from(p.nick.trim())[0]?.toUpperCase() || 'S', 'avatar');
  const video = make('video');
  video.muted = true; video.autoplay = true; video.playsInline = true;
  tile.append(avatar, video);
  // Keep remote microphone playback independent of camera visibility.
  const audio = make('audio');
  audio.autoplay = true; audio.hidden = true; audio.muted = mine;
  const info = make('div',undefined,'participant-info');
  const label = make('strong', p.nick + (mine ? ' (você)':''));
  const state = make('small');
  info.append(label, state);
  card.append(tile, info, audio);
  if (!mine) {
    const volume = make('input');
    volume.type = 'range'; volume.min = 0; volume.max = 100; volume.value = (s.volumes.get(p.id) ?? 1) * 100;
    volume.title = 'Volume de ' + p.nick; volume.setAttribute('aria-label', volume.title);
    volume.oninput = () => {
      const v = Number(volume.value) / 100;
      s.volumes.set(p.id,v); audio.volume = v;
    };
    card.append(volume);
    const kick = make('button','Remover','remove-peer');
    kick.hidden = !s.owner;
    kick.onclick = () => {
      if (s.owner && window.confirm('Remover ' + p.nick + ' da sala?')) action(s,'kick',{id:p.id}).catch(e => notice(e.message));
    };
    card.append(kick);
  }
  $('participants').append(card);
  return {card,tile,avatar,video,audio,label,state};
}
function render(s) {
  if (s !== call) return;
  const live = new Set(s.peers.map(p => p.id));
  for (const [id, node] of s.cards) if (!live.has(id)) {
    node.audio.srcObject = null; node.video.srcObject = null; node.card.remove(); s.cards.delete(id);
    s.streams.delete(id); s.volumes.delete(id); s.speaking.delete(id);
  }
  for (const p of s.peers) {
    const mine = p.id === s.id;
    let node = s.cards.get(p.id);
    if (!node) { node = participant(s,p); s.cards.set(p.id,node); }
    const kick = node.card.querySelector('.remove-peer');
    if (kick) kick.hidden = !s.owner;
    const cam = mine ? local.camera : s.streams.get(p.id)?.camera;
    play(node.video,p.camera ? cam : null,s);
    if (!mine) play(node.audio,cam,s);
    node.avatar.hidden = !!p.camera;
    node.video.hidden = !p.camera;
    const speaking = p.mic && s.speaking.has(p.id);
    node.card.classList.toggle('speaking',speaking);
    node.state.textContent = [speaking ? 'Falando' : p.mic ? 'Microfone ligado':'Microfone desligado',
      p.screen ? 'Ao vivo':'', s.ownerId === p.id ? 'Dono':'', s.captureStates?.get(p.id)].filter(Boolean).join(' · ');
  }
  const screens = s.peers.filter(p => p.screen);
  if (!screens.some(p => p.id === s.focus)) s.focus = screens[0]?.id || null;
  for (const [id, item] of s.screenCards) if (!screens.some(p => p.id === id)) {
    item.video.srcObject = null; item.button.remove(); s.screenCards.delete(id);
  }
  for (const p of screens) {
    let item = s.screenCards.get(p.id);
    if (!item) {
      const button = make('button',undefined,'stream-card'), thumb = make('video');
      thumb.muted = true; thumb.autoplay = true; thumb.playsInline = true;
      button.append(thumb,make('span','Assistir · ' + p.nick));
      button.onclick = () => { s.focus = p.id; render(s); };
      $('streams').append(button); item = {button,video:thumb}; s.screenCards.set(p.id,item);
    }
    item.button.setAttribute('aria-pressed', String(s.focus === p.id));
    play(item.video, p.id === s.id ? local.screen : s.streams.get(p.id)?.screen,s);
  }
  $('streams').hidden = screens.length === 0;
  activeStage(s);
  updateCapture(s);
  for (const [kind,id] of [['mic','micBtn'],['camera','camBtn'],['screen','screenBtn']]) bindPressed(id,!!local[kind]);
  $('screenBtn').title = local.screen ? 'Encerrar transmissão':'Transmitir tela';
  $('screenBtn').querySelector('span').textContent = local.screen ? 'Parar transmissão':'Transmitir tela';
  const grid = document.querySelector('.voice-grid');
  const destination = document.querySelector(s.focus ? '.roster-slot' : '.call-body');
  if (grid.parentElement !== destination) {
    const next = s.focus ? null : document.querySelector('.call-controls');
    if (destination.moveBefore) destination.moveBefore(grid,next);
    else {
      destination.insertBefore(grid,next);
      for (const el of grid.querySelectorAll('audio,video')) {
        if (el.srcObject) el.play().catch(() => { if (!el.muted) s.audioUnlock.hidden = false; });
      }
    }
  }
  $('participants').classList.toggle('compact',!!s.focus);
}
function watchTrack(s,kind,stream) {
  const track = kind === 'mic' ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0];
  track?.addEventListener('ended', () => {
    if (s === call && local[kind] === stream) toggleDevice(kind,true);
  }, {once:true});
}
const setters = {mic:'setMic', camera:'setCamera', screen:'setScreen'};
async function toggleDevice(kind, forceOff = false) {
  const s = call;
  if (!s || s.busy.has(kind)) return;
  s.busy.add(kind);
  let next;
  try {
    const previous = local[kind];
    next = !previous && !forceOff ? await capture(kind):null;
    if (call !== s) { stop(next); return; }
    await s.media[setters[kind]](next);
    if (call !== s) { stop(next); return; }
    local[kind] = next; stop(previous);
    if (next) watchTrack(s,kind,next);
    Object.assign(s.peers.find(p => p.id === s.id) || {},flags());
    render(s);
    // Full snapshots are serialized so a slow request cannot undo a later toggle.
    s.stateDirty = true;
    await syncState(s);
  } catch (e) { if (next !== local[kind]) stop(next); notice(mediaError(e,kind)); }
  finally { s.busy.delete(kind); }
}
async function syncState(s) {
  if (s.syncing || !s.stateDirty || call !== s) return;
  s.syncing = true;
  try {
    while (s.stateDirty && call === s) {
      s.stateDirty = false;
      await action(s,'state',flags());
    }
  } catch (e) { s.stateDirty = true; throw e; }
  finally { s.syncing = false; }
}
function appendChat(s, event) {
  const {nick,text,time} = event.payload;
  const item = make('div',undefined,'chat-message');
  const heading = make('div');
  heading.append(make('strong',nick),make('time',new Date(time).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})));
  item.append(heading,make('p',text));
  $('messages').append(item);
  if ($('messages').children.length > 300) $('messages').firstElementChild.remove();
  $('messages').scrollTop = $('messages').scrollHeight;
  if ($('chatPanel').hidden && event.from !== s.id) {
    $('chatBtn').classList.add('unread'); $('chatBtn').title = 'Nova mensagem no chat';
  }
}
async function poll(s) {
  let failed = 0;
  while (call === s) {
    try {
      const result = await api('/' + s.code + '/poll?after=' + s.cursor,undefined,s);
      if (call !== s) return;
      s.peers = result.peers; s.ownerId = result.ownerId; s.locked = result.locked;
      s.owner = s.ownerId === s.id;
      $('moderation').hidden = !s.owner;
      const mine = s.peers.find(p => p.id === s.id);
      if (mine) Object.assign(mine,flags());
      $('roomTitle').textContent = result.name;
      $('roomStatus').textContent = s.peers.length + (s.peers.length === 1 ? ' participante':' participantes');
      $('lockBtn').textContent = s.locked ? 'Desbloquear entradas':'Bloquear entradas';
      await s.media.setPeers(s.peers.filter(p => p.id !== s.id).map(p => p.id));
      if (call !== s) return;
      render(s);
      for (const event of result.events) {
        if (event.seq <= s.cursor) continue;
        if (event.type === 'signal' && s.peers.some(p => p.id === event.from)) {
          if (typeof event.payload?.captureStatus === 'string') {
            (s.captureStates ??= new Map()).set(event.from,event.payload.captureStatus.slice(0,64)); render(s);
          } else try { await s.media.signal(event.from,event.payload); }
          catch { if (call === s) notice('Falha ao negociar a mídia com um participante.'); }
        } else if (event.type === 'chat') appendChat(s,event);
        s.cursor = event.seq;
      }
      s.cursor = result.cursor;
      await syncState(s);
      failed = 0;
    } catch (e) {
      if (call !== s) return;
      if ([401,403,404,410].includes(e.status)) { leaveLocal(s); notice(e.message); return; }
      $('roomStatus').textContent = 'Reconectando à sala…';
      if (++failed === 2) notice('Conexão instável. Tentando reconectar.');
    }
    await delay(failed ? Math.min(5000,1000 * failed):750);
  }
}
async function join(event) {
  event.preventDefault();
  const d = draft;
  if (!d || d.joining) return;
  d.joining = true;
  $('prejoinSubmit').disabled = true;
  $('watchOnly').disabled = true;
  $('prejoinCancel').disabled = true;
  stylePreview();
  let session;
  let micNotice;
  try {
    if (!window.RTCPeerConnection) throw new Error('Abra o convite em um navegador com suporte a WebRTC.');
    const nick = $('nickInput').value.trim();
    if (!nick) throw new Error('Escolha um apelido para a call.');
    if (!$('watchOnly').checked && d.useMic && !local.mic) {
      try { local.mic = await capture('mic'); }
      catch (e) { micNotice = mediaError(e,'mic') + ' Você entrou com o microfone desligado.'; }
    }
    const body = {nick,password:$('passwordInput').value,...flags()};
    if (!d.code) Object.assign(body,{name:$('roomName').value.trim(),visibility:$('visibility').value});
    session = await api(d.code ? '/' + d.code + '/join' : '',body);
    const s = call = {...session, peers:[{id:session.id,nick,...flags()}], ownerId:session.owner ? session.id:null,
      cards:new Map(), screenCards:new Map(), streams:new Map(), volumes:new Map(), speaking:new Set(),
      busy:new Set(), screenVolumes:new Map(), cursor:0, focus:null, locked:false, stateDirty:false};
    const unlock = s.audioUnlock = make('button','Ativar áudio da sala','audio-unlock');
    unlock.hidden = true; $('roomStatus').after(unlock);
    unlock.onclick = async () => {
      const elements = [...$('participants').querySelectorAll('audio'),$('stageVideo')].filter(el => el.srcObject);
      const played = await Promise.allSettled(elements.map(el => el.play()));
      unlock.hidden = played.every(r => r.status === 'fulfilled');
    };
    s.media = new MediaRoom({self:s.id, iceServers:s.iceServers,
      sendSignal:(to,payload) => call === s ? action(s,'signal',{to,payload}):Promise.resolve(),
      onMedia:(id,media) => { if (call === s) { s.streams.set(id,media); render(s); } },
      onSpeaking:(id,yes) => {
        if (call !== s) return;
        const had = s.speaking.has(id);
        if (yes) s.speaking.add(id); else s.speaking.delete(id);
        if (had !== yes) render(s);
      }, onError:msg => { if (call === s) notice(msg); }});
    for (const kind of ['mic','camera']) if (local[kind]) {
      await s.media[setters[kind]](local[kind]); watchTrack(s,kind,local[kind]);
    }
    try { localStorage.setItem(nickKey,nick); } catch {}
    draft = null; stopMeter();
    $('previewVideo').srcObject = null; $('prejoin').close();
    $('lobby').hidden = true; $('room').hidden = false;
    $('roomTitle').textContent = body.name || 'Sala ' + s.code; $('roomCode').textContent = s.code;
    $('roomStatus').textContent = 'Conectando…'; $('moderation').hidden = !s.owner;
    $('chatPanel').hidden = !matchMedia('(min-width: 860px)').matches;
    $('chatBtn').classList.remove('unread'); bindPressed('chatBtn',!$('chatPanel').hidden);
    $('chatInput').value = ''; $('messages').replaceChildren();
    const url = new URL(location.href); url.searchParams.set('sala',s.code); history.replaceState(null,'',url);
    render(s); poll(s);
    if (micNotice) notice(micNotice);
  } catch (e) {
    if (session) { action(session,'leave',{}).catch(() => {}); if (call) leaveLocal(call); }
    notice(e.message);
  } finally {
    if (draft === d) { d.joining = false; $('prejoinSubmit').disabled = false; $('watchOnly').disabled = false; $('prejoinCancel').disabled = false; stylePreview(); }
  }
}
function leaveLocal(s) {
  if (s !== call) return;
  stopCapture(s);
  call = null; s.media?.close(); clearLocal(); s.audioUnlock?.remove();
  for (const el of $('room').querySelectorAll('video,audio')) el.srcObject = null;
  $('participants').replaceChildren(); $('streams').replaceChildren(); $('stage').hidden = true;
  $('room').hidden = true; $('lobby').hidden = false;
  const url = new URL(location.href); url.searchParams.delete('sala'); history.replaceState(null,'',url);
  publicRooms();
}
$('createBtn').onclick = () => openDraft();
$('joinForm').onsubmit = e => { e.preventDefault(); checkCode($('codeInput').value); };
$('refreshRooms').onclick = publicRooms;
$('testMic').onclick = () => preview('mic'); $('testCam').onclick = () => preview('camera');
$('watchOnly').onchange = () => { if ($('watchOnly').checked) clearLocal(); stylePreview(); };
$('prejoinCancel').onclick = closeDraft;
$('prejoin').addEventListener('cancel',e => { e.preventDefault(); closeDraft(); });
$('prejoinForm').onsubmit = join;
for (const [id,kind] of [['micBtn','mic'],['camBtn','camera'],['screenBtn','screen']]) $(id).onclick = () => toggleDevice(kind);
$('chatBtn').onclick = () => {
  $('chatPanel').hidden = !$('chatPanel').hidden;
  bindPressed('chatBtn',!$('chatPanel').hidden);
  $('chatBtn').classList.remove('unread'); $('chatBtn').title = 'Chat';
  if (!$('chatPanel').hidden) { $('chatInput').focus(); $('messages').scrollTop = $('messages').scrollHeight; }
};
$('chatForm').onsubmit = async e => {
  e.preventDefault(); const input = $('chatInput'), text = input.value.trim(), s = call;
  if (!text || !s || input.readOnly) return;
  input.readOnly = true;
  try { await action(s,'chat',{text}); if (call === s) input.value = ''; }
  catch (error) { notice(error.message); } finally { input.readOnly = false; }
};
function playLiveSound() {
  const s = call;
  if (!s?.focus || s.focus === s.id) return;
  const video = $('stageVideo');
  if (!video.srcObject) return;
  video.muted = false;
  video.play().catch(() => notice('O navegador bloqueou o som. Clique em Ouvir transmissão novamente.'));
}
$('listenLive').onclick = () => {
  if (!call?.focus) return;
  if (Number($('liveVolume').value) === 0) {
    $('liveVolume').value = 100;
    $('liveVolume').oninput();
  } else playLiveSound();
};
$('liveVolume').oninput = () => {
  if (!call?.focus) return;
  const volume = Number($('liveVolume').value) / 100;
  call.screenVolumes.set(call.focus,volume);
  $('stageVideo').volume = volume;
  playLiveSound();
};
$('fullscreenBtn').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if ($('stageVideo').requestFullscreen) await $('stageVideo').requestFullscreen();
    else if ($('stageVideo').webkitEnterFullscreen) $('stageVideo').webkitEnterFullscreen();
    else notice('Tela cheia indisponível neste navegador.');
  } catch { notice('O navegador não permitiu abrir em tela cheia.'); }
};
$('copyInvite').onclick = async () => {
  if (!call) return;
  const url = new URL(location.pathname,location.origin);
  if (['vhzzinx.github.io','shadow-live.onrender.com'].includes(location.hostname)) {
    url.href = 'https://shadow-live.onrender.com/convite/' + call.code;
  } else url.searchParams.set('sala',call.code);
  try { await navigator.clipboard.writeText(url.href); notice('Convite copiado para compartilhar no Discord.'); }
  catch { window.prompt('Copie este convite para compartilhar:',url.href); }
};
$('leaveBtn').onclick = () => {
  const s = call; if (!s) return;
  action(s,'leave',{}).catch(() => {}); leaveLocal(s);
};
$('lockBtn').onclick = async () => {
  const s = call; if (!s?.owner || $('lockBtn').disabled) return;
  $('lockBtn').disabled = true;
  try { const locked = !s.locked; await action(s,'lock',{locked}); s.locked = locked;
    $('lockBtn').textContent = locked ? 'Desbloquear entradas':'Bloquear entradas'; }
  catch (e) { notice(e.message); } finally { $('lockBtn').disabled = false; }
};
$('endBtn').onclick = async () => {
  const s = call;
  if (!s?.owner || !window.confirm('Encerrar esta sala e desconectar todos os participantes?')) return;
  try { await action(s,'close',{}); leaveLocal(s); notice('Sala encerrada.'); }
  catch (e) { notice(e.message); }
};
window.addEventListener('pagehide',() => {
  const s = call;
  if (s) {
    api('/' + s.code + '/leave',{},s,{keepalive:true}).catch(() => {});
    stopCapture(s);
  call = null; s.media.close();
  }
  clearLocal();
});
window.addEventListener('pageshow',e => { if (e.persisted) location.reload(); });
publicRooms();
setInterval(() => { if (!document.hidden && !call && !draft && !$('refreshRooms').disabled) publicRooms(); },15000);
const invite = new URL(location.href).searchParams.get('sala');
if (invite) checkCode(invite);
else if (new URL(location.href).searchParams.get('criar') === '1') openDraft();

// Chromium and Firefox emit streaming WebM. Keep complete encoded blocks so
// exports can begin at a keyframe with fresh cluster timestamps.
function ebmlField(bytes, offset) {
  function width(i, limit) {
    for (let n=1; n<=limit; n++) if (bytes[i] & (256 >> n)) return n;
    return 0;
  }
  const idWidth=width(offset,4), sizeAt=offset+idWidth, n=width(sizeAt,8);
  if (!idWidth || !n || sizeAt+n>bytes.length) return null;
  let id=0, size=bytes[sizeAt] & (255 >> n);
  for (let i=0;i<idWidth;i++) id=id*256+bytes[offset+i];
  for (let i=1;i<n;i++) size=size*256+bytes[sizeAt+i];
  return {id,size,start:sizeAt+n};
}
function ebmlChildren(bytes) {
  const fields=[];
  for(let i=0;i<bytes.length;) {
    const f=ebmlField(bytes,i);
    if (!f || f.start+f.size>bytes.length) break;
    fields.push([f.id,bytes.subarray(f.start,f.start+f.size)]); i=f.start+f.size;
  }
  return fields;
}
const unsigned = bytes => bytes.reduce((total,b)=>total*256+b,0);
class ReplayWindow {
  pending=new Uint8Array(); header=[]; blocks=[]; clusterTime=0; tickMs=1;
  push(chunk) {
    const bytes=new Uint8Array(this.pending.length+chunk.length);
    bytes.set(this.pending); bytes.set(chunk,this.pending.length);
    let i=0;
    while(i<bytes.length) {
      const f=ebmlField(bytes,i); if(!f) break;
      if(f.id===0x18538067 || f.id===0x1f43b675) {
        if(f.id===0x18538067) this.header.push(new Uint8Array([0x18,0x53,0x80,0x67,0xff]));
        i=f.start; continue;
      }
      const end=f.start+f.size; if(end>bytes.length) break;
      const data=bytes.subarray(f.start,end);
      if([0x1a45dfa3,0x1549a966,0x1654ae6b].includes(f.id)) {
        this.header.push(bytes.slice(i,end));
        if(f.id===0x1549a966) for(const [id,value] of ebmlChildren(data)) {
          if(id===0x2ad7b1) this.tickMs=unsigned(value)/1e6;
        }
        if(f.id===0x1654ae6b) for(const [id,entry] of ebmlChildren(data)) {
          const track=new Map(ebmlChildren(entry));
          if(id===0xae && unsigned(track.get(0x83)||[])===1) this.video=unsigned(track.get(0xd7));
        }
      } else if(f.id===0xe7) this.clusterTime=unsigned(data);
      else if(f.id===0xa3 || f.id===0xa0) {
        const group=f.id===0xa0?new Map(ebmlChildren(data)):null;
        const block=group?group.get(0xa1):data;
        if(!block || block.length<4){i=end;continue;}
        const frame=block.slice();
        if(group && !group.has(0xfb))frame[3]|=128;
        const rel=new DataView(frame.buffer,frame.byteOffset).getInt16(1);
        const time=this.clusterTime+rel;
        this.blocks.push({time,key:(frame[0]&127)===this.video && !!(frame[3]&128),data:frame});
      }
      i=end;
    }
    this.pending=bytes.slice(i);
    const cutoff=(this.blocks.at(-1)?.time||0)-35000/this.tickMs;
    let drop=0; while(drop<this.blocks.length && this.blocks[drop].time<cutoff) drop++;
    if(drop) this.blocks.splice(0,drop);
  }
  export() {
    const cutoff=(this.blocks.at(-1)?.time||0)-30000/this.tickMs;
    const start=this.blocks.findIndex(b=>b.key && b.time>=cutoff);
    if(start<0) throw Error('Aguarde alguns segundos para salvar o primeiro clipe.');
    const base=this.blocks[start].time, parts=[...this.header];
    let cluster=-Infinity;
    for (const block of this.blocks.slice(start)) {
      const time=Math.max(0,block.time-base);
      if(time-cluster>30000 || cluster===-Infinity) {
        cluster=time;
        parts.push(Uint8Array.of(0x1f,0x43,0xb6,0x75,0xff,0xe7,0x84,time>>>24,time>>>16,time>>>8,time));
      }
      const n=block.data.length;
      parts.push(Uint8Array.of(0xa3,0x10|(n>>>24),n>>>16,n>>>8,n,block.data[0],(time-cluster)>>>8,time-cluster),block.data.subarray(3));
    }
    return new Blob(parts,{type:'video/webm'});
  }
}
function saveVideo(blob,kind) {
  if(!blob.size) {notice('Nenhum quadro de vídeo foi recebido.');return;}
  const url=URL.createObjectURL(blob), link=document.createElement('a');
  link.href=url; link.download='SHADOW-'+kind+'-'+new Date().toISOString().replace(/[:.]/g,'-')+(blob.type.includes('mp4')?'.mp4':'.webm');
  document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function stopCapture(s) {
  const c=s.capture; if(!c) return;
  s.capture=null;
  for(const rec of [c.full,c.replay]) if(rec && rec.state!=='inactive') rec.stop();
  for(const node of c.sources.values()) node.disconnect();
  c.mix.disconnect(); c.mix.stream.getTracks().forEach(t=>t.stop());
}
function updateCapture(s) {
  const video=$('stageVideo').srcObject?.getVideoTracks()[0];
  if(s.capture && (s.focus!==s.capture.focus || video!==s.capture.video || video.readyState==='ended')) stopCapture(s);
  const c=s.capture;
  if(c) {
    const screen=$('stageVideo').srcObject;
    const sources=[screen,...s.peers.filter(p=>p.mic).map(p=>p.id===s.id?local.mic:s.streams.get(p.id)?.camera)];
    const tracks=new Set(sources.flatMap(stream=>stream?.getAudioTracks()||[]).filter(t=>t.readyState==='live'));
    for(const [track,node] of c.sources) if(!tracks.has(track)) {node.disconnect();c.sources.delete(track);}
    for(const track of tracks) if(!c.sources.has(track)) {
      const node=s.media.audio.createMediaStreamSource(new MediaStream([track]));
      node.connect(c.mix); c.sources.set(track,node);
    }
  }
  const status=[c?.full?'Gravação ativa':'',c?.replay?'Clipes ativos':''].filter(Boolean).join(' · ');
  (s.captureStates??=new Map()).set(s.id,status);
  s.captureSent??=new Map();
  for(const p of s.peers) if(p.id!==s.id && (s.captureSent.get(p.id)||'')!==status) {
    s.captureSent.set(p.id,status);
    action(s,'signal',{to:p.id,payload:{captureStatus:status}}).catch(()=>{if(s.captureSent.get(p.id)===status)s.captureSent.set(p.id,'?');});
  }
  $('recordCall').textContent=c?.full?'⏹ Salvar gravação':'⏺ Gravar';
  $('recordCall').setAttribute('aria-pressed',String(!!c?.full));
  $('clipCall').textContent=c?.replay?'✂ Clipar 30s':'✂ Ativar clipes';
  $('disableClips').hidden=!c?.replay;
}
function recordingFormat(replay) {
  const formats=['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus'];
  if(!replay) formats.push('video/mp4','video/webm');
  return formats.find(t=>window.MediaRecorder?.isTypeSupported(t));
}
function captureAction(mode) {
  const s=call; if(!s) return;
  try {
    let c=s.capture;
    if(mode==='disable' || (mode==='full' && c?.full)) {
      const key=mode==='disable'?'replay':'full';
      if(c?.[key]) {c[key].stop();c[key]=null;}
    } else if(mode==='replay' && c?.replay) {
      saveVideo(c.buffer.export(),'clipe'); return;
    } else {
      const mimeType=recordingFormat(mode==='replay'), ctx=s.media.audio;
      if(!mimeType || !ctx) throw Error('Este navegador não oferece este recurso. Tente no Chrome ou Edge atualizado.');
      const video=$('stageVideo').srcObject?.getVideoTracks()[0];
      if(!video || video.muted || video.readyState!=='live') throw Error('Aguarde a imagem da transmissão.');
      ctx.resume().catch(()=>notice('Toque na página para liberar o áudio.'));
      if(!c) {
        c=s.capture={focus:s.focus,video,sources:new Map(),mix:ctx.createMediaStreamDestination()};
        updateCapture(s);
      }
      const stream=new MediaStream([video,...c.mix.stream.getAudioTracks()]);
      const rec=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:2500000,videoKeyFrameIntervalDuration:1000});
      if(mode==='full') {
        const chunks=[];
        rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
        rec.onstop=()=>saveVideo(new Blob(chunks,{type:rec.mimeType}),'gravacao');
      } else {
        const buffer=c.buffer=new ReplayWindow(); let queue=Promise.resolve();
        rec.ondataavailable=e=>{queue=queue.then(async()=>buffer.push(new Uint8Array(await e.data.arrayBuffer()))).catch(()=>notice('Falha ao preparar o clipe.'));};
      }
      rec.onerror=()=>notice('O navegador interrompeu a captura.');
      rec.addEventListener('stop',()=>{if(s.capture===c && c[mode]===rec){c[mode]=null;if(!c.full&&!c.replay)stopCapture(s);render(s);}});
      rec.start(500); c[mode]=rec;
    }
    if(c && !c.full && !c.replay) stopCapture(s);
  } catch(e) {
    if(s.capture && !s.capture.full && !s.capture.replay)stopCapture(s);
    notice(e.message);
  }
  render(s);
}
$('recordCall').onclick=()=>captureAction('full');
$('clipCall').onclick=()=>captureAction('replay');
$('disableClips').onclick=()=>captureAction('disable');
