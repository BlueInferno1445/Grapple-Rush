// ---------- networking: Supabase Realtime for lobby signalling, WebRTC data channels for gameplay ----------
// Fill these in from your Supabase project (Project Settings > API). The anon key is safe to ship in a public page.
const NET_CONFIG = {
  SUPABASE_URL: 'https://spddyfbeblqiwkjcvjsv.supabase.co',          // e.g. https://abcdxyz.supabase.co
  SUPABASE_ANON_KEY: 'sb_publishable_vMXVBOE18hMI-iN3LyT-HQ_d37rOkGi',
  ICE: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
  // Optional relay for networks that block direct connections. Sign up free at metered.ca (Open Relay, 20 GB/month),
  // then paste the credentials URL from your dashboard, e.g. https://yourapp.metered.live/api/v1/turn/credentials?apiKey=KEY
  TURN_CREDENTIALS_URL: 'https://YOUR_APP.metered.live/api/v1/turn/credentials?apiKey=9231269c529b665c52e49f0436c5a63b249c',
  MAX_PLAYERS: 8,
};

// fetch relay servers once per join; if it fails we carry on with direct connections only
async function loadIce() {
  Net.ice = NET_CONFIG.ICE; Net.relay = false;
  if (!NET_CONFIG.TURN_CREDENTIALS_URL) return;
  try {
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch(NET_CONFIG.TURN_CREDENTIALS_URL, { signal: ctl.signal });
    clearTimeout(to);
    const servers = await res.json();
    if (Array.isArray(servers) && servers.length) { Net.ice = NET_CONFIG.ICE.concat(servers); Net.relay = true; }
  } catch (e) { console.warn('Relay servers unavailable', e); }
}

const Net = {
  on: false, id: '', name: '', isHost: false, hostId: '', code: '', mode: '',
  peers: new Map(), channel: null, client: null, handler: null, onPeerOpen: null, onPeerLeave: null,
  dmgBatch: {}, hitBatch: {}, epBatch: [],
};

function netConfigured() { return !NET_CONFIG.SUPABASE_URL.startsWith('YOUR') && !NET_CONFIG.SUPABASE_ANON_KEY.startsWith('YOUR'); }

function loadSupabase() {
  if (window.supabase) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
    s.onload = res; s.onerror = () => rej(new Error('Could not load the Supabase library. Multiplayer needs the hosted (GitHub Pages) version.'));
    document.head.appendChild(s);
  });
}

function sendSig(m) { Net.channel && Net.channel.send({ type: 'broadcast', event: 'sig', payload: m }); }
function netStatus(stage, text) { Net.stage = stage; Net.onStatus && Net.onStatus(stage, text); }

// Hidden tabs get throttled and, if idle long enough, frozen, so a host waiting in a background tab stops
// answering join requests. Holding a Web Lock keeps the browser from freezing the page while we're online.
function holdAwake() {
  if (!navigator.locks || Net.releaseLock) return;
  navigator.locks.request('grapple-rush-awake-' + Net.id, () => new Promise(res => { Net.releaseLock = res; })).catch(() => {});
}

// Join (or create) a lobby channel. Existing members open a WebRTC connection to each newcomer.
async function netJoin(code, name, asHost, mode) {
  if (!netConfigured()) throw new Error('Multiplayer is not set up yet: add your Supabase URL and anon key at the top of net.js.');
  netStatus('load', 'Loading multiplayer…');
  await Promise.all([loadSupabase(), loadIce()]);
  // worker: Supabase's keep-alive pings run in a web worker, so a background tab doesn't get dropped from the lobby server
  Net.client = Net.client || window.supabase.createClient(NET_CONFIG.SUPABASE_URL, NET_CONFIG.SUPABASE_ANON_KEY, { realtime: { worker: true } });
  Object.assign(Net, { on: true, id: Math.random().toString(36).slice(2, 10), name, isHost: asHost, hostId: '', code, mode });
  if (asHost) Net.hostId = Net.id;
  holdAwake();
  netStatus('server', 'Reaching the lobby server…');
  const ch = Net.client.channel('grapple-rush-' + code, { config: { broadcast: { self: false } } });
  ch.on('broadcast', { event: 'sig' }, ({ payload }) => onSignal(payload));
  await new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('Timed out reaching the lobby server. Check your internet connection, then try again.')), 10000);
    ch.subscribe((st, err) => {
      if (st === 'SUBSCRIBED') { clearTimeout(to); res(); }
      else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') { clearTimeout(to); rej(new Error('Could not reach the lobby server' + (err && err.message ? ': ' + err.message : '.'))); }
    });
  });
  Net.channel = ch;
  if (asHost) return netStatus('ready', 'Lobby open');
  netStatus('hello', 'Lobby server reached. Asking the host…');
  // keep asking until the host answers, in case it missed the first request (stops as soon as an offer arrives)
  const hello = () => sendSig({ type: 'hello', from: Net.id, name, host: false });
  hello();
  Net.helloTimer = setInterval(() => { if (!Net.on || Net.stage !== 'hello') return clearInterval(Net.helloTimer); hello(); }, 2500);
}

