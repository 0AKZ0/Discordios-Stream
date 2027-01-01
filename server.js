const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const crypto = require('crypto');
const zlib = require('zlib');
const { bucket, windowCounter, clientIp } = require('./lib/limites');
const { writeJson, readJson, hashPassword, checkPassword, isOldHash } = require('./lib/dados');
const { identity, uniqueName, relayCandidate, relaySdp } = require('./lib/pessoas');

// Lê o .env (se existir) — credenciais de TURN e ajustes ficam fora do código
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch {}

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);
const DATA_DIR = process.env.DATA_DIR || __dirname; // onde ficam rooms.json e visits.json
const PUBLIC = path.join(__dirname, 'public');

const isHttps = (req) => req.secure || (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';

// Só código do próprio site roda; imagens de fora só do GIPHY e do Discord
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
  "img-src 'self' data: blob: https://*.giphy.com https://cdn.discordapp.com",
  "connect-src 'self' WS_HOST", "media-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
app.use((req, res, next) => {
  // Safari antigo não aceita WebSocket só com 'self': precisa do endereço completo
  const host = /^[\w.-]+(:\d+)?$/.test(req.headers.host || '') ? req.headers.host : '';
  res.set({
    'Content-Security-Policy': CSP.replace(' WS_HOST', host && ` ws://${host} wss://${host}`),
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self), display-capture=(self)',
  });
  if (isHttps(req)) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
});

// Cada versão dos scripts tem endereço próprio (?v=): atualização nunca mistura
// arquivo novo com antigo do cache, e o que não mudou não é baixado de novo
const scripts = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.js')).sort();
const BUILD = scripts.reduce((h, f) => h.update(fs.readFileSync(path.join(PUBLIC, f))), crypto.createHash('sha256'))
  .digest('hex').slice(0, 12);
const indexHtml = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
  .replace(/(<script src=")([\w.-]+\.js)"/g, `$1$2?v=${BUILD}"`);
app.get(['/', '/index.html'], (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(indexHtml));

// Contador de visitas — persistido em disco, conta 1x por IP a cada 12h
const VISITS_FILE = path.join(DATA_DIR, 'visits.json');
let visitCount = readJson(VISITS_FILE)?.count || 0;
let visitDirty = false;
const visitors = windowCounter(1, 12 * 60 * 60 * 1000);
const hiddenVisits = bucket(20, 1 / 30); // hospedagem que esconde o IP: só segura o ritmo
app.get('/api/visit', (req, res) => {
  const { ip, shared } = clientIp(req);
  if (!req.query.peek && (shared ? hiddenVisits() : !visitors.blocked(ip))) { // ?peek=1 só lê
    if (!shared) visitors.hit(ip);
    visitCount++;
    visitDirty = true;
  }
  res.set('Cache-Control', 'no-store').json({ count: visitCount });
});
// Grava em lote a cada 30s (evita I/O a cada acesso)
setInterval(() => {
  if (!visitDirty) return;
  visitDirty = false;
  writeJson(VISITS_FILE, { count: visitCount });
}, 30000);

// Emojis em imagem (Twemoji 14.0.2, CC-BY 4.0 — ver assets/LICENCAS.md), num arquivo só
const emojis = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'assets', 'emojis.json.gz'))));
app.get('/emoji/:file', (req, res) => {
  const code = req.params.file.replace(/\.svg$/, '');
  if (!Object.hasOwn(emojis, code)) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=2592000').type('svg').send(emojis[code]);
});

app.use(express.static(PUBLIC, {
  setHeaders(res, file) {
    if (res.req.query.v === BUILD) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    else if (/\.(woff2|webp)$/.test(file)) res.set('Cache-Control', 'public, max-age=2592000');
  },
}));

// rooms: Map<roomId, { hostId, peers: Map, streamers: Set, password, used, createdAt, lastActive }>
// used: já teve gente de verdade (2 pessoas juntas ou 5 min de uso) — ver evictRoom
const rooms = new Map();
const ROOMS_FILE = path.join(DATA_DIR, 'rooms.json');
const ROOM_TTL = (+process.env.ROOM_TTL_DAYS || 7) * 24 * 60 * 60 * 1000; // dias sem uso → expira (padrão: 7)
const UNUSED_TTL = 2 * 60 * 60 * 1000; // criada e abandonada: 2h
const newRoom = (r = {}) => ({
  hostId: null,
  peers: new Map(),
  streamers: new Set(),
  voicers: new Set(),
  okIps: new Set(), // quem já acertou a senha (só em memória)
  owner: r.owner?.key ? r.owner : null,          // { key, did }: quem criou (navegador e conta do Discord)
  bans: Array.isArray(r.bans) ? r.bans : [],     // [{ id, key, did, name }]
  hidden: !!r.hidden,   // fora da lista: só por convite
  relay: !!r.relay,     // modo privado: vídeo e voz sempre pelo TURN
  locked: false,        // trancada: só volta quem já estava
  members: new Set(),   // chaves de quem já entrou (pra voltar com a sala trancada)
  kicked: new Map(),    // chave → até quando não pode voltar
  banIps: new Map(),    // IP bloqueado por 24h; nunca vai pro disco
  password: r.password || null,
  used: r.used ?? false,
  createdAt: r.createdAt || Date.now(),
  lastActive: r.lastActive || Date.now(),
});

