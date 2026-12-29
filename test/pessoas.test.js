// Fase 2 (PLANO.md): poderes do dono, bloqueio, sala oculta, nomes, modo privado e visitas
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { subir, sleep } = require('./ajuda');

const com = (env, fn) => async () => { const s = await subir(env); try { await fn(s); } finally { await s.parar(); } };
const chave = () => crypto.randomBytes(24).toString('hex');
const TURN = { TURN_URLS: 'turn:t.test', TURN_SECRET: 'x' };
const fechou = async (w, ms = 1500) => { for (let i = 0; i < ms / 20 && w.readyState !== 3; i++) await sleep(20); return w.readyState === 3; };

test('13. dono expulsa: a pessoa sai e não volta na hora', com({}, async (s) => {
  const kb = chave();
  const a = await s.entrar('z', { key: chave() }), b = await s.entrar('z', { key: kb, name: 'B' }), c = await s.entrar('z', { key: chave() });
  a.w.envia({ type: 'kick', to: b.r.peerId });
  assert.ok(await b.w.espera('kicked'));
  assert.ok(await fechou(b.w));
  assert.equal((await c.w.espera('peer-left')).kicked, true);
  const volta = await s.entrar('z', { key: kb });
  assert.match(volta.r.reason, /expuls/i);
  assert.equal((await s.json('/rooms'))[0].users, 2);
}));

test('13b. quem não é host não expulsa, não tranca e não oculta', com(TURN, async (s) => {
  const a = await s.entrar('z', { key: chave() }), b = await s.entrar('z', { key: chave() });
  b.w.envia({ type: 'kick', to: a.r.peerId });
  b.w.envia({ type: 'kick', to: a.r.peerId, ban: true });
  b.w.envia({ type: 'room-set', locked: true, hidden: true, relay: true });
  await sleep(200);
  assert.equal(a.w.readyState, 1);
  assert.equal((await s.json('/rooms')).length, 1);
  assert.equal((await s.entrar('z', { key: chave() })).r.type, 'joined');
}));

test('13c. bloqueado não volta: nem limpando o navegador, nem depois de reiniciar', async () => {
  let s = await subir();
  try {
    const ka = chave(), kb = chave();
    const ip = (n) => ({ 'X-Forwarded-For': `10.0.0.${n}` });
    await s.parar(); s = await subir({ TRUST_PROXY: '1' }, s.data);
    const a = await s.entrar('z', { key: ka }, ip(1)), b = await s.entrar('z', { key: kb, name: 'Chato' }, ip(2));
    a.w.envia({ type: 'kick', to: b.r.peerId, ban: true });
    assert.ok(await fechou(b.w));
    assert.match((await s.entrar('z', { key: kb }, ip(9))).r.reason, /bloque/i);
    assert.match((await s.entrar('z', { key: chave() }, ip(2))).r.reason, /bloque/i);
    const { bans } = await a.w.espera('bans');
    assert.equal(bans[0].name, 'Chato');
    assert.ok(!JSON.stringify(bans).includes(kb));
    await sleep(1300);
    await s.parar(); s = await subir({ TRUST_PROXY: '1' }, s.data);
    assert.match((await s.entrar('z', { key: kb }, ip(9))).r.reason, /bloque/i);
    const dono = await s.entrar('z', { key: ka }, ip(1));
    dono.w.envia({ type: 'unban', id: dono.r.bans[0].id });
    await dono.w.espera('bans');
    assert.equal((await s.entrar('z', { key: kb }, ip(9))).r.type, 'joined');
  } finally { await s.parar(); }
});

test('13d. bloquear alguém da mesma casa não tranca o dono pra fora', com({}, async (s) => {
  const ka = chave();
  const a = await s.entrar('z', { key: ka }), b = await s.entrar('z', { key: chave() });
  a.w.envia({ type: 'kick', to: b.r.peerId, ban: true });
  assert.ok(await fechou(b.w));
  a.w.close(); await sleep(100);
  assert.equal((await s.entrar('z', { key: ka })).r.type, 'joined');
}));

