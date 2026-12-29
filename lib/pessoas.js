// Quem é quem: identidade por navegador, nomes parecidos e endereços na sinalização
const crypto = require('crypto');

const sha = (s) => crypto.createHash('sha256').update(s).digest('base64url');

// Cada navegador guarda uma chave secreta aleatória. Aqui fica só o hash dela, e as outras
// pessoas recebem um código por sala (pid): serve pra ignorar alguém, não pra se passar por ele
function identity(key, room) {
  const known = typeof key === 'string' && /^[\w-]{32,128}$/.test(key);
  const secret = known ? key : crypto.randomBytes(24).toString('hex');
  return { known, key: sha(`chave|${secret}`), pid: sha(`pessoa|${secret}|${room}`).slice(0, 16) };
}

// Letras de outros alfabetos iguais às nossas (nome disfarçado)
const LOOKALIKE = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', к: 'k', м: 'm', т: 't', н: 'h', в: 'b', ο: 'o', α: 'a', ν: 'v', ι: 'i', ρ: 'p', τ: 't', υ: 'u', κ: 'k', ı: 'i' };
const fold = (name) => name.normalize('NFKD').toLowerCase()
  .replace(/[\p{M}\p{Cf}\p{Z}\s]/gu, '').replace(/./gu, (c) => LOOKALIKE[c] || c);

// Nome livre na sala: "Ana" repetido vira "Ana (2)"
function uniqueName(wanted, others) {
  const taken = new Set(others.map(fold));
  if (!taken.has(fold(wanted))) return wanted;
  for (let n = 2; ; n++) {
    const name = `${wanted.slice(0, 26)} (${n})`;
    if (!taken.has(fold(name))) return name;
  }
}

// Modo privado: só passa endereço do servidor TURN, nunca o da pessoa
const relayCandidate = (c) => (/ typ relay( |$)/.test(c)
  ? c.replace(/ raddr \S+/, ' raddr 0.0.0.0').replace(/ rport \d+/, ' rport 0') : null);
const relaySdp = (sdp) => sdp.split(/\r?\n/).flatMap((l) => {
  if (l.startsWith('a=candidate:')) return relayCandidate(l) || [];
  return l.replace(/^((?:c=|o=|a=rtcp:).*?)IN IP[46] \S+/, '$1IN IP4 0.0.0.0');
}).join('\r\n');

module.exports = { identity, uniqueName, relayCandidate, relaySdp };