// Restaura salas salvas em disco (as gravadas antes do campo "used" contam como usadas)
const saved = readJson(ROOMS_FILE);
for (const r of Array.isArray(saved) ? saved : []) {
  if (r?.name) rooms.set(String(r.name), newRoom({ ...r, used: r.used ?? true }));
}
if (rooms.size) console.log(`  ${rooms.size} sala(s) restaurada(s) do rooms.json`);

// Salva salas em disco (debounced — só dados persistentes, sem peers/ws)
let saveTimer;
const writeRooms = () => writeJson(ROOMS_FILE, [...rooms.entries()].map(([name, r]) => ({
  name, password: r.password, used: r.used, owner: r.owner, bans: r.bans, hidden: r.hidden, relay: r.relay, createdAt: r.createdAt, lastActive: r.lastActive,
})));
function saveRooms() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeRooms, 1000);
}

function saveAll() {
  clearTimeout(saveTimer);
  writeRooms();
  if (visitDirty) writeJson(VISITS_FILE, { count: visitCount });
}
// Desligamento (deploy/restart): grava o que ainda estava na fila
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { saveAll(); process.exit(0); });
// Erro não previsto: registra, salva e sai — a hospedagem reinicia num estado limpo
for (const ev of ['uncaughtException', 'unhandledRejection']) {
  process.once(ev, (e) => { console.error(`${ev}:`, e); saveAll(); process.exit(1); });
}

// Limpa salas inativas (checa no boot e depois a cada CLEANUP_MINUTES, padrão 10min)
const CLEANUP_MS = (+process.env.CLEANUP_MINUTES || 10) * 60 * 1000;
function cleanupRooms() {
  const now = Date.now();
  let changed = false;
  for (const [name, r] of rooms) {
    if (r.peers.size === 0 && now - r.lastActive > (r.used ? ROOM_TTL : UNUSED_TTL)) {
      rooms.delete(name);
      changed = true;
    }
  }
  if (changed) saveRooms();
}
cleanupRooms();
setInterval(cleanupRooms, CLEANUP_MS);

// Lotou: libera a vaga da sala vazia menos importante (nunca usada, depois a mais antiga)
function evictRoom() {
  let worst = null;
  for (const [name, r] of rooms) {
    if (r.peers.size) continue;
    if (!worst || r.used < worst.r.used || (r.used === worst.r.used && r.lastActive < worst.r.lastActive)) worst = { name, r };
  }
  return !!worst && rooms.delete(worst.name);
}

// ICE servers pro cliente. STUN basta pra maioria; TURN retransmite o vídeo quando
// o P2P não fecha (CGNAT/4G) e exige conta própria. Configure no .env:
//   TURN_URLS + TURN_SECRET (recomendado: credencial temporária por pessoa), ou
//   TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL, ou ICE_SERVERS com o JSON completo
// Credencial de TURN só vai pra quem entrou numa sala; /rtc-config mostra apenas STUN.
const DEFAULT_ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
let iceServers = DEFAULT_ICE;
if (process.env.ICE_SERVERS) {
  try {
    const parsed = JSON.parse(process.env.ICE_SERVERS);
    if (!Array.isArray(parsed)) throw new Error('precisa ser uma lista');
    iceServers = parsed;
  } catch (e) { console.warn('  ICE_SERVERS inválido, usando o padrão:', e.message); }
}
const TURN_URLS = (process.env.TURN_URLS || '').split(',').map((u) => u.trim()).filter(Boolean);
const TURN_TTL = 24 * 60 * 60; // segundos
const isTurn = (s) => [].concat(s?.urls || []).some((u) => /^turns?:/.test(u));
const publicIce = iceServers.filter((s) => !isTurn(s));
function iceFor(peerId) {
  if (!TURN_URLS.length) return iceServers;
  let username = process.env.TURN_USERNAME || '', credential = process.env.TURN_CREDENTIAL || '';
  if (process.env.TURN_SECRET) { // padrão "TURN REST API" (coturn e compatíveis)
    username = `${Math.floor(Date.now() / 1000) + TURN_TTL}:${peerId}`;
    credential = crypto.createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
  }
  return [...iceServers, { urls: TURN_URLS, username, credential }];
}
if (!TURN_URLS.length && !iceServers.some(isTurn)) {
  console.warn('  Sem servidor TURN: quem está em 4G/CGNAT pode não conseguir assistir (veja .env.example)');
}
const canRelay = TURN_URLS.length > 0 || iceServers.some(isTurn);
app.get('/rtc-config', (req, res) => res.json({ iceServers: publicIce }));

// Monitoramento / verificação pós-deploy
app.get('/health', (req, res) => res.json({ status: 'ok', uptime: Math.round(process.uptime()) }));
 
