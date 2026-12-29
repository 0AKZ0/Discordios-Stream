// Gravação segura em disco e senhas das salas
const fs = require('fs');
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

// Grava num temporário e troca: uma queda no meio nunca deixa o arquivo pela metade.
// A versão anterior fica em <arquivo>.bak
function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, JSON.stringify(data, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    console.error(`  Não consegui gravar ${file}:`, e.message);
    return false;
  }
}

// Lê o arquivo; se estiver corrompido, guarda-o à parte e usa a cópia .bak
function readJson(file) {
  for (const f of [file, `${file}.bak`]) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    try {
      const data = JSON.parse(text);
      if (f !== file) console.warn(`  ${file} recuperado da cópia .bak`);
      return data;
    } catch (e) {
      console.error(`  ${f} está corrompido:`, e.message);
      if (f === file) try { fs.renameSync(f, `${f}.corrompido`); } catch {}
    }
  }
  return null;
}

const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(password, salt, 32)).toString('base64')}`;
}
// Aceita também o formato antigo (sha256 sem sal), que é convertido após o acerto
async function checkPassword(password, stored) {
  if (!stored.startsWith('scrypt$')) {
    return same(crypto.createHash('sha256').update(password).digest(), Buffer.from(stored, 'hex'));
  }
  const [, salt, key] = stored.split('$');
  return same(await scrypt(password, Buffer.from(salt, 'base64'), 32), Buffer.from(key, 'base64'));
}
const isOldHash = (stored) => !stored.startsWith('scrypt$');

module.exports = { writeJson, readJson, hashPassword, checkPassword, isOldHash };
