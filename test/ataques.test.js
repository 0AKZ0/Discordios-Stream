// Um teste por correção da Fase 1 (PLANO.md). Cada um repete o ataque da auditoria.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { subir, sleep } = require('./ajuda');

const com = (env, fn) => async () => { const s = await subir(env); try { await fn(s); } finally { await s.parar(); } };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('1. memória: avalanche pra quem está lento não estoura o servidor', com({}, async (s) => {
  const { w: vitima, r } = await s.entrar('z');
  vitima._socket.pause();
  const lixo = 'x'.repeat(250000);
  for (let k = 0; k < 3; k++) {
    const { w } = await s.entrar('z');
    for (let i = 0; i < 590; i++) w.envia({ type: 'ice', to: r.peerId, candidate: { candidate: lixo } });
  }
  await sleep(2500);
  const mb = await s.memoria();
  assert.ok(mb < 200, `${Math.round(mb)} MB`);
}));

test('1b. memória: mensagens válidas também não acumulam sem fim', com({}, async (s) => {
  const { w: vitima, r } = await s.entrar('z');
  vitima._socket.pause();
  const sdp = 'v=0'.padEnd(60000, 'x');
  for (let k = 0; k < 4; k++) {
    const { w } = await s.entrar('z');
    for (let i = 0; i < 590; i++) w.envia({ type: 'offer', to: r.peerId, cid: 'a', sdp: { type: 'offer', sdp } });
  }
  await sleep(2500);
  const mb = await s.memoria();
  assert.ok(mb < 200, `${Math.round(mb)} MB`);
}));

test('1c. só campos conhecidos são repassados', com({}, async (s) => {
  const a = await s.entrar('z'), b = await s.entrar('z');
  b.w.envia({ type: 'ice', to: a.r.peerId, cid: 'c1', candidate: { candidate: 'cand', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'u' }, extra: 'lixo', from: 'falso' });
  const m = await a.w.espera('ice');
  assert.deepEqual(m, { type: 'ice', from: b.r.peerId, cid: 'c1', candidate: { candidate: 'cand', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'u' } });
}));

test('2. conexões por IP têm teto', com({}, async (s) => {
  const n = (await Promise.all(Array.from({ length: 80 }, () => s.abrir()))).filter(Boolean).length;
  assert.ok(n <= 30, `${n} aceitas`);
}));

test('2b. pessoas por sala têm teto', com({ MAX_CONNS_PER_IP: '100', MAX_PEERS: '5' }, async (s) => {
  const r = [];
  for (let i = 0; i < 7; i++) r.push((await s.entrar('cheia')).r);
  assert.equal(r.filter((x) => x.type === 'joined').length, 5);
  assert.match(r[6].reason, /cheia/);
}));

test('2c. quem conecta e não entra em sala é desligado', com({ JOIN_TIMEOUT_MS: '300' }, async (s) => {
  const w = await s.abrir();
  const { w: dentro } = await s.entrar('z');
  await sleep(900);
  assert.notEqual(w.readyState, 1);
  assert.equal(dentro.readyState, 1);
}));

test('3. salas falsas não impedem ninguém de criar sala', com({ TRUST_PROXY: '1', MAX_ROOMS: '40' }, async (s) => {
  const usada = await s.entrar('sala-de-verdade', { password: 'abc' }, { 'X-Forwarded-For': '10.9.9.1' });
  const amigo = await s.entrar('sala-de-verdade', { password: 'abc' }, { 'X-Forwarded-For': '10.9.9.2' });
  assert.equal(amigo.r.type, 'joined');
  usada.w.close(); amigo.w.close();
  for (let ip = 0; ip < 8; ip++) for (let i = 0; i < 8; i++) (await s.entrar(`lixo${ip}-${i}`, {}, { 'X-Forwarded-For': `10.0.0.${ip}` })).w?.close();
  await sleep(100);
  assert.equal((await s.entrar('minha', {}, { 'X-Forwarded-For': '10.7.7.7' })).r.type, 'joined');
  const salas = await s.json('/rooms');
  assert.ok(salas.some((r) => r.name === 'sala-de-verdade'), 'a sala usada de verdade continua');
  assert.ok(salas.length <= 40);
}));

test('4. inventar o IP não zera o limite de senhas erradas', com({}, async (s) => {
  await s.entrar('priv', { password: 'certa' });
  let motivo = '';
  for (let i = 0; i < 12; i++) {
    const { w, r } = await s.entrar('priv', { password: `errada${i}` }, { 'X-Forwarded-For': `10.0.0.${i}` });
    motivo = r.reason; w.close();
  }
  assert.match(motivo, /Muitas tentativas/);
}));