// Proxy GIPHY: a chave fica no ambiente do servidor, nunca no bundle público.
const GIPHY_API_KEY = process.env.GIPHY_API_KEY || '';
const giphyRequests = windowCounter(60, 10 * 60 * 1000);
const safeGiphyImage = (value) => {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && /(^|\.)giphy\.com$/i.test(u.hostname) ? u.href : null;
  } catch { return null; }
};
app.get('/api/giphy', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!GIPHY_API_KEY) return res.status(503).json({ error: 'GIFs indisponíveis: GIPHY_API_KEY não configurada' });
  const kind = ['gifs', 'stickers'].includes(req.query.kind) ? req.query.kind : null;
  if (!kind || (req.query.q !== undefined && typeof req.query.q !== 'string')) return res.status(400).json({ error: 'Parâmetros inválidos' });
  const q = String(req.query.q || '').trim().slice(0, 80);
  const { ip } = clientIp(req);
  if (giphyRequests.blocked(ip)) return res.status(429).json({ error: 'Muitas buscas. Tente novamente mais tarde.' });
  giphyRequests.hit(ip);
  try {
    const endpoint = new URL(`https://api.giphy.com/v1/${kind}/${q ? 'search' : 'trending'}`);
    endpoint.search = new URLSearchParams({ api_key: GIPHY_API_KEY, limit: '24', rating: 'pg-13', ...(q ? { q } : {}) });
    const upstream = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
    if (!upstream.ok) return res.status(502).json({ error: 'Falha ao consultar o catálogo de GIFs' });
    const payload = await upstream.json();
    const data = (Array.isArray(payload.data) ? payload.data : []).slice(0, 24).flatMap((g) => {
      const preview = safeGiphyImage(g.images?.fixed_height_small?.url);
      const original = safeGiphyImage(g.images?.original?.url);
      if (!preview || !original) return [];
      return [{ title: String(g.title || 'GIF').slice(0, 120), images: { fixed_height_small: { url: preview }, original: { url: original } } }];
    });
    res.json({ data });
  } catch (e) {
    console.warn('GIPHY indisponível:', e.name || 'erro');
    res.status(502).json({ error: 'Falha ao consultar o catálogo de GIFs' });
  }
});

// ===== Login opcional com Discord (OAuth2, escopo "identify": só nome e foto) =====
// Sem as variáveis no .env o recurso fica desligado e o site funciona igual.
// Nenhum token do Discord é guardado: lemos o perfil uma vez e assinamos um cookie.
const DISCORD_ID = process.env.DISCORD_CLIENT_ID || '';
const DISCORD_SECRET = process.env.DISCORD_CLIENT_SECRET || '';
const discordOn = !!(DISCORD_ID && DISCORD_SECRET);
const SESSION_DAYS = 30;
const signKey = crypto.createHmac('sha256', DISCORD_SECRET || crypto.randomBytes(32)).update('discordios').digest();

// Valor assinado com finalidade e validade: `<dados>.<assinatura>`
const macOf = (purpose, body) => crypto.createHmac('sha256', signKey).update(`${purpose}.${body}`).digest('base64url');
function sign(purpose, data, ms) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + ms })).toString('base64url');
  return `${body}.${macOf(purpose, body)}`;
}
function verify(purpose, token) {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) return null;
  const good = Buffer.from(macOf(purpose, body)), got = Buffer.from(mac);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch { return null; }
}

const readCookie = (req, name) => (req.headers.cookie || '').split(';')
  .map((c) => c.trim()).find((c) => c.startsWith(name + '='))?.slice(name.length + 1) || '';
const baseUrl = (req) => (process.env.PUBLIC_URL || `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`).replace(/\/+$/, '');
const setCookie = (req, res, name, value, seconds) => res.append('Set-Cookie',
  `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`);

// Página que fecha a janelinha de login e avisa a aba do site
const authDone = (res, result) => res.set('Cache-Control', 'no-store').type('html').send(
  `<!DOCTYPE html><meta charset="utf-8"><title>Discordios</title><p>Pode fechar esta janela.</p>
<script src="/auth-done.js" data-result="${result}"></script>`);
const logins = windowCounter(30, 10 * 60 * 1000); // por IP: cada um custa 2 chamadas ao Discord

app.get('/auth/discord', (req, res) => {
  if (!discordOn) return res.status(404).send('Login com Discord não configurado');
  const state = crypto.randomBytes(16).toString('hex');
  setCookie(req, res, 'ds_state', state, 600);
  res.redirect('https://discord.com/oauth2/authorize?' + new URLSearchParams({
    client_id: DISCORD_ID, response_type: 'code', scope: 'identify', state,
    redirect_uri: `${baseUrl(req)}/auth/discord/callback`,
  }));
});

app.get('/auth/discord/callback', async (req, res) => {
  if (!discordOn) return res.status(404).end();
  const state = readCookie(req, 'ds_state');
  setCookie(req, res, 'ds_state', '', 0);
  // O state precisa ser o que ESTE navegador recebeu (evita login forjado por terceiros)
  if (!state || req.query.state !== state || typeof req.query.code !== 'string') return authDone(res, 'erro');
  const { ip } = clientIp(req);
  if (logins.blocked(ip)) return authDone(res, 'erro');
  logins.hit(ip);
  try {
    const timeout = () => AbortSignal.timeout(8000);
    const tok = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST', signal: timeout(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: DISCORD_ID, client_secret: DISCORD_SECRET, grant_type: 'authorization_code',
        code: req.query.code, redirect_uri: `${baseUrl(req)}/auth/discord/callback`,
      }),
    });
    if (!tok.ok) throw new Error(`token ${tok.status}`);
    const { access_token } = await tok.json();
    const me = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${access_token}` }, signal: timeout(),
    });
    if (!me.ok) throw new Error(`perfil ${me.status}`);
    const u = await me.json();
    if (!/^\d{1,25}$/.test(u.id)) throw new Error('perfil inválido');
    const user = {
      id: String(u.id),
      username: String(u.username || '').slice(0, 32),
      name: String(u.global_name || u.username || '').slice(0, 24),
      avatar: /^\w{1,64}$/.test(u.avatar || '')
        ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
        : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png?size=128`,
    };
    setCookie(req, res, 'ds_session', sign('session', { user }, SESSION_DAYS * 864e5), SESSION_DAYS * 86400);
    authDone(res, 'ok');
  } catch (e) {
    console.warn('login Discord:', e.message);
    authDone(res, 'erro');
  }
});