function netLeave() {
  clearInterval(Net.helloTimer);
  if (Net.releaseLock) { Net.releaseLock(); Net.releaseLock = null; }
  for (const p of Net.peers.values()) { try { p.pc.close(); } catch (e) {} }
  Net.peers.clear();
  if (Net.channel) { try { Net.client.removeChannel(Net.channel); } catch (e) {} }
  Object.assign(Net, { on: false, channel: null, isHost: false, hostId: '', stage: '', dmgBatch: {}, hitBatch: {}, epBatch: [] });
}

function makePeer(pid, name) {
  const pc = new RTCPeerConnection({ iceServers: Net.ice || NET_CONFIG.ICE });
  const peer = { id: pid, name, pc, u: null, r: null, open: false, pendingIce: [], last: performance.now(), made: performance.now(), cands: new Set() };
  // remember which kinds of route we found (host = local network, srflx = via STUN, relay = via TURN) for error messages
  pc.onicecandidate = e => { if (e.candidate) { peer.cands.add(e.candidate.type || 'other'); sendSig({ type: 'ice', to: pid, from: Net.id, cand: e.candidate }); } };
  pc.ondatachannel = e => attachChannel(peer, e.channel);
  pc.onconnectionstatechange = () => {
    if (!Net.isHost && pid === Net.hostId && !peer.open) {
      if (pc.connectionState === 'connecting') netStatus('ice', 'Host found. Opening a direct connection…');
      if (pc.connectionState === 'failed') netStatus('failed', iceFailText(peer));
    }
    if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && Net.peers.get(pid) === peer) dropPeer(pid);
  };
  Net.peers.set(pid, peer);
  return peer;
}

function iceFailText(peer) {
  const c = peer ? [...peer.cands] : [];
  const routes = c.length ? c.join(', ') : 'none';
  let hint;
  if (!c.length) hint = 'Your browser found no network routes at all, which usually means WebRTC is blocked (a VPN, an extension, a privacy setting or antivirus).';
  else if (!c.includes('srflx') && !c.includes('relay')) hint = 'The public route finder (STUN) could not be reached, so this network is probably blocking it (common on school and work Wi-Fi).';
  else if (!Net.relay) hint = 'This network pair needs a relay server, which isn\'t set up yet.';
  else hint = 'Even the relay failed, so the relay credentials may have expired or run out.';
  return 'Found the host, but couldn\'t open a connection. ' + hint + ' (Routes found: ' + routes + '.)';
}

function attachChannel(peer, dc) {
  dc.onopen = () => {
    if (dc.label === 'u') peer.u = dc; else peer.r = dc;
    if (peer.u && peer.r && !peer.open) { peer.open = true; Net.onPeerOpen && Net.onPeerOpen(peer); }
  };
  dc.onmessage = e => { peer.last = performance.now(); let m; try { m = JSON.parse(e.data); } catch (err) { return; } Net.handler && Net.handler(peer, m); };
  dc.onclose = () => { if (Net.peers.get(peer.id) === peer) dropPeer(peer.id); };
}