test('4b. tentativas em paralelo contam todas', com({}, async (s) => {
  await s.entrar('priv', { password: '0025' });
  const w = await s.abrir();
  for (let i = 0; i < 60; i++) w.envia({ type: 'join', room: 'priv', password: String(i).padStart(4, '0') });
  await sleep(2500);
  assert.ok(!w.msgs.some((m) => m.type === 'joined'), 'descobriu a senha');
}));

test('4c. ataque de muitos IPs trava a sala, mas não quem já tinha entrado', com({ TRUST_PROXY: '1', ROOM_WRONG_MAX: '20' }, async (s) => {
  const dono = await s.entrar('priv', { password: 'certa' }, { 'X-Forwarded-For': '10.1.1.1' });
  for (let i = 0; i < 21; i++) (await s.entrar('priv', { password: 'x' }, { 'X-Forwarded-For': `10.0.0.${i}` })).w.close();
  const outro = await s.entrar('priv', { password: 'certa' }, { 'X-Forwarded-For': '10.0.5.5' });
  assert.match(outro.r.reason, /Muitas tentativas/);
  dono.w.close();
  assert.equal((await s.entrar('priv', { password: 'certa' }, { 'X-Forwarded-For': '10.1.1.1' })).r.type, 'joined');
}));

test('5. senha gravada com scrypt e sal; as antigas são convertidas', async () => {
  let s = await subir();
  try {
    await s.entrar('a', { password: '1234' }); await s.entrar('b', { password: '1234' });
    await sleep(2500);
    const arq = path.join(s.data, 'rooms.json');
    let salas = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.match(salas[0].password, /^scrypt\$/);
    assert.notEqual(salas[0].password, salas[1].password);
    await s.parar();
    const antigo = crypto.createHash('sha256').update('velha').digest('hex');
    fs.writeFileSync(arq, JSON.stringify([{ name: 'antiga', password: antigo, createdAt: Date.now(), lastActive: Date.now() }]));
    s = await subir({}, s.data);
    assert.equal((await s.entrar('antiga', { password: 'nao' })).r.type, 'join-error');
    assert.equal((await s.entrar('antiga', { password: 'velha' })).r.type, 'joined');
    await sleep(2500);
    salas = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.match(salas[0].password, /^scrypt\$/);
  } finally { await s.parar(); }
});

test('6. arquivo de salas cortado: volta a cópia e avisa', async () => {
  let s = await subir();
  try {
    await s.entrar('festa'); await sleep(1300); await s.entrar('outra'); await sleep(1300);
    await s.parar();
    const arq = path.join(s.data, 'rooms.json');
    fs.writeFileSync(arq, '[{"name":"fes');
    s = await subir({}, s.data);
    assert.ok((await s.json('/rooms')).some((r) => r.name === 'festa'));
    assert.match(s.log, /rooms\.json/);
  } finally { await s.parar(); }
});

test('7. avisos sem mudança real não são repassados', com({}, async (s) => {
  const a = await s.entrar('z'), b = await s.entrar('z');
  a.w.msgs.length = 0;
  for (let i = 0; i < 200; i++) for (const type of ['stream-stopped', 'voice-stopped']) b.w.envia({ type });
  for (let i = 0; i < 50; i++) b.w.envia({ type: 'speaking', on: !!(i % 2) });
  await sleep(300);
  assert.equal(a.w.msgs.filter((m) => m.type !== 'peer-joined').length, 0);
  b.w.envia({ type: 'stream-started' }); b.w.envia({ type: 'stream-started' }); b.w.envia({ type: 'stream-stopped' });
  await sleep(200);
  assert.deepEqual(a.w.msgs.map((m) => m.type), ['stream-started', 'stream-stopped']);
}));

test('8. cabeçalhos de segurança', com({}, async (s) => {
  const h = (await fetch(s.url)).headers;
  const csp = h.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(h.get('x-frame-options'), 'DENY');
  assert.equal(h.get('x-content-type-options'), 'nosniff');
  assert.ok(h.get('referrer-policy'));
  assert.equal(h.get('x-powered-by'), null);
  assert.equal(h.get('strict-transport-security'), null, 'HSTS só em HTTPS');
}));

test('8b. WebSocket recusa outra origem', com({ PUBLIC_URL: 'https://meu-site.test' }, async (s) => {
  assert.equal(await s.abrir({ Origin: 'https://site-malicioso.test' }), null);
  assert.equal(await s.abrir({ Origin: 'https://site-malicioso.test', 'X-Forwarded-Host': 'site-malicioso.test' }), null);
  assert.ok(await s.abrir({ Origin: s.url }));
  assert.ok(await s.abrir({ Origin: 'https://meu-site.test' }));
}));

test('8c. WebSocket recusa Origin nulo', com({}, async (s) => {
  assert.equal(await s.abrir({ Origin: 'null' }), null);
}));