// Quem sou eu + um "ticket" pro WebSocket provar a conta (o cookie é HttpOnly)
app.get('/api/me', (req, res) => {
  const user = (discordOn && verify('session', readCookie(req, 'ds_session'))?.user) || null;
  res.set('Cache-Control', 'no-store').json({
    enabled: discordOn, user, ticket: user ? sign('ticket', { user }, 864e5) : null,
  });
});
app.post('/auth/logout', (req, res) => {
  // Outro site não pode desconectar a pessoa
  if (!['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'])) return res.status(403).end();
  setCookie(req, res, 'ds_session', '', 0);
  res.json({ ok: true });
});

// Lista de salas pro lobby
app.get('/rooms', (req, res) => {
  res.json([...rooms.entries()].filter(([, r]) => !r.hidden).map(([name, r]) => ({
    name,
    users: r.peers.size,
    private: !!r.password,
    locked: r.locked && r.peers.size > 0,
    sharing: r.streamers.size > 0,
    lastActive: r.lastActive,
  })));
});

// ===== Fotos de perfil =====
// A foto chega uma vez pelo WebSocket e é servida em /foto/<hash>: nas mensagens vai só
// o endereço, então trocar de foto não multiplica centenas de KB por pessoa na sala
const MAX_PHOTO = 128 * 1024;
const PHOTO_KEEP_MS = +process.env.PHOTO_KEEP_MS || 60000; // quem saiu ainda aparece no chat
const GIPHY_PHOTO = /^https:\/\/media\.giphy\.com\/media\/[A-Za-z0-9]{1,40}\/200w\.webp$/;
const photos = new Map(); // hash → { type, data, refs }
const PHOTO_PATH = '/foto/';

// Confere tamanho, tipo e a assinatura do arquivo; devolve o endereço da foto
function cleanPhoto(p) {
  if (typeof p !== 'string' || p.length > MAX_PHOTO) return null;
  if (GIPHY_PHOTO.test(p)) return p;
  const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(p);
  if (!m) return null;
  const data = Buffer.from(m[2], 'base64');
  const ok = {
    'image/webp': data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP',
    'image/jpeg': data[0] === 0xff && data[1] === 0xd8,
    'image/png': data.toString('latin1', 1, 4) === 'PNG',
  }[m[1]];
  if (!ok) return null;
  const id = crypto.createHash('sha256').update(data).digest('base64url');
  const ph = photos.get(id);
  if (ph) ph.refs++; else photos.set(id, { type: m[1], data, refs: 1 });
  return PHOTO_PATH + id;
}
function releasePhoto(url) {
  if (!url?.startsWith(PHOTO_PATH)) return;
  setTimeout(() => {
    const id = url.slice(PHOTO_PATH.length), ph = photos.get(id);
    if (ph && --ph.refs <= 0) photos.delete(id);
  }, PHOTO_KEEP_MS).unref();
}
app.get(`${PHOTO_PATH}:id`, (req, res) => {
  const ph = photos.get(req.params.id);
  if (!ph) return res.status(404).set('Cache-Control', 'no-store').end();
  res.set({ 'Content-Type': ph.type, 'Cache-Control': 'private, max-age=86400, immutable' }).end(ph.data);
});

// Avatar vem do cliente e é exibido pros outros — só passa o que tem formato conhecido.
// photo: ausente = mantém | 'discord' = foto da conta verificada | data URL | null = sem foto
// ticket: ausente = mantém a conta | null = desconectou | vencido = mantém a já provada
function cleanAvatar(msg, peer) {
  const a = msg.avatar || {};
  const emoji = String(a.emoji || '').slice(0, 8);
  const color = String(a.color || '');
  if (msg.ticket === null) peer.user = null;
  else if (msg.ticket !== undefined) peer.user = verify('ticket', msg.ticket)?.user || peer.user || null;
  if (a.photo !== undefined) {
    const old = peer.photo;
    peer.photo = a.photo === 'discord' ? 'discord' : cleanPhoto(a.photo);
    releasePhoto(old);
  }
  return {
    emoji: emoji && !/[<>&"']/.test(emoji) ? emoji : null,
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : null,
    photo: peer.photo === 'discord' ? peer.user?.avatar || null : peer.photo || null,
    discord: peer.user?.username || null, // só o servidor preenche: não dá pra forjar
  };
}

// Tira caracteres invisíveis de controle e de inversão de texto (nomes enganosos)
const cleanText = (v, max) => String(v ?? '')
  .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max);