async function offerTo(pid, name) {
  const peer = makePeer(pid, name);
  attachChannel(peer, peer.pc.createDataChannel('u', { ordered: false, maxRetransmits: 0 }));
  attachChannel(peer, peer.pc.createDataChannel('r'));
  await peer.pc.setLocalDescription(await peer.pc.createOffer());
  sendSig({ type: 'offer', to: pid, from: Net.id, name: Net.name, host: Net.isHost, sdp: peer.pc.localDescription });
}

async function onSignal(m) {
  if (!Net.on || (m.to && m.to !== Net.id) || m.from === Net.id) return;
  try {
    if (m.type === 'hello') {
      // repeated requests: ignore while a connection to them is open or still being set up
      const existing = Net.peers.get(m.from);
      const st = existing && existing.pc.connectionState;
      if (existing && (existing.open || (st !== 'failed' && st !== 'closed' && performance.now() - existing.made < 20000))) return;
      if (existing) { Net.peers.delete(m.from); try { existing.pc.close(); } catch (e) {} }
      if (Net.peers.size + 1 >= NET_CONFIG.MAX_PLAYERS) { if (Net.isHost) sendSig({ type: 'full', to: m.from, from: Net.id }); return; }
      await offerTo(m.from, m.name);
    } else if (m.type === 'offer') {
      // two peers offering to each other at once: the lower id wins, the other drops its own offer
      const existing = Net.peers.get(m.from);
      if (existing && existing.pc.signalingState === 'have-local-offer') {
        if (Net.id < m.from) return;
        Net.peers.delete(m.from); try { existing.pc.close(); } catch (e) {}
      } else if (existing && existing.pc.remoteDescription) {
        // a fresh offer from a new connection attempt: discard the stale one instead of renegotiating it
        Net.peers.delete(m.from); try { existing.pc.close(); } catch (e) {}
      }
      const peer = Net.peers.get(m.from) || makePeer(m.from, m.name);
      if (m.host) { Net.hostId = m.from; if (Net.stage === 'hello') netStatus('offer', 'Host answered. Connecting…'); }
      await peer.pc.setRemoteDescription(m.sdp);
      for (const c of peer.pendingIce) await peer.pc.addIceCandidate(c);
      peer.pendingIce = [];
      await peer.pc.setLocalDescription(await peer.pc.createAnswer());
      sendSig({ type: 'answer', to: m.from, from: Net.id, sdp: peer.pc.localDescription });
    } else if (m.type === 'answer') {
      const peer = Net.peers.get(m.from); if (!peer) return;
      await peer.pc.setRemoteDescription(m.sdp);
      for (const c of peer.pendingIce) await peer.pc.addIceCandidate(c);
      peer.pendingIce = [];
    } else if (m.type === 'ice') {
      const peer = Net.peers.get(m.from); if (!peer) return;
      if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(m.cand); else peer.pendingIce.push(m.cand);
    } else if (m.type === 'full') {
      Net.onFull && Net.onFull();
    }
  } catch (err) { console.warn('signal error', err); if (!Net.isHost && Net.stage !== 'ready') netStatus(Net.stage, 'Connection error: ' + err.message); }
}

function dropPeer(pid) {
  const p = Net.peers.get(pid); if (!p) return;
  Net.peers.delete(pid);
  try { p.pc.close(); } catch (e) {}
  Net.onPeerLeave && Net.onPeerLeave(pid);
}

// ---------- sending ----------
function sendTo(pid, m, reliable = true) {
  const p = Net.peers.get(pid); if (!p || !p.open) return;
  const dc = reliable ? p.r : p.u;
  if (dc && dc.readyState === 'open') dc.send(JSON.stringify(m));
}
function sendAll(m, reliable = true) {
  if (!Net.on) return;
  const s = JSON.stringify(m);
  for (const p of Net.peers.values()) {
    const dc = reliable ? p.r : p.u;
    if (p.open && dc && dc.readyState === 'open') dc.send(s);
  }
}
// to the host; if we are the host, handle it locally
function sendHost(m) {
  if (Net.isHost) Net.handler && Net.handler({ id: Net.id, self: true }, m);
  else sendTo(Net.hostId, m);
}
// generic game event: no-op in solo
function netEmit(m, reliable = true) { if (Net.on) sendAll(m, reliable); }
