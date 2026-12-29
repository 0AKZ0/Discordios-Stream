// Sobe um servidor de teste isolado (dados numa pasta temporária) e abre conexões
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const WebSocket = require('ws');

const DIR = process.env.SERVER_DIR || path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); });
});

async function subir(env = {}, dados) {
  const port = await freePort();
  // Versões antigas gravam ao lado do server.js; as novas respeitam DATA_DIR
  const data = process.env.SERVER_DIR ? DIR : dados || fs.mkdtempSync(path.join(os.tmpdir(), 'discordios-'));
  const proc = spawn(process.execPath, ['--require', path.join(__dirname, 'medir.js'), 'server.js'], {
    cwd: DIR,
    env: { ...process.env, PORT: port, DATA_DIR: data, TRUST_PROXY: '0', DISCORD_CLIENT_ID: '', DISCORD_CLIENT_SECRET: '', TURN_URLS: '', ICE_SERVERS: '', PUBLIC_URL: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const s = { port, data, proc, log: '', url: `http://localhost:${port}`, abertas: [] };
  proc.stdout.on('data', (d) => { s.log += d; });
  proc.stderr.on('data', (d) => { s.log += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(`${s.url}/health`); break; } catch { await sleep(50); }
  }
  s.memoria = () => new Promise((ok) => { proc.once('message', (m) => ok(m / 1048576)); proc.send('memoria'); });
  s.json = async (p) => (await fetch(s.url + p)).json();
  s.parar = async (sinal = 'SIGKILL') => {
    s.abertas.forEach((w) => w.terminate());
    if (proc.exitCode === null) { const fim = new Promise((r) => proc.once('exit', r)); proc.kill(sinal); await fim; }
  };
  // Abre uma conexão; null se o servidor recusar
  s.abrir = (headers = {}) => new Promise((ok) => {
    const w = new WebSocket(`ws://localhost:${port}`, { headers: { Origin: `http://localhost:${port}`, ...headers } });
    w.msgs = [];
    w.on('message', (d) => w.msgs.push(JSON.parse(d)));
    w.on('open', () => { s.abertas.push(w); ok(w); });
    w.on('error', () => ok(null));
    w.envia = (o) => w.readyState === 1 && w.send(JSON.stringify(o));
    w.espera = async (tipo, ms = 3000) => {
      const fim = Date.now() + ms;
      while (Date.now() < fim) { const m = w.msgs.find((x) => [].concat(tipo).includes(x.type)); if (m) return m; await sleep(10); }
      return null;
    };
  });
  s.entrar = async (sala, extra = {}, headers) => {
    const w = await s.abrir(headers);
    if (!w) return { w: null, r: null };
    w.envia({ type: 'join', room: sala, name: 'Teste', ...extra });
    return { w, r: await w.espera(['joined', 'join-error']) };
  };
  return s;
}
module.exports = { subir, sleep };