// ===== Limites contra abuso (ajustáveis no .env) =====
const MAX_ROOMS = +process.env.MAX_ROOMS || 500;
const MAX_PEERS = +process.env.MAX_PEERS || 25;              // pessoas por sala
const MAX_CONNS = +process.env.MAX_CONNS || 1000;            // conexões no total
const MAX_CONNS_PER_IP = +process.env.MAX_CONNS_PER_IP || 30;
const JOIN_TIMEOUT_MS = +process.env.JOIN_TIMEOUT_MS || 20000; // conectou e não entrou em sala
const MAX_BUFFER = 1024 * 1024; // acumulado pra quem não dá conta de receber

const wrongPasswords = windowCounter(10, 5 * 60 * 1000);  // por sala + IP
const roomWrong = windowCounter(+process.env.ROOM_WRONG_MAX || 60, 5 * 60 * 1000); // por sala, somando todos
const createdRooms = windowCounter(10, 10 * 60 * 1000);   // por IP

// Tamanho máximo de cada tipo de mensagem (bytes); tipo fora da lista é ignorado
const KB = 1024;
const SIZES = {
  join: 160 * KB, 'update-profile': 160 * KB, offer: 64 * KB, answer: 64 * KB, ice: 4 * KB, chat: 8 * KB,
  watch: KB, unwatch: KB, 'view-size': KB, react: KB, typing: KB, 'ice-servers': KB,
  'stream-started': KB, 'stream-stopped': KB, 'voice-started': KB, 'voice-stopped': KB, 'voice-mute': KB, speaking: KB,
  'room-set': KB, kick: KB, unban: KB,
};

// Repassa só os campos que o outro lado usa, com tipo e tamanho conferidos
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : undefined);
function cleanSignal(msg, relayOnly) {
  const out = { type: msg.type, cid: str(msg.cid, 64), kind: msg.kind === 'voice' ? 'voice' : undefined, low: msg.low === true || undefined };
  if (msg.type === 'offer' || msg.type === 'answer') {
    const sdp = str(msg.sdp?.sdp, 64 * KB);
    if (!sdp) return null;
    out.sdp = { type: msg.type, sdp: relayOnly ? relaySdp(sdp) : sdp };
  }
  if (msg.type === 'ice') {
    const c = msg.candidate;
    let candidate = str(c?.candidate, 2048);
    if (relayOnly && candidate) candidate = relayCandidate(candidate);
    if (typeof candidate !== 'string') return null;
    out.candidate = {
      candidate, sdpMid: str(c.sdpMid, 64),
      sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : undefined,
      usernameFragment: str(c.usernameFragment, 256),
    };
  }
  return out;
}

// Tipos que aparecem pra sala inteira — limite mais apertado que a sinalização
const NOISY = new Set(['chat', 'react', 'typing', 'update-profile', 'stream-started', 'voice-started', 'voice-mute', 'ice-servers', 'room-set', 'kick', 'unban']);

function send(ws, msg) {
  if (ws.readyState !== ws.OPEN) return;
  // Internet que não dá conta: solta (o site reconecta) em vez de acumular na memória
  if (ws.bufferedAmount > MAX_BUFFER) return ws.terminate();
  ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exceptId) {
  for (const [id, p] of room.peers) {
    if (id !== exceptId) send(p.ws, msg);
  }
}

// ===== Dono, host e regras da sala =====
// Dono: quem criou, reconhecido quando volta. Host: o dono, ou quem está há mais tempo se
// ele não estiver. O host expulsa e tranca; bloquear, ocultar e modo privado são só do dono
const KICK_MS = 5 * 60 * 1000;
const LOCK_KEEP_MS = 2 * 60 * 1000; // trancada e vazia: destranca (senão ninguém mais entraria)
const isOwner = (r, p) => !!r.owner && (r.owner.key === p.key || (!!r.owner.did && r.owner.did === p.user?.id));
const roomState = (r) => ({ locked: r.locked, hidden: r.hidden, relay: r.relay, private: !!r.password });
const banList = (r) => r.bans.map(({ id, name }) => ({ id, name })); // as chaves não saem daqui

function electHost(r) {
  let host = r.peers.keys().next().value ?? null;
  for (const [id, p] of r.peers) if (isOwner(r, p)) { host = id; break; }
  if (host === r.hostId) return;
  r.hostId = host;
  if (host) broadcast(r, { type: 'host-changed', hostId: host });
}

// Motivo pra não deixar entrar, ou null. O dono sempre entra
function refusal(r, p, ip) {
  if (isOwner(r, p)) return null;
  const now = Date.now();
  if (r.bans.some((b) => b.key === p.key || (b.did && b.did === p.user?.id)) || r.banIps.get(ip) > now) return 'Você foi bloqueado nesta sala';
  const wait = r.kicked.get(p.key) - now;
  if (wait > 0) return `Você foi expulso desta sala — tente de novo em ${Math.ceil(wait / 60000)} min`;
  if (!r.peers.size && now - r.lastActive > LOCK_KEEP_MS) r.locked = false;
  if (r.locked && !r.members.has(p.key)) return 'A sala está trancada — peça pra alguém de dentro destrancar';
  if (r.peers.size >= MAX_PEERS) return `Sala cheia (máximo de ${MAX_PEERS} pessoas)`;
  return null;
}