test('13e. sala trancada: gente nova não entra, quem caiu volta', com({}, async (s) => {
  const kb = chave();
  const a = await s.entrar('z', { key: chave() }), b = await s.entrar('z', { key: kb });
  a.w.envia({ type: 'room-set', locked: true });
  assert.equal((await b.w.espera('room-state')).room.locked, true);
  assert.match((await s.entrar('z', { key: chave() })).r.reason, /trancada/);
  b.w.close(); await sleep(100);
  assert.equal((await s.entrar('z', { key: kb })).r.type, 'joined');
  a.w.envia({ type: 'room-set', locked: false }); await sleep(50);
  assert.equal((await s.entrar('z', { key: chave() })).r.type, 'joined');
}));

test('14. dono volta e retoma a sala; substituto não bloqueia nem oculta', async () => {
  let s = await subir();
  try {
    const ka = chave();
    const a = await s.entrar('z', { key: ka }), b = await s.entrar('z', { key: chave() }), c = await s.entrar('z', { key: chave() });
    assert.equal(a.r.owner, true); assert.equal(b.r.owner, false);
    a.w.close();
    assert.equal((await b.w.espera('host-changed')).hostId, b.r.peerId);
    b.w.msgs.length = 0;
    b.w.envia({ type: 'kick', to: c.r.peerId, ban: true });
    b.w.envia({ type: 'room-set', hidden: true });
    await sleep(150);
    assert.equal(c.w.readyState, 1);
    assert.equal((await s.json('/rooms')).length, 1);
    const volta = await s.entrar('z', { key: ka });
    assert.equal(volta.r.isHost, true); assert.equal(volta.r.owner, true);
    assert.equal((await b.w.espera('host-changed')).hostId, volta.r.peerId);
    await sleep(1200);
    await s.parar(); s = await subir({}, s.data);
    const outro = await s.entrar('z', { key: chave() });
    assert.equal(outro.r.owner, false);
    assert.equal((await s.entrar('z', { key: ka })).r.isHost, true);
  } finally { await s.parar(); }
});

test('14b. ninguém recebe dado que permita se passar pelo dono', com({}, async (s) => {
  const ka = chave();
  await s.entrar('z', { key: ka, uid: 'aba1' });
  const b = await s.entrar('z', { key: chave() });
  const visto = b.r.peers[0];
  assert.ok(!JSON.stringify(b.r).includes(ka));
  for (const k of [visto.pid, visto.uid, visto.peerId]) assert.notEqual((await s.entrar('z', { key: k })).r.owner, true);
  const c = await s.entrar('outra', { key: ka }), d = await s.entrar('outra', { key: chave() });
  assert.ok(c.r && visto.pid);
  assert.notEqual(d.r.peers[0].pid, visto.pid, 'o código muda de sala pra sala');
}));

test('14c. quem cai e volta não fica duplicado', com({}, async (s) => {
  const k = chave();
  const a = await s.entrar('z', { key: chave() });
  await s.entrar('z', { key: k, uid: 'aba', name: 'Bia' });
  const nova = await s.entrar('z', { key: k, uid: 'aba', name: 'Bia' });
  assert.equal(nova.r.name, 'Bia');
  assert.equal(nova.r.peers.length, 1);
  assert.ok(await a.w.espera('peer-left'));
  // Copiar o uid (que é público) sem a chave não derruba ninguém
  await s.entrar('z', { key: chave(), uid: 'aba' });
  await sleep(100);
  assert.equal(nova.w.readyState, 1);
}));

test('15. sala oculta sai da lista, mas o convite funciona', com({}, async (s) => {
  const a = await s.entrar('secreta', { key: chave(), hidden: true });
  assert.equal(a.r.room.hidden, true);
  assert.deepEqual(await s.json('/rooms'), []);
  assert.equal((await s.entrar('secreta')).r.type, 'joined');
  a.w.envia({ type: 'room-set', hidden: false }); await sleep(100);
  assert.equal((await s.json('/rooms')).length, 1);
}));