test('8d. proxy GIPHY não expõe nem exige chave no cliente', com({}, async (s) => {
  const r = await fetch(`${s.url}/api/giphy?kind=gifs`);
  assert.equal(r.status, 503);
  assert.match(r.headers.get('cache-control') || '', /no-store/);
  const client = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.equal(client.includes('const GIPHY_KEY ='), false);
  assert.doesNotMatch(client, /api_key=/);
}));

test('9. credencial do TURN só pra quem entrou, e temporária', com({ TURN_URLS: 'turn:t.test', TURN_SECRET: 'segredo-mestre' }, async (s) => {
  const publico = await (await fetch(`${s.url}/rtc-config`)).text();
  assert.doesNotMatch(publico, /credential|turn:/);
  const { r } = await s.entrar('z');
  const turn = r.iceServers.find((x) => x.credential);
  assert.ok(+turn.username.split(':')[0] > Date.now() / 1000);
  assert.equal(turn.credential, crypto.createHmac('sha1', 'segredo-mestre').update(turn.username).digest('base64'));
  assert.ok(!JSON.stringify(r).includes('segredo-mestre'));
}));

test('10. perfil atualizado com prova vencida não tira o selo do Discord', com({ DISCORD_CLIENT_ID: '1', DISCORD_CLIENT_SECRET: 's' }, async (s) => {
  const k = crypto.createHmac('sha256', 's').update('discordios').digest();
  const ticket = (ms, fim = 'ticket') => {
    const c = Buffer.from(JSON.stringify({ user: { username: 'nelly', avatar: null }, exp: Date.now() + ms })).toString('base64url');
    return `${c}.${crypto.createHmac('sha256', k).update(`${fim}.${c}`).digest('base64url')}`;
  };
  const a = await s.entrar('z'), b = await s.entrar('z', { ticket: ticket(60000) });
  const selo = async (t) => { a.w.msgs.length = 0; b.w.envia({ type: 'update-profile', name: 'B', avatar: {}, ticket: t }); return (await a.w.espera('peer-updated')).avatar.discord; };
  assert.equal(await selo(ticket(-1000)), 'nelly');
  assert.equal(await selo(null), null, 'desconectar tira o selo');
  assert.equal(await selo('falso.falso'), null, 'forjar não dá selo');
}));

test('11. todos os scripts têm versão e podem ser guardados em cache', com({}, async (s) => {
  const r = await fetch(s.url), html = await r.text();
  assert.match(r.headers.get('cache-control') || '', /no-cache/);
  const scripts = [...html.matchAll(/<script[^>]* src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 3);
  for (const src of scripts) {
    assert.match(src, /^[\w.-]+\.js\?v=\w+$/, src);
    const f = await fetch(`${s.url}/${src}`);
    assert.equal(f.status, 200);
    assert.match(f.headers.get('cache-control'), /immutable/);
  }
}));

test('12. nada de script, estilo ou fonte de fora', com({}, async (s) => {
  const html = await (await fetch(s.url)).text();
  assert.deepEqual([...html.matchAll(/<(?:script|link)[^>]*(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]), []);
  const fontes = [...html.matchAll(/url\("?(fonts\/[\w-]+\.woff2)/g)].map((m) => m[1]);
  assert.ok(fontes.length >= 4);
  for (const f of fontes) assert.equal((await fetch(`${s.url}/${f}`)).status, 200, f);
}));

test('foto de perfil: servida por link, com tipo certo, e some depois', com({ PHOTO_KEEP_MS: '200' }, async (s) => {
  const a = await s.entrar('z');
  const b = await s.entrar('z', { avatar: { photo: `data:image/png;base64,${PNG}` } });
  const { photo } = (await a.w.espera('peer-joined')).avatar;
  assert.match(photo, /^\/foto\/[\w-]{43}$/);
  const r = await fetch(s.url + photo);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await r.arrayBuffer()).toString('base64'), PNG);
  b.w.close();
  await sleep(600);
  assert.equal((await fetch(s.url + photo)).status, 404);
  assert.equal((await fetch(`${s.url}/foto/..%2f..%2fserver.js`)).status, 404);
}));

test('mensagens malformadas não derrubam o servidor', com({}, async (s) => {
  const { w } = await s.entrar('z');
  for (const m of ['null', '[]', '{', '{"type":"join"}', '{"type":"ice","to":{}}', '{"type":"offer","sdp":5}', '{"type":"chat","text":{"a":1}}', '{"type":"update-profile","avatar":5,"name":{}}', '{"type":"voice-mute"}']) w.send(m);
  await sleep(200);
  assert.equal((await s.json('/health')).status, 'ok');
}));

test('emojis vêm do próprio site', com({}, async (s) => {
  const r = await fetch(`${s.url}/emoji/1f600.svg`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /svg/);
  assert.equal((await fetch(`${s.url}/emoji/__proto__.svg`)).status, 404);
}));