function kick(r, target, ban) {
  const now = Date.now();
  for (const m of [r.kicked, r.banIps]) for (const [k, until] of m) if (until < now) m.delete(k);
  if (ban) {
    r.bans = [...r.bans, { id: crypto.randomUUID(), key: target.key, did: target.user?.id || null, name: target.name }].slice(-100);
    // Segura também quem limpa o navegador — menos se o IP for dividido com alguém da sala
    const alone = ![...r.peers.values()].some((p) => p !== target && p.ip === target.ip);
    if (!target.sharedIp && alone) r.banIps.set(target.ip, now + 24 * 60 * 60 * 1000);
    saveRooms();
  } else r.kicked.set(target.key, now + KICK_MS);
  r.members.delete(target.key);
  send(target.ws, { type: 'kicked', reason: ban ? 'Você foi bloqueado nesta sala' : 'Você foi expulso da sala' });
  target.leave(true);
  target.ws.close(4001, 'expulso');
}

// ===== WebSocket =====
// Só o próprio site pode conectar. Quem não manda Origin não é navegador
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };
const extraHosts = [process.env.PUBLIC_URL, ...(process.env.ALLOWED_ORIGINS || '').split(',')].map((u) => hostOf((u || '').trim())).filter(Boolean);
let warnedOrigin = false;
function originOk(req) {
  const { origin, host } = req.headers;
  if (!origin) return false;
  let parsed;
  try { parsed = new URL(origin); } catch { return false; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return false;
  const originHost = parsed.host.toLowerCase();
  const allowed = [host, ...extraHosts].some((value) =>
    typeof value === 'string' && value.toLowerCase() === originHost);
  if (allowed) return true;
  if (!warnedOrigin) {
    warnedOrigin = true;
    console.warn(`  Conexão recusada: origem ${JSON.stringify(origin.slice(0, 100))} é diferente do site (${host}). Se for o seu endereço, coloque-o em PUBLIC_URL no .env`);
  }
  return false;
}
const connsByIp = new Map();
let warnedFull = false;
const wss = new WebSocketServer({
  server,
  maxPayload: 160 * KB, // a maior mensagem legítima é a entrada com foto animada
  verifyClient({ req }, done) {
    if (!originOk(req)) return done(false, 403);
    const { ip, shared } = clientIp(req);
    const max = shared ? MAX_CONNS : MAX_CONNS_PER_IP;
    if (wss.clients.size >= MAX_CONNS || (connsByIp.get(ip) || 0) >= max) {
      if (!warnedFull) {
        warnedFull = true;
        console.warn('  Conexão recusada: limite atingido. Se o site inteiro travou em poucas pessoas, a hospedagem está escondendo o IP delas: use TRUST_PROXY=1 no .env');
      }
      return done(false, 429);
    }
    done(true);
  },
});
// Ajuda a conferir a hospedagem (TRUST_PROXY) sem registrar o IP de ninguém
wss.once('connection', (ws, req) => {
  const n = (req.headers['x-forwarded-for'] || '').split(',').filter(Boolean).length;
  console.log(`  Primeira conexão: ${n ? `via proxy, ${n} endereço(s) no X-Forwarded-For` : 'direta, sem proxy'}`);
});

// Keepalive: ping a cada 30s e derruba conexões mortas
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
    ws.send('{"type":"hb"}'); // o navegador não mostra o ping ao site: este aviso mostra que a conexão vive
  });
}, 30_000);
wss.on('close', () => clearInterval(heartbeat));

