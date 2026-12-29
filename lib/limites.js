// Limites contra abuso e identificação do IP de quem conecta

// Balde de fichas: permite rajadas curtas, segura excesso contínuo
function bucket(capacity, perSecond) {
  let tokens = capacity, last = Date.now();
  return (cost = 1) => {
    const now = Date.now();
    tokens = Math.min(capacity, tokens + ((now - last) / 1000) * perSecond);
    last = now;
    if (tokens < cost) return false;
    tokens -= cost;
    return true;
  };
}

// Contador por chave com janela de tempo (senhas erradas, salas criadas)
function windowCounter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    for (const [k, h] of hits) if (Date.now() > h.until) hits.delete(k);
  }, windowMs).unref();
  const cur = (k) => { const h = hits.get(k); return h && Date.now() <= h.until ? h : null; };
  return {
    blocked: (k) => (cur(k)?.n || 0) >= max,
    hit: (k) => {
      const h = cur(k);
      if (h) h.n++; else hits.set(k, { n: 1, until: Date.now() + windowMs });
    },
    undo: (k) => { const h = cur(k); if (h && --h.n <= 0) hits.delete(k); },
  };
}

const PRIVATE = /^(::1$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd])/i;

// Em IPv6 cada casa recebe um bloco /64 inteiro: conta o bloco, não o endereço
function netOf(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  if (tail !== undefined) while (h.length + t.length < 8) h.push('0');
  return `${[...h, ...t].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// Quem conecta direto pode inventar o X-Forwarded-For; só vale o que um proxy escreveu.
// TRUST_PROXY: vazio = automático (confia se a conexão vem da rede interna, como na
// hospedagem) | 0 = nunca | N = quantos proxies há na frente (pega o N-ésimo do fim)
function clientIp(req, trust = process.env.TRUST_PROXY || '') {
  const direct = (req.socket.remoteAddress || '?').replace(/^::ffff:/, '');
  const chain = (req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const auto = trust === '';
  const hops = auto ? (PRIVATE.test(direct) ? 1 : 0) : +trust || 0;
  if (hops && chain.length) return { ip: netOf(chain[Math.max(0, chain.length - hops)].replace(/^::ffff:/i, '')), shared: false };
  // Rede interna sem X-Forwarded-For: pode ser o proxy, com todo mundo atrás do mesmo IP
  return { ip: netOf(direct), shared: auto && PRIVATE.test(direct) };
}

module.exports = { bucket, windowCounter, clientIp };