test('17. nome repetido ganha número, mesmo disfarçado', com({}, async (s) => {
  await s.entrar('z', { name: 'Ana' });
  const nomes = [];
  let w;
  for (const name of ['ana', 'A\u200bna', 'Аnа', 'Bia']) { const e = await s.entrar('z', { name }); w = e.w; nomes.push(e.r.name); }
  assert.deepEqual(nomes, ['ana (2)', 'A\u200bna (3)', 'Аnа (4)', 'Bia']);
  w.envia({ type: 'update-profile', name: 'Ana', avatar: {} });
  assert.equal((await w.espera('your-name')).name, 'Ana (5)');
}));

test('18. modo privado: endereço de verdade não passa pelo servidor', com(TURN, async (s) => {
  const a = await s.entrar('z', { key: chave() }), b = await s.entrar('z', { key: chave() });
  a.w.envia({ type: 'room-set', relay: true });
  assert.equal((await b.w.espera('room-state')).room.relay, true);
  const ice = (candidate) => b.w.envia({ type: 'ice', to: a.r.peerId, cid: 'c', candidate: { candidate } });
  ice('candidate:1 1 udp 1 187.1.2.3 5000 typ srflx raddr 192.168.0.5 rport 1');
  ice('candidate:2 1 udp 1 192.168.0.5 5000 typ host');
  ice('candidate:3 1 udp 1 5.5.5.5 5000 typ relay raddr 187.1.2.3 rport 777');
  const sdp = ['v=0', 'o=- 1 2 IN IP4 187.1.2.3', 'c=IN IP4 187.1.2.3', 'a=rtcp:9 IN IP4 187.1.2.3', 'a=candidate:1 1 udp 1 187.1.2.3 5000 typ srflx', 'a=mid:0', ''].join('\r\n');
  b.w.envia({ type: 'offer', to: a.r.peerId, cid: 'c', sdp: { type: 'offer', sdp } });
  assert.match((await a.w.espera('offer')).sdp.sdp, /a=mid:0/);
  assert.equal(a.w.msgs.filter((m) => m.type === 'ice').length, 1);
  assert.doesNotMatch(JSON.stringify(a.w.msgs), /187\.1\.2\.3|192\.168\.0\.5/);
}));

test('18b. sem TURN o modo privado não liga (ninguém conseguiria conectar)', com({}, async (s) => {
  const a = await s.entrar('z', { key: chave() });
  assert.equal(a.r.canRelay, false);
  a.w.envia({ type: 'room-set', relay: true }); await sleep(100);
  assert.equal((await s.entrar('z')).r.room.relay, false);
}));

test('19. visitas contam uma vez por pessoa', com({ TRUST_PROXY: '1' }, async (s) => {
  const v = async (ip) => (await (await fetch(`${s.url}/api/visit`, { headers: { 'X-Forwarded-For': ip } })).json()).count;
  const antes = await v('10.0.0.1');
  for (let i = 0; i < 50; i++) await v('10.0.0.1');
  for (let i = 1; i < 20; i++) await v(`2804:14c:1:2::${i}`); // mesma casa em IPv6
  assert.equal(await v('10.0.0.2'), antes + 2);
}));

test('20. grade: o pedido de qualidade chega limpo, e só em quem está na sala', com({}, async (s) => {
  const a = await s.entrar('z', { key: chave() }), b = await s.entrar('z', { key: chave() }), fora = await s.entrar('y', { key: chave() });
  a.w.envia({ type: 'view-size', to: b.r.peerId, cid: 'c1', low: true, lixo: 'x'.repeat(50) });
  const m = await b.w.espera('view-size');
  assert.equal(m.from, a.r.peerId);
  assert.equal(m.low, true);
  assert.equal(m.lixo, undefined);
  fora.w.envia({ type: 'view-size', to: b.r.peerId, low: true });
  await sleep(300);
  assert.equal(b.w.msgs.filter((x) => x.type === 'view-size').length, 1);
}));