wss.on('connection', (ws, req) => {
  const peerId = crypto.randomUUID();
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  // Sem este handler, um frame inválido derruba o processo inteiro
  ws.on('error', (e) => console.warn('ws:', e.message));
  const { ip, shared: sharedIp } = clientIp(req);
  connsByIp.set(ip, (connsByIp.get(ip) || 0) + 1);
  const allowAny = bucket(600, 100); // ICE vem em rajada quando há muitos espectadores
  const allowNoisy = bucket(20, 3);
  const allowBytes = bucket(2 * 1024 * KB, 256 * KB); // volume: rajada de 2 MB, depois 256 KB/s
  let room = null;
  let roomId = null;
  let joining = 0;     // tentativas de entrada em andamento
  let gone = false;    // já saiu ou foi expulso: esta conexão não entra de novo
  const joinTimer = setTimeout(() => { if (!room) ws.close(4000, 'sem sala'); }, JOIN_TIMEOUT_MS);

  ws.on('message', (data) => {
    if (!allowAny() || !allowBytes(data.length)) return;
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object' || !Object.hasOwn(SIZES, msg.type) || data.length > SIZES[msg.type]) return;
    if (NOISY.has(msg.type) && !allowNoisy()) {
      if (msg.type === 'chat') send(ws, { type: 'rate-limited', msgId: String(msg.msgId || '').slice(0, 64) });
      return;
    }
    // Mensagem malformada não pode derrubar o servidor (e todas as salas)
    const bad = (e) => console.warn('mensagem inválida:', e.message);
    try { if (msg.type === 'join') join(msg).catch(bad); else if (room) handle(msg); } catch (e) { bad(e); }
  });

  const refuse = (reason) => send(ws, { type: 'join-error', reason });

  // Senha certa? Conta a tentativa ANTES de conferir: várias em paralelo não furam o limite
  async function passwordOk(r, name, pwd) {
    if (!r.password) return true;
    const key = `${ip}|${name}`;
    if (wrongPasswords.blocked(key) || (roomWrong.blocked(name) && !r.okIps.has(ip))) {
      refuse('Muitas tentativas — espere 5 minutos');
      return false;
    }
    wrongPasswords.hit(key);
    roomWrong.hit(name);
    const stored = r.password;
    if (!(await checkPassword(pwd, stored))) { refuse('Senha incorreta'); return false; }
    wrongPasswords.undo(key);
    roomWrong.undo(name);
    if (r.okIps.size < 1000) r.okIps.add(ip);
    if (isOldHash(stored)) {
      const novo = await hashPassword(pwd);
      if (r.password === stored) { r.password = novo; saveRooms(); }
    }
    return true;
  }

  async function join(msg) {
    if (room || gone || joining >= 12) return; // já está numa sala nesta conexão
    joining++;
    try {
      const wanted = cleanText(msg.room, 64) || 'geral';
      const pwd = String(msg.password || '').slice(0, 128);
      // Sala nova: se veio senha, vira sala privada
      if (!rooms.has(wanted)) {
        if (createdRooms.blocked(ip)) return refuse('Muitas salas criadas — tente mais tarde');
        createdRooms.hit(ip);
        const password = pwd ? await hashPassword(pwd) : null;
        if (room || gone || ws.readyState !== ws.OPEN) return;
        if (!rooms.has(wanted)) { // ninguém criou enquanto a senha era calculada
          if (rooms.size >= MAX_ROOMS && !evictRoom()) return refuse('Limite de salas atingido — tente mais tarde');
          const novo = newRoom({ password, hidden: msg.hidden === true });
          novo.okIps.add(ip);
          rooms.set(wanted, novo);
          return enter(novo, wanted, msg);
        }
      }
      const r = rooms.get(wanted);
      if (!(await passwordOk(r, wanted, pwd))) return;
      // Enquanto a senha era conferida, a conexão pode ter caído ou a sala expirado
      if (room || gone || ws.readyState !== ws.OPEN) return;
      if (rooms.get(wanted) !== r) return refuse('A sala acabou de ser encerrada — tente de novo');
      enter(r, wanted, msg);
    } finally { joining--; }
  }

  function enter(r, name, msg) {
    const uid = String(msg.uid || '').slice(0, 64);
    const { known, ...who } = identity(msg.key, name);
    // Minha conexão antiga ainda pendurada depois de uma queda: sai antes, pra não duplicar.
    // O uid é público; só vale junto com a chave secreta
    for (const p of r.peers.values()) {
      if (uid && p.uid === uid && p.key === who.key) { p.leave(); p.ws.terminate(); }
    }
    const peer = { ws, ...who, uid, ip, sharedIp, since: Date.now(), leave, user: verify('ticket', msg.ticket)?.user || null };
    const no = refusal(r, peer, ip);
    if (no) return refuse(no);
    peer.wanted = cleanText(msg.name, 32) || 'Anônimo';
    peer.name = uniqueName(peer.wanted, [...r.peers.values()].map((p) => p.name));
    peer.avatar = cleanAvatar(msg, peer);
    clearTimeout(joinTimer);
    room = r;
    roomId = name;
    room.lastActive = Date.now();
    const peersList = [...room.peers.entries()].map(([id, p]) => ({
      peerId: id, name: p.name, avatar: p.avatar, uid: p.uid, pid: p.pid, owner: isOwner(r, p), muted: !!p.muted,
    }));

    room.peers.set(peerId, peer);
    if (room.members.size < 500) room.members.add(peer.key);
    // Sala nova (ou de antes de existir dono) é de quem entrou primeiro
    if (!room.owner && known && room.peers.size === 1) room.owner = { key: peer.key, did: null };
    const owner = isOwner(room, peer);
    if (owner && peer.user?.id) room.owner.did = peer.user.id;
    if (room.peers.size > 1) room.used = true;
    saveRooms();

    electHost(room);

    send(ws, {
      type: 'joined',
      peerId,
      name: peer.name,
      isHost: room.hostId === peerId,
      hostId: room.hostId,
      owner,
      bans: owner ? banList(room) : undefined,
      canRelay,
      room: roomState(room),
      private: !!room.password,
      peers: peersList,
      streamers: [...room.streamers],
      voicers: [...room.voicers],
      iceServers: iceFor(peerId),
    });
    broadcast(room, { type: 'peer-joined', peerId, name: peer.name, avatar: peer.avatar, uid: peer.uid, pid: peer.pid, owner }, peerId);
  }

  // Só chega aqui quem já está numa sala
  function handle(msg) {
    const me = room.peers.get(peerId);
    if (!me) return;
    switch (msg.type) {
      case 'ice-servers': // renova a credencial temporária do TURN
        send(ws, { type: 'ice-servers', iceServers: iceFor(peerId) });
        break;

      case 'update-profile': {
        me.wanted = cleanText(msg.name, 32) || me.wanted;
        me.name = uniqueName(me.wanted, [...room.peers.values()].filter((p) => p !== me).map((p) => p.name));
        send(ws, { type: 'your-name', name: me.name });
        me.avatar = cleanAvatar(msg, me);
        broadcast(room, { type: 'peer-updated', peerId, name: me.name, avatar: me.avatar }, peerId);
        break;
      }

      case 'room-set': {
        if (room.hostId !== peerId) return;
        const before = JSON.stringify(roomState(room));
        if (typeof msg.locked === 'boolean') {
          room.locked = msg.locked;
          room.members = new Set([...room.peers.values()].map((p) => p.key));
        }
        if (isOwner(room, me)) {
          if (typeof msg.hidden === 'boolean') room.hidden = msg.hidden;
          // Sem TURN ninguém conectaria: só dá pra desligar
          if (typeof msg.relay === 'boolean') room.relay = msg.relay && canRelay;
        }
        if (JSON.stringify(roomState(room)) === before) return;
        saveRooms();
        broadcast(room, { type: 'room-state', room: roomState(room) });
        break;
      }

      case 'kick': {
        const target = room.peers.get(msg.to);
        if (!target || target === me || room.hostId !== peerId || isOwner(room, target)) return;
        if (msg.ban && !isOwner(room, me)) return;
        kick(room, target, !!msg.ban);
        if (msg.ban) send(ws, { type: 'bans', bans: banList(room) });
        break;
      }

      case 'unban': {
        if (!isOwner(room, me)) return;
        room.bans = room.bans.filter((b) => b.id !== msg.id);
        room.banIps.clear(); // não dá pra saber de quem era cada IP: libera todos
        saveRooms();
        send(ws, { type: 'bans', bans: banList(room) });
        break;
      }

      case 'offer':
      case 'answer':
      case 'ice':
      case 'watch':
      case 'view-size':
      case 'unwatch': {
        const target = room.peers.get(msg.to);
        const clean = target && cleanSignal(msg, room.relay);
        if (clean) send(target.ws, { ...clean, from: peerId });
        break;
      }

      case 'chat': {
        const text = (msg.text || '').toString().slice(0, 500).trim();
        if (!text) return;
        broadcast(room, {
          type: 'chat',
          msgId: (msg.msgId || '').toString().slice(0, 64),
          from: peerId,
          name: me.name,
          text,
          time: Date.now(),
        }, peerId);
        break;
      }

      case 'typing': {
        broadcast(room, {
          type: 'typing',
          from: peerId,
          name: me.name,
        }, peerId);
        break;
      }

      case 'react': {
        broadcast(room, {
          type: 'react',
          msgId: (msg.msgId || '').toString().slice(0, 64),
          emoji: (msg.emoji || '').toString().slice(0, 8),
          from: peerId,
        }, peerId);
        break;
      }

      // Daqui pra baixo: só repassa se o estado mudou mesmo (senão vira spam de avisos)
      case 'stream-started':
        if (room.streamers.has(peerId)) return;
        room.streamers.add(peerId);
        broadcast(room, { type: 'stream-started', from: peerId }, peerId);
        break;

      case 'stream-stopped':
        if (room.streamers.delete(peerId)) broadcast(room, { type: 'stream-stopped', from: peerId }, peerId);
        break;

      case 'voice-started':
        if (room.voicers.has(peerId)) return;
        room.voicers.add(peerId);
        me.muted = me.speaking = false;
        broadcast(room, { type: 'voice-started', from: peerId }, peerId);
        break;

      case 'voice-stopped':
        if (room.voicers.delete(peerId)) broadcast(room, { type: 'voice-stopped', from: peerId }, peerId);
        break;

      case 'voice-mute': // mutado continua na call, só não fala
        if (!room.voicers.has(peerId) || me.muted === !!msg.on) return;
        me.muted = !!msg.on;
        broadcast(room, { type: 'voice-mute', from: peerId, on: me.muted }, peerId);
        break;

      case 'speaking':
        if (!room.voicers.has(peerId) || !!me.speaking === !!msg.on) return;
        me.speaking = !!msg.on;
        broadcast(room, { type: 'speaking', from: peerId, on: me.speaking }, peerId);
        break;
    }
  }

  ws.on('close', () => {
    clearTimeout(joinTimer);
    const left = connsByIp.get(ip) - 1;
    if (left > 0) connsByIp.set(ip, left); else connsByIp.delete(ip);
    leave();
  });

  // Sai da sala (fechou, caiu, reconectou por outra conexão ou foi expulso)
  function leave(kicked) {
    gone = true;
    if (!room) return;
    const me = room.peers.get(peerId);
    if (Date.now() - me.since > 5 * 60 * 1000) room.used = true;
    releasePhoto(me.photo);
    room.peers.delete(peerId);
    // Conta a inatividade a partir da saída — sala em uso contínuo por mais de
    // ROOM_TTL era apagada assim que esvaziava
    room.lastActive = Date.now();
    saveRooms();

    if (room.streamers.delete(peerId)) {
      broadcast(room, { type: 'stream-stopped', from: peerId });
    }
    if (room.voicers.delete(peerId)) {
      broadcast(room, { type: 'voice-stopped', from: peerId });
    }
    electHost(room);
    // Por último: os avisos acima ainda precisam do nome de quem saiu
    broadcast(room, { type: 'peer-left', peerId, kicked: kicked || undefined });
    room = null; // a sala persiste mesmo vazia (expira depois de ROOM_TTL sem uso)
  }
});

const PORT = process.env.PORT || 8080; // Discloud exige 8080
server.listen(PORT, () => {
  console.log(`\n  Discordios Stream rodando em http://localhost:${PORT}\n`);
});
