// ===== Estado =====
let ws, myId, myName, roomName;
let isHost = false;
let localStream = null;
let sharing = false;
const peers = new Map();          // peerId -> name
const sendConns = new Map();      // watcherId -> RTCPeerConnection (streamer)
const views = new Map();          // telas que recebo: peerId -> { pc, stream, retries, low }
let recvConn = null;              // conexão da tela principal (a de watchingId)
let hostId = null;
const streamers = new Set();      // peerIds transmitindo agora
let watchingId = null;            // qual stream estou assistindo
let remoteStream = null;          // stream recebido (null = nada chegando)
let resumeWatch = null;           // { uid, until }: quem eu assistia antes de uma queda
let lastStopped = null;           // último stream assistido que acabou (ver 'peer-left')
let userMuted = false;            // mute escolhido pelo usuário (sobrevive a trocas)
let reconnectTries = 0;
let reconnectTimer;

// ICE servers vêm do servidor (STUN + TURN fallback pro P2P furar CGNAT/móvel)
// Ao entrar na sala ele manda também o TURN, com credencial temporária
let RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
fetch('/rtc-config')
  .then((r) => r.json())
  .then((c) => { if (c.iceServers?.length) RTC_CONFIG = { iceServers: c.iceServers }; })
  .catch(() => {});

// Modo privado: vídeo e voz passam pelo TURN e ninguém descobre o IP de ninguém.
// Vale pra sala toda (o dono liga) ou só pra mim (configurações)
let roomState = { locked: false, hidden: false, relay: false, private: false };
let canRelay = false;
let relayMe = localStorage.getItem('relayMe') === '1';
const rtcConfig = () => ({ ...RTC_CONFIG, iceTransportPolicy: roomState.relay || relayMe ? 'relay' : 'all' });

// Contador de visitas — incrementa 1x por sessão, mas sempre exibe
const counted = sessionStorage.getItem('visited');
fetch('/api/visit' + (counted ? '?peek=1' : ''))
  .then((r) => r.json())
  .then((v) => {
    if (!counted) sessionStorage.setItem('visited', '1');
    const el = $('visitCount');
    if (el) el.textContent = (v.count || 0).toLocaleString('pt-BR');
  })
  .catch(() => {});

// ===== Elementos =====
const $ = (id) => document.getElementById(id);

// Emojis em imagem servidos pelo próprio site (GET /emoji/<código>.svg)
if (window.twemoji) Object.assign(twemoji, { base: '/', size: 'emoji', ext: '.svg' });

// Envia só com o socket aberto — ws.send() em CONNECTING lança exceção e
// interrompia no meio quem chamou (ex: parar a transmissão durante um reconnect)
function wsSend(msg) {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}
// O peerId muda a cada conexão; o uid da aba não — é ele que reconhece quem voltou
const resumeFor = (uid) => (uid ? { uid, until: Date.now() + 120000 } : null);
const isResume = (id) => !!resumeWatch && Date.now() < resumeWatch.until && peers.get(id)?.uid === resumeWatch.uid;
// crypto.randomUUID só existe em HTTPS/localhost
const uid = () => crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
const myUid = uid();
// Segredo deste navegador: é ele que prova quem é o dono da sala. Só vai pro servidor
const myKey = (() => {
  let k = localStorage.getItem('key');
  if (!/^[0-9a-f]{48}$/.test(k || '')) {
    k = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('key', k);
  }
  return k;
})();
const ic = (name, cls = '') => `<svg class="ic ${cls}"><use href="#i-${name}"/></svg>`;
const joinOverlay = $('joinOverlay');
const nameInput = $('nameInput');
const roomInput = $('roomInput');
const roomPass = $('roomPass');
const createBtn = $('createBtn');
const roomList = $('roomList');
const refreshRooms = $('refreshRooms');
const joinError = $('joinError');
const peerList = $('peerList');
const peerCount = $('peerCount');
const video = $('screenVideo');
const stage = $('stage');
const emptyState = $('emptyState');
const shareBtn = $('shareBtn');
const stopBtn = $('stopBtn');
const micBtn = $('micBtn');
const micIco = $('micIco');
const liveBadge = $('liveBadge');
const watchingBadge = $('watchingBadge');
const watchingCount = $('watchingCount');
const qualityInfo = $('qualityInfo');
const connStats = $('connStats');
const streamOverlay = $('streamOverlay');
const muteBtn = $('muteBtn');
const volSlider = $('volSlider');
const fitBtn = $('fitBtn');
const pipBtn = $('pipBtn');
const fsBtn = $('fsBtn');
const theaterBtn = $('theaterBtn');
const peersToggleBtn = $('peersToggleBtn');
const settingsBtn = $('settingsBtn');
const settingsPop = $('settingsPop');
const setRes = $('setRes');
const setFps = $('setFps');
const setBitrate = $('setBitrate');
const setAudio = $('setAudio');
const setCodec = $('setCodec');
const setMic = $('setMic');
const setAudioVol = $('setAudioVol');
const setVoiceOut = $('setVoiceOut');
const audioMeter = $('audioMeter');
const amBars = audioMeter ? audioMeter.querySelectorAll('.am-bars i') : [];
const chatPanel = $('chatPanel');
const chatToggleBtn = $('chatToggleBtn');
const chatMessages = $('chatMessages');
const chatInput = $('chatInput');
const emojiBtn = $('emojiBtn');
const emojiPop = $('emojiPop');
const typingEl = $('typing');
const watchBar = $('watchBar');
const micMuteBtn = $('micMuteBtn');

// Celular não compartilha tela: ou a API não existe, ou existe e sempre recusa
const canShare = !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
document.body.classList.toggle('no-share', !canShare);
if (!canShare) $('emptyHint').textContent = 'Quando alguém compartilhar a tela, ela aparece aqui.';

// ===== Lobby =====
let joinPassword = '';
let createHidden = false; // criar a sala já fora da lista
let roomNick = '';        // meu nome na sala (vira "Ana (2)" se já houver uma Ana)
const nick = () => roomNick || myName;
let joined = false;
let lobbyTimer;

// Prefill pela URL (link de convite: ?sala=x&senha=y) + nome salvo
const urlParams = new URLSearchParams(location.search);
roomInput.value = urlParams.get('sala') || '';
// Senha vem no #fragmento, que o navegador não envia ao servidor (não fica em log).
// ?senha= continua aceito pra não quebrar convites antigos
const hashPass = () => new URLSearchParams(location.hash.slice(1)).get('senha') || '';
roomPass.value = hashPass() || urlParams.get('senha') || '';
addEventListener('hashchange', () => {
  if (!joined && hashPass()) { roomPass.value = hashPass(); roomPass.oninput(); }
});
nameInput.value = localStorage.getItem('myName') || '';
joinError.textContent = sessionStorage.getItem('notice') || '';
sessionStorage.removeItem('notice');

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ===== Sessão persistente — F5 volta pra mesma sala =====
const saveSession = (patch) => {
  const safe = { ...JSON.parse(localStorage.getItem('session') || '{}'), ...patch };
  delete safe.pass; // senha de sala nunca fica persistida no localStorage
  localStorage.setItem('session', JSON.stringify(safe));
};
const clearSession = () => localStorage.removeItem('session');
const savedSession = JSON.parse(localStorage.getItem('session') || 'null');
// Migra sessões antigas que ainda guardavam senha em texto puro.
if (savedSession && Object.hasOwn(savedSession, 'pass')) {
  delete savedSession.pass;
  localStorage.setItem('session', JSON.stringify(savedSession));
}
let autoJoining = false;

// Sempre cai no lobby — fechar a guia e voltar não reentra na sala sozinho.
// Única exceção: troca de canal (clique explícito na sidebar marca o flag).
const switchFlag = sessionStorage.getItem('switchJoin');
sessionStorage.removeItem('switchJoin');
const savedName = localStorage.getItem('myName');
if (switchFlag && savedSession?.room && savedName) {
  autoJoining = true;
  myName = savedName;
  roomName = savedSession.room;
  joinPassword = sessionStorage.getItem('switchPassword') || '';
  sessionStorage.removeItem('switchPassword');
  document.body.classList.add('in-room');
  joinOverlay.classList.add('hidden');
  $('myStatus').textContent = 'conectando…';
  connect();
} else if (urlParams.get('sala')) {
  clearSession(); // convite/entrada manual não carrega sessão velha
}

// Destrava o som na primeira interação (auto-join não tem gesto do usuário)
document.addEventListener('click', () => {
  try { audioCtx = audioCtx || new AudioContext(); audioCtx.resume(); } catch {}
}, { once: true });

// Lista de salas abertas (atualiza sozinha enquanto o lobby está aberto)
const roomSearch = $('roomSearch');
let roomsCache = [];
roomSearch.oninput = renderRooms;

async function loadRooms() {
  // Não recria a lista enquanto alguém digita a senha de uma sala (apagava o campo)
  if ([...roomList.querySelectorAll('.room-pass-inline')].some((i) => i.value || i === document.activeElement)) return;
  refreshRooms.classList.add('spin');
  try {
    if (!roomsCache.length) roomList.innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
    roomsCache = await (await fetch('/rooms')).json();
    renderRooms();
  } catch {} finally {
    refreshRooms.classList.remove('spin');
  }
}

function renderRooms() {
  const q = roomSearch.value.trim().toLowerCase();
  const list = roomsCache
    .filter((r) => r.name.toLowerCase().includes(q))
    // Ao vivo primeiro, depois por gente — o lobby mostra o que importa
    .sort((a, b) => (b.sharing - a.sharing) || (b.users - a.users));
  roomList.innerHTML = '';
  if (!list.length) {
    roomList.innerHTML = roomsCache.length
      ? '<div class="room-empty">Nenhuma sala com esse nome.</div>'
      : '<div class="room-empty">Nenhuma sala aberta agora. Crie a primeira abaixo.</div>';
    return;
  }
  list.forEach((r) => {
    const mins = Math.max(0, Math.round((Date.now() - r.lastActive) / 60000));
    const ago = mins < 1 ? 'usada agora' : mins < 60 ? `usada há ${mins} min`
      : mins < 1440 ? `usada há ${Math.floor(mins / 60)} h` : `usada há ${Math.floor(mins / 1440)} d`;
    const el = document.createElement('div');
    el.className = 'room-item' + (r.private ? ' locked' : '') + (r.sharing ? ' hot' : '');
    el.innerHTML = `
      <span class="room-glyph ${r.sharing ? 'hot' : r.users ? 'busy' : ''}">${ic('signal', 'sm')}</span>
      <div class="room-item-info">
        <div class="room-item-name">${escapeHtml(r.name)}${r.private ? ` ${ic('lock', 'xs')}` : ''}</div>
        <div class="room-item-sub">${r.users === 0 ? 'vazia' : `${r.users} ${r.users === 1 ? 'pessoa' : 'pessoas'}`}<span class="dot">·</span>${r.locked ? 'trancada' : r.sharing ? '<span class="live">ao vivo</span>' : r.users ? 'aberta' : ago}</div>
      </div>
      ${r.private ? '<input class="room-pass-inline" type="password" placeholder="Senha" aria-label="Senha da sala" maxlength="64" />' : ''}
      <button class="btn-mini">Entrar</button>`;

    const passEl = el.querySelector('.room-pass-inline');
    const btn = el.querySelector('.btn-mini');
    btn.onclick = () => joinRoom(r.name, passEl ? passEl.value : '', btn);
    if (passEl) {
      passEl.onkeydown = (e) => { if (e.key === 'Enter') btn.click(); };
      // Clicar na linha de sala protegida foca a senha (contextual)
      el.onclick = (e) => { if (e.target === el || e.target.closest('.room-item-info')) passEl.focus(); };
    }
    roomList.appendChild(el);
  });
}
loadRooms();
lobbyTimer = setInterval(loadRooms, 5000);
refreshRooms.onclick = loadRooms;

// ===== Nota de atualização — 1x por versão, por usuário =====
const APP_VERSION = '3.8';
const UPD_NOTES = [
  { icon: 'signal', t: 'Se o site cair ou a internet oscilar, as telas abertas continuam enquanto ele reconecta' },
  { icon: 'alert', t: 'Aviso pra quem transmite quando a imagem está toda preta ou o computador não está dando conta' },
  { icon: 'lock', t: 'Política de conteúdo: o que pode e o que não pode ser transmitido' },
  { icon: 'grid', t: 'Grade: veja até 4 telas ao mesmo tempo. Troque entre Foco e Grade no topo ou com a tecla G' },
  { icon: 'theater', t: '50 temas com fotos reais, além dos desenhados: são mais de 600, todos animados. A animação pausa sozinha com uma tela aberta e dá pra desligar' },
  { icon: 'users', t: 'Quem está na sala aparece em cartões quando ninguém compartilha, e dá pra recolher a lateral' },
  { icon: 'lock', t: 'A sala agora tem dono: dá pra expulsar, bloquear, trancar a sala e tirar ela da lista' },
  { icon: 'mic-off', t: 'Silencie ou ignore alguém só pra você, no menu ao lado do nome' },
  { icon: 'eye', t: 'Modo privado: esconda seu IP de quem está na sala, quando o servidor permitir' },
  { icon: 'screen', t: 'Assista a tela de outra pessoa sem parar a sua transmissão' },
  { icon: 'users', t: 'Barra embaixo do vídeo mostra de quem é a tela e troca com um clique' },
  { icon: 'mic', t: 'Mute do microfone sem sair da voz — botão "Mutar" ou tecla M' },
  { icon: 'link', t: 'Links no chat agora são clicáveis' },
  { icon: 'users', t: 'Foto de perfil: modelos prontos, imagem, GIF animado ou Discord (opcional)' },
  { icon: 'theater', t: 'Temas com imagem: cenas ilustradas, gradientes ou a sua própria foto ou GIF de fundo' },
  { icon: 'theater', t: 'Visual novo: textos maiores, tela de entrada mais simples e configurações organizadas' },
  { icon: 'signal', t: 'Conexão mais estável: a tela volta sozinha depois de uma queda' },
];
const updModal = $('updModal');
const closeUpd = () => {
  updModal?.classList.remove('on');
  localStorage.setItem('appVersion', APP_VERSION);
};
$('updClose') && ($('updClose').onclick = closeUpd);
$('updOk') && ($('updOk').onclick = closeUpd);
$('updTut') && ($('updTut').onclick = () => {
  updModal?.classList.remove('on');
  localStorage.setItem('appVersion', APP_VERSION);
  openTut?.();
});
updModal?.addEventListener('click', (e) => { if (e.target === updModal) closeUpd(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && updModal?.classList.contains('on')) closeUpd();
});

// ===== Tutorial — apresentação do sistema =====
const TUT_STEPS = [
  {
    icon: 'door-in',
    t: 'Entre numa sala',
    d: 'Crie a sua ou entre numa existente, com senha se quiser privacidade. Salas ficam no ar enquanto houver atividade.',
  },
  {
    icon: 'screen',
    t: 'Compartilhe a tela',
    d: 'Clique em Compartilhar Tela e escolha monitor, janela ou aba, com áudio do sistema. Até 8K e 240fps se o hardware aguentar.',
  },
  {
    icon: 'link',
    t: 'Convide a galera',
    d: 'O botão de convite copia um link direto pra sua sala. Quem clicar cai dentro, sem instalar nada.',
  },
  {
    icon: 'users',
    t: 'Assista junto',
    d: 'O vídeo vai direto de quem transmite pra quem assiste via P2P: latência mínima, qualidade máxima.',
  },
  {
    icon: 'chat',
    t: 'Converse e personalize',
    d: 'Chat com emojis, GIFs, figurinhas e reações. No seu perfil tem temas, cores e avatar pra deixar a sala com a sua cara.',
  },
  {
    icon: 'vol-high',
    t: 'Áudio sob controle',
    d: 'Nas engrenagens: volume do som compartilhado, microfone e saída da voz (pra não duplicar call). Clicando nas barrinhas de áudio você muta o som da tela na hora.',
  },
];
const tutModal = $('tutModal'), tutSlide = $('tutSlide'), tutDots = $('tutDots');
const tutNext = $('tutNext'), tutPrev = $('tutPrev');
let tutIdx = 0;

function renderTut() {
  if (!tutSlide) return;
  const s = TUT_STEPS[tutIdx];
  tutSlide.innerHTML = `<div class="tut-icon">${ic(s.icon, 'lg')}</div>
    <div class="tut-title">${s.t}</div><div class="tut-text">${s.d}</div>`;
  tutSlide.style.animation = 'none';
  tutSlide.offsetHeight; // re-arm da animação
  tutSlide.style.animation = '';
  if (tutDots) tutDots.innerHTML = TUT_STEPS.map((_, i) => `<i class="${i === tutIdx ? 'on' : ''}"></i>`).join('');
  if (tutPrev) tutPrev.style.visibility = tutIdx ? 'visible' : 'hidden';
  if (tutNext) tutNext.textContent = tutIdx === TUT_STEPS.length - 1 ? 'Começar' : 'Próximo';
}
const openTut = () => {
  if (!tutModal) return;
  tutIdx = 0;
  renderTut();
  tutModal.classList.add('on');
  tutNext?.focus(); // foco no modal p/ teclado e leitor de tela
};
const closeTut = () => {
  tutModal?.classList.remove('on');
  localStorage.setItem('seenTutorial', '1');
};
tutNext && (tutNext.onclick = () => (tutIdx < TUT_STEPS.length - 1 ? (tutIdx++, renderTut()) : closeTut()));
tutPrev && (tutPrev.onclick = () => { if (tutIdx) { tutIdx--; renderTut(); } });
$('tutSkip') && ($('tutSkip').onclick = closeTut);
tutModal?.addEventListener('click', (e) => { if (e.target === tutModal) closeTut(); });
$('helpBtn') && ($('helpBtn').onclick = openTut);

// Teclado: Esc fecha, ← → navegam os passos
document.addEventListener('keydown', (e) => {
  if (!tutModal?.classList.contains('on')) return;
  if (e.key === 'Escape') closeTut();
  if (e.key === 'ArrowRight') tutNext?.click();
  if (e.key === 'ArrowLeft' && tutIdx) tutPrev?.click();
});

// Boot: novidades só pra quem já conhece o site. Na primeira visita a pessoa cai
// direto no lobby — o tutorial fica no botão "Como funciona"
const firstVisit = !localStorage.getItem('appVersion') && !localStorage.getItem('myName');
if (firstVisit) localStorage.setItem('appVersion', APP_VERSION);
if (localStorage.getItem('appVersion') !== APP_VERSION && updModal && $('updBody')) {
  $('updBody').innerHTML = `
    <div class="upd-version">Versão ${APP_VERSION}</div>
    <div class="upd-title">Novidades do Discordios Stream</div>
    <ul class="upd-list">
      ${UPD_NOTES.map((n) => `<li>${ic(n.icon, 'sm')}<span>${n.t}</span></li>`).join('')}
    </ul>`;
  setTimeout(() => updModal.classList.add('on'), 700);
}

let joiningBtn = null;
function joinRoom(room, password, btn, hidden = false) {
  createHidden = hidden;
  joinError.textContent = '';
  myName = nameInput.value.trim();
  if (!myName) { // nome obrigatório — ninguém entra como "Anônimo"
    joinError.textContent = 'Coloca seu nome pra entrar';
    nameInput.focus();
    return;
  }
  joiningBtn = btn || createBtn;
  joiningBtn.classList.add('loading');
  roomName = room;
  joinPassword = password || '';
  localStorage.setItem('myName', myName);
  history.replaceState(null, '', `?sala=${encodeURIComponent(roomName)}`);
  // Desbloqueia o áudio com o clique do usuário (política do navegador)
  try { audioCtx = audioCtx || new AudioContext(); audioCtx.resume(); } catch {}
  // Pede permissão de notificação (gesto do usuário)
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
  connect();
}

createBtn.onclick = () => {
  const room = roomInput.value.trim();
  if (!room && nameInput.value.trim()) { // sem nome, joinRoom avisa no campo certo
    joinError.textContent = '';
    $('privHint').textContent = 'Dá um nome pra sala.';
    $('privHint').classList.add('err');
    roomInput.focus();
    return;
  }
  joinRoom(room, roomPass.value, null, $('roomHidden').checked);
};

[nameInput, roomInput, roomPass].forEach((el) => {
  el.onkeydown = (e) => { if (e.key === 'Enter') createBtn.click(); };
});

// ===== Links de convite =====
function inviteUrl(room, pwd) {
  let url = `${location.origin}?sala=${encodeURIComponent(room)}`;
  if (pwd) url += `#senha=${encodeURIComponent(pwd)}`;
  return url;
}

function copyLink(url) {
  (navigator.clipboard?.writeText(url) || Promise.reject()).then(
    () => toast('Link de convite copiado!', 'join', 'link'),
    () => prompt('Copie o link:', url)
  );
}

$('inviteBtn').onclick = () => copyLink(inviteUrl(roomName, joinPassword));

roomPass.oninput = () => {
  const hint = $('privHint');
  const hid = $('roomHidden').checked;
  hint.textContent = roomPass.value ? `Só entra quem tiver a senha${hid ? ' e o convite' : ''}.`
    : hid ? 'Fora da lista: entra quem tiver o convite ou souber o nome.' : 'Qualquer pessoa pode entrar.';
  hint.classList.toggle('locked', !!roomPass.value);
  hint.classList.remove('err');
};
roomInput.oninput = $('roomHidden').onchange = roomPass.oninput;
roomPass.oninput();

// ===== WebSocket =====
function connect() {
  // Fecha conexão anterior se existir (ex: tentativa com senha errada)
  if (ws && ws.readyState <= WebSocket.OPEN) ws.close();

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const sock = new WebSocket(`${proto}://${location.host}`);
  ws = sock;
  lastSeen = Date.now();

  ws.onopen = async () => {
    lastSeen = Date.now();
    await freshTicket();
    if (sock !== ws || sock.readyState !== WebSocket.OPEN) return;
    sock.send(JSON.stringify({
      type: 'join', room: roomName, name: myName, password: joinPassword, uid: myUid, key: myKey,
      hidden: createHidden,
      avatar: avatarMsg(true), ticket: discord.ticket,
    }));
  };

  ws.onmessage = async (e) => {
    if (sock !== ws) return; // sobra de uma conexão antiga
    lastSeen = Date.now();
    const msg = JSON.parse(e.data);
    if (msg.type === 'hb') { hasBeat = true; return; }
    if (['chat', 'typing', 'react'].includes(msg.type) && isIgnored(msg.from)) return;

    switch (msg.type) {
      case 'joined':
        if (joined) setAsideMedia(); // voltei de uma queda
        myId = msg.peerId;
        isHost = msg.isHost;
        if (msg.iceServers?.length) RTC_CONFIG = { iceServers: msg.iceServers };
        hostId = msg.hostId;
        joined = true;
        reconnectTries = 0;
        document.body.classList.add('in-room');
        clearInterval(lobbyTimer);
        joiningBtn?.classList.remove('loading');
        peers.clear();
        msg.peers.forEach(({ peerId, ...p }) => peers.set(peerId, p));
        roomNick = msg.name;
        iAmOwner = msg.owner;
        bans = msg.bans || [];
        canRelay = msg.canRelay;
        roomState = msg.room;
        renderRoomState();
        streamers.clear();
        (msg.streamers || []).forEach((id) => streamers.add(id));
        voicers.clear();
        (msg.voicers || []).forEach((id) => voicers.add(id));
        joinOverlay.classList.add('hidden');
        $('topRoomName').textContent = roomName;
        $('myName').textContent = nick();
        profName.value = myName;
        refreshMyPanel();
        $('myStatus').textContent = 'conectado';
        $('myStatus').style.color = 'var(--green)';
        chatInput.placeholder = `Mensagem em ${roomName}`;
        renderPeers();
        loadChannels(); // canais pra troca rápida na sidebar
        syncMBar?.(); // estado inicial dos ícones da hotbar
        // Sala já existia sem senha: a senha digitada não protege nada — avisa
        if (joinPassword && msg.private === false) {
          joinPassword = '';
          toast('Esta sala já existia e é pública — a senha foi ignorada', 'leave', 'alert');
        }
        if (createHidden && !msg.room.hidden) toast('Esta sala já existia e continua aparecendo na lista', 'leave', 'alert');
        createHidden = false;
        if (roomNick !== myName) toast(`Já tem "${myName}" na sala: você aparece como ${roomNick}`, '', 'users');
        privacyNotice();
        saveSession({ room: roomName });
        history.replaceState(null, '', `?sala=${encodeURIComponent(roomName)}`); // tira a senha da URL

        // Reconnect: retoma minha transmissão (capture ainda tá vivo)
        if (sharing && localStream?.active) {
          ws.send(JSON.stringify({ type: 'stream-started' }));
          addChatSys('Reconectado — transmissão retomada');
        }
        // Voz também sobrevive ao reconnect — mic ainda tá capturado
        if (inVoice && micStream?.active) {
          wsSend({ type: 'voice-started' });
          if (micMuted) wsSend({ type: 'voice-mute', on: true });
          voicers.forEach((id) => id !== myId && startVoiceWatch(id));
        }
        // Volta pro stream que eu via; se não transmito, cai no primeiro ao vivo
        // (se ele ainda não voltou, o 'stream-started' dele retoma)
        const back = [...streamers].find(isResume);
        if (back) startWatching(back);
        else if (!sharing) { const id = liveOthers()[0]; if (id) startWatching(id); }
        syncViews();
        // Recarregou transmitindo: a captura morre com a página, avisa pra retomar
        if (autoJoining && savedSession?.wasSharing) {
          toast('Sua transmissão parou ao recarregar — clique em Compartilhar tela pra voltar', 'live', 'screen');
          addChatSys('Sua transmissão foi interrompida ao recarregar a página');
        }
        autoJoining = false;
        break;

      case 'ice-servers': // credencial do TURN renovada (vale pras próximas conexões)
        if (msg.iceServers?.length) RTC_CONFIG = { iceServers: msg.iceServers };
        break;

      case 'join-error':
        // Recusado na volta de uma queda (trancada, bloqueado…): sai de vez, soltando tela e mic
        if (joined) { leaveRoom(msg.reason); break; }
        joinError.textContent = msg.reason || 'Não foi possível entrar na sala';
        joiningBtn?.classList.remove('loading');
        clearSession();
        joinOverlay.classList.remove('hidden');
        document.body.classList.remove('in-room');
        autoJoining = false;
        break;

      case 'kicked':
        leaveRoom(msg.reason);
        break;

      case 'your-name':
        if (msg.name !== roomNick && msg.name !== myName) toast(`Já tem "${myName}" na sala: você aparece como ${msg.name}`, '', 'users');
        roomNick = msg.name;
        $('myName').textContent = nick();
        updateChatAuthor(myId, nick());
        renderPeers();
        break;

      case 'room-state': {
        const old = roomState;
        roomState = msg.room;
        if (old.locked !== roomState.locked) addChatSys(roomState.locked ? 'Sala trancada: ninguém novo entra' : 'Sala destrancada');
        if (old.hidden !== roomState.hidden) addChatSys(roomState.hidden ? 'Sala oculta: só entra quem tiver o convite' : 'A sala voltou pra lista');
        if (old.relay !== roomState.relay) {
          addChatSys(roomState.relay ? 'Modo privado ligado: ninguém vê o IP de ninguém' : 'Modo privado desligado: a conexão volta a ser direta');
          reconnectMedia();
        }
        renderRoomState();
        refreshChannelsSoon();
        break;
      }

      case 'bans':
        bans = msg.bans;
        renderRoomState();
        break;

      case 'peer-joined':
        peers.set(msg.peerId, { name: msg.name, avatar: msg.avatar, uid: msg.uid, pid: msg.pid, owner: msg.owner });
        renderPeers();
        playJoin();
        roomToast(`${msg.name} entrou na sala`, 'join', 'door-in');
        addChatSys(`${msg.name} entrou na sala`);
        break;

      case 'peer-updated': {
        const p = peers.get(msg.peerId);
        if (p) { p.name = msg.name; p.avatar = msg.avatar; }
        updateChatAuthor(msg.peerId, msg.name);
        renderPeers();
        break;
      }

      case 'peer-left': {
        const name = peers.get(msg.peerId)?.name || 'Alguém';
        // Eu assistia essa pessoa e ela caiu: se voltar transmitindo, retomo sozinho
        if (watchingId === msg.peerId || (lastStopped?.id === msg.peerId && Date.now() - lastStopped.at < 2000)) {
          resumeWatch = resumeFor(peers.get(msg.peerId)?.uid);
        }
        peers.delete(msg.peerId);
        streamers.delete(msg.peerId);
        voicers.delete(msg.peerId);
        clearTyping(msg.peerId);
        closeView(msg.peerId);
        skipView.delete(msg.peerId);
        closeSendConn(msg.peerId);
        closeMicSend(msg.peerId);
        closeVoiceConn(msg.peerId);
        renderPeers();
        playLeave();
        const how = msg.kicked ? 'foi removido da sala' : 'saiu da sala';
        roomToast(`${name} ${how}`, 'leave', 'door-out');
        addChatSys(`${name} ${how}`);
        if (menuFor === msg.peerId) closePeerMenu();
        break;
      }

      case 'unwatch': // parou de assistir — libera encoder e upload na hora
        if (msg.kind === 'voice') { closeMicSend(msg.from); break; } // me silenciou
        closeSendConn(msg.from);
        updateWatching();
        break;

      case 'watch':
        // kind: 'voice' = pediu minha voz | senão = pediu minha tela
        if (msg.kind === 'voice') { if (inVoice && micStream) await offerVoiceTo(msg.from); }
        else if (sharing) { setLow(msg.from, msg.low); await offerTo(msg.from); }
        break;

      case 'view-size': // passou a me ver em tamanho pequeno (ou voltou pro grande)
        setLow(msg.from, msg.low);
        sendConns.get(msg.from)?.getSenders().forEach((s) => {
          if (s.track?.kind === 'video') applyEncodingParams(s, lowViewers.has(msg.from));
        });
        break;

      case 'offer':
        if (msg.kind === 'voice') await handleVoiceOffer(msg);
        else await handleOffer(msg);
        break;

      case 'answer': {
        const pc = findConn(msg, true);
        if (pc?.signalingState === 'have-local-offer') {
          try { await pc.setRemoteDescription(msg.sdp); flushIce(pc); }
          catch (err) { console.warn('answer falhou:', err); }
        }
        break;
      }

      case 'ice':
        queueIce(findConn(msg), msg.candidate);
        break;

      case 'voice-started':
        voicers.add(msg.from);
        if (peers.has(msg.from)) peers.get(msg.from).muted = false;
        renderPeers();
        // Se eu tô na voz, peço a voz dele — ele responde com offer kind:'voice'
        if (inVoice) startVoiceWatch(msg.from);
        addChatSys(`${peers.get(msg.from)?.name || 'Alguém'} entrou na voz`);
        break;

      case 'voice-stopped':
        voicers.delete(msg.from);
        closeVoiceConn(msg.from);
        applySpeaking(msg.from, false);
        renderPeers();
        break;

      case 'voice-mute':
        if (peers.has(msg.from)) peers.get(msg.from).muted = msg.on;
        renderPeers();
        break;

      case 'speaking':
        applySpeaking(msg.from, msg.on);
        break;

      case 'chat':
        addChatMsg(msg.name, msg.text, msg.time, msg.from, msg.msgId);
        playNotif();
        clearTyping(msg.from);
        notify(msg.name, msg.text.startsWith('gif:') ? 'enviou uma imagem' : msg.text);
        if (chatPanel.classList.contains('hidden')) {
          chatToggleBtn.classList.add('unread');
          syncMBar?.();
        }
        break;

      case 'rate-limited': // o servidor descartou — não deixa parecer que foi enviada
        if (msg.msgId) chatMessages.querySelector(`[data-msgid="${CSS.escape(msg.msgId)}"]`)?.remove();
        lastChatFrom = null;
        toast('Devagar! Mensagem não enviada', 'leave', 'alert');
        break;

      case 'typing':
        addTyping(msg.from, msg.name);
        break;

      case 'react':
        applyReact(msg.msgId, msg.emoji, msg.from);
        break;

      case 'stream-started': {
        const name = peers.get(msg.from)?.name || 'Alguém';
        streamers.add(msg.from);
        skipView.delete(msg.from);
        renderPeers();
        if (isIgnored(msg.from)) break;
        playStream();
        roomToast(`${name} começou a transmitir`, 'live', 'live');
        addChatSys(`${name} começou a transmitir`);
        notify('AO VIVO', `${name} começou a transmitir`);
        // Auto-assiste se não tô vendo nada (ou pede de novo se tava pendente)
        // Transmitindo não troca sozinho, mas dá pra clicar no nome e assistir
        if (watchingId === msg.from || (!watchingId && (!sharing || isResume(msg.from)))) {
          startWatching(msg.from, true);
        } else if (layout === 'grid') {
          closeView(msg.from); // transmissão nova: a conexão antiga não serve
          syncViews();
        } else if (sharing) {
          addChatSys(`Dá pra assistir ${name} sem parar sua transmissão: use a barra embaixo do vídeo`);
        }
        break;
      }

      case 'stream-stopped': {
        const name = peers.get(msg.from)?.name || 'Alguém';
        streamers.delete(msg.from);
        renderPeers();
        addChatSys(`${name} parou de transmitir`);
        if (watchingId === msg.from) {
          lastStopped = { id: msg.from, at: Date.now() };
          stopWatching();
          // Tinha outro ao vivo? Troca automático pra ele
          const next = liveOthers().find((id) => id !== watchingId);
          if (next && !sharing && !watchingId) startWatching(next);
        } else {
          closeView(msg.from);
          syncViews();
        }
        break;
      }

      case 'host-changed':
        hostId = msg.hostId;
        isHost = hostId === myId;
        renderPeers();
        renderRoomState();
        break;
    }
  };

  ws.onclose = () => {
    if (sock !== ws) return;
    if (!joined) { // ainda no lobby — não reconecta
      joiningBtn?.classList.remove('loading');
      if (autoJoining) { // auto-join falhou: volta pro lobby
        joinOverlay.classList.remove('hidden');
        document.body.classList.remove('in-room');
        autoJoining = false;
      }
      return;
    }
    $('myStatus').textContent = 'reconectando…';
    $('myStatus').style.color = 'var(--text-muted)';
    scheduleReconnect();
  };
}

// A credencial do TURN vale 24h: renova antes de vencer em chamadas longas
setInterval(() => { if (joined) wsSend({ type: 'ice-servers' }); }, 6 * 60 * 60 * 1000);

// Reconecta com backoff exponencial (1s, 2s, 4s… até 15s)
function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  if (!reconnectTries) {
    const media = views.size || sendConns.size || micRecvConns.size;
    toast(media ? 'Conexão com o site perdida. O que está aberto continua enquanto reconecto' : 'Conexão perdida. Reconectando…', 'leave', 'signal');
  }
  // Um pouco de acaso pra sala inteira não bater no servidor no mesmo instante
  const delay = Math.min(500 * 2 ** reconnectTries++, 5000) * (0.8 + Math.random() * 0.4);
  reconnectTimer = setTimeout(connect, delay);
}

// Vídeo e voz vão direto entre as pessoas: seguem vivos mesmo com o site fora do ar.
// Só quando volto pra sala (os ids mudam) troco as conexões antigas por novas — e a
// imagem antiga fica na tela até a nova chegar
const KEEP_MS = 20000;
let ghost = null; // { stream, pc, timer }: a tela que eu via antes da queda
const oldSends = new Set(); // envios antigos, até quem assiste trocar pelo novo

function dropGhost() {
  if (!ghost) return;
  clearTimeout(ghost.timer);
  ghost.pc?.close();
  ghost = null;
}

function closeOldSends() {
  oldSends.forEach((pc) => pc.close());
  oldSends.clear();
}

function setAsideMedia() {
  dropGhost();
  closeOldSends();
  resumeWatch = resumeFor(peers.get(watchingId)?.uid) || resumeWatch;
  const v = views.get(watchingId);
  if (v?.stream && v.pc) {
    ghost = { stream: v.stream, pc: v.pc, timer: setTimeout(() => { dropGhost(); refreshStage(); }, KEEP_MS) };
    v.pc = null; // closeView não pode fechar
  }
  [...views.keys()].forEach(closeView);
  watchingId = null;
  skipView.clear();

  sendConns.forEach((pc) => {
    oldSends.add(pc);
    iceQueue.delete(pc);
    pc.onicecandidate = null;
    pc.onconnectionstatechange = () => {
      if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) { pc.close(); oldSends.delete(pc); }
    };
  });
  sendConns.clear();
  setTimeout(closeOldSends, KEEP_MS);

  [...micSendConns.keys()].forEach(closeMicSend);
  [...micRecvConns.keys()].forEach(closeVoiceConn);
  speakingIds.clear();
}

// Conexão que morreu sem avisar (troca de rede, notebook que dormiu): o navegador pode
// levar minutos pra perceber. O servidor dá sinal a cada 30s
let lastSeen = 0, hasBeat = false;
const online = () => ws?.readyState === WebSocket.OPEN;
function checkSocket() {
  if (!joined || !ws || ws.readyState > WebSocket.OPEN) return;
  const limit = online() ? (hasBeat ? 75000 : Infinity) : 15000;
  if (Date.now() - lastSeen < limit) return;
  ws.onclose = null;
  ws.close();
  ws = null;
  $('myStatus').textContent = 'reconectando…';
  $('myStatus').style.color = 'var(--text-muted)';
  scheduleReconnect();
}
addEventListener('online', () => {
  if (!joined || (ws && ws.readyState <= WebSocket.OPEN)) return;
  reconnectTries = 1;
  scheduleReconnect();
});

// Pedido perdido ou conexão parada: sem isto ficava em "Conectando" pra sempre
const askedVoice = new Map(); // id -> desde quando falta a voz dessa pessoa
function checkMedia() {
  if (!joined || !online()) return;
  const now = Date.now();
  for (const [id, v] of [...views]) {
    const state = v.pc?.connectionState;
    if (state !== 'connected' && now - v.since > (state === 'disconnected' ? 6000 : 15000)) retryWatch(id);
  }
  for (const id of [...askedVoice.keys()]) if (!inVoice || !voicers.has(id) || micRecvConns.has(id)) askedVoice.delete(id);
  if (!inVoice) return;
  for (const id of voicers) {
    if (id === myId || isQuiet(id) || micRecvConns.has(id)) continue;
    if (!askedVoice.has(id)) askedVoice.set(id, now);
    else if (now - askedVoice.get(id) > 15000) { askedVoice.set(id, now); startVoiceWatch(id); }
  }
}
setInterval(() => { checkSocket(); checkMedia(); }, 3000);

// ===== Telas que eu recebo =====
// Foco: uma tela grande. Grade: todas as que estão ao vivo, até MAX_VIEWS.
// A principal (watchingId) é a única com som.
const MAX_VIEWS = 4;
let layout = localStorage.getItem('layout') === 'grid' ? 'grid' : 'focus';
const skipView = new Set(); // fechei na grade, ou não conectou: só volta se eu pedir
const liveOthers = () => [...streamers].filter((id) => id !== myId && !isIgnored(id));
const screenCount = () => liveOthers().length + (sharing ? 1 : 0);
const isGrid = () => layout === 'grid' && screenCount() > 1;

function openView(id) {
  const old = views.get(id);
  if (old?.pc) { iceQueue.delete(old.pc); old.pc.close(); }
  const low = isGrid();
  views.set(id, { pc: null, stream: null, retries: old?.retries || 0, low, since: Date.now() });
  wsSend({ type: 'watch', to: id, low });
}

function closeView(id) {
  const v = views.get(id);
  if (!v) return;
  views.delete(id);
  if (v.pc) { iceQueue.delete(v.pc); v.pc.close(); }
  wsSend({ type: 'unwatch', to: id });
}

// Único lugar que decide o que recebo: abre o que falta, fecha o que sobra
function syncViews() {
  const grid = isGrid();
  let want = watchingId ? [watchingId] : [];
  if (grid) {
    const rank = (id) => (id === watchingId ? 0 : views.has(id) ? 1 : 2);
    want = liveOthers().filter((id) => !skipView.has(id)).sort((a, b) => rank(a) - rank(b)).slice(0, MAX_VIEWS);
    if (!want.includes(watchingId)) watchingId = want[0] || null;
  }
  [...views.keys()].filter((id) => !want.includes(id)).forEach(closeView);
  for (const id of want) {
    const v = views.get(id);
    if (!v) openView(id);
    else if (v.low !== grid) { // na grade a tela é pequena: quem transmite manda menos
      v.low = grid;
      wsSend({ type: 'view-size', to: id, low: grid });
    }
  }
  refreshStage();
  renderPeers();
}

// Põe a tela de alguém como principal (funciona também enquanto transmito)
function startWatching(streamerId, force = false) {
  if (!streamerId || streamerId === myId) return;
  const v = views.get(streamerId);
  if (!force && streamerId === watchingId && v?.stream) return; // já estou vendo
  skipView.delete(streamerId);
  resumeWatch = null;
  watchingId = streamerId;
  if (v && (force || !v.stream)) openView(streamerId);
  syncViews();
}

function setLayout(next, id = watchingId) {
  layout = next;
  localStorage.setItem('layout', next);
  skipView.clear();
  watchingId = id === myId ? null : id;
  syncViews();
}

// ===== Preferência de codec =====
// 'auto': VP9 > VP8 > AV1 (nitidez, mais CPU)
// 'h264': H264 primeiro — encoder de hardware da GPU, libera CPU p/ jogos
function preferHighQualityCodecs(pc) {
  // A spec valida setCodecPreferences contra os codecs do RECEIVER
  const caps = (window.RTCRtpReceiver || RTCRtpSender).getCapabilities?.('video');
  if (!caps) return;
  const order = streamCfg.codec === 'h264'
    ? ['h264', 'vp9', 'vp8', 'av1']
    : ['vp9', 'vp8', 'av1'];
  const rank = (c) => {
    const i = order.indexOf(c.mimeType.split('/')[1].toLowerCase());
    return i === -1 ? order.length : i;
  };
  const sorted = [...caps.codecs].sort((a, b) => rank(a) - rank(b));
  pc.getTransceivers().forEach((t) => {
    if (t.sender.track?.kind === 'video' && t.setCodecPreferences) {
      try { t.setCodecPreferences(sorted); } catch (e) { console.warn('codec:', e); }
    }
  });
}

// ===== Configurações da transmissão (host) =====
const RES = { 720: [1280, 720], 1080: [1920, 1080], 1440: [2560, 1440], 2160: [3840, 2160], 4320: [7680, 4320] };

let streamCfg = {
  res: '1080', fps: 60, bitrate: 12000, audio: true, codec: 'auto', audioVol: 100,
  ...JSON.parse(localStorage.getItem('streamCfg') || '{}'),
};
setRes.value = streamCfg.res;
setFps.value = streamCfg.fps;
setBitrate.value = streamCfg.bitrate;
setAudio.checked = streamCfg.audio;
setCodec.value = streamCfg.codec || 'auto';
setAudioVol.value = streamCfg.audioVol ?? 100;

settingsBtn.onclick = (e) => {
  e.stopPropagation();
  settingsPop.classList.toggle('on');
  settingsBtn.classList.toggle('active');
};
document.addEventListener('click', (e) => {
  if (!settingsPop.contains(e.target)) {
    settingsPop.classList.remove('on');
    settingsBtn.classList.remove('active');
  }
});

function saveCfg() {
  const prevCodec = streamCfg.codec;
  streamCfg = {
    res: setRes.value,
    fps: +setFps.value,
    bitrate: +setBitrate.value,
    audio: setAudio.checked,
    codec: setCodec.value,
    audioVol: +setAudioVol.value,
  };
  localStorage.setItem('streamCfg', JSON.stringify(streamCfg));
  applyStreamCfg();
  // Codec exige nova negociação — re-oferta pra quem tá assistindo
  if (sharing && streamCfg.codec !== prevCodec) {
    // Cópia das chaves: offerTo remove e reinsere no Map, e iterar direto nele
    // nunca terminava (travava a aba)
    [...sendConns.keys()].forEach((id) => offerTo(id));
  }
}
[setRes, setFps, setBitrate, setAudio, setCodec].forEach((el) => (el.onchange = saveCfg));

// Volume do áudio compartilhado — aplica no GainNode na hora, sem renegociar
setAudioVol.oninput = () => {
  streamCfg.audioVol = +setAudioVol.value;
  audioMeter.classList.toggle('muted', streamCfg.audioVol === 0);
  localStorage.setItem('streamCfg', JSON.stringify(streamCfg));
  if (audioProc) audioProc.gain.gain.value = streamCfg.audioVol / 100;
};

// Mute rápido: clicar no VU meter muta/desmuta o áudio compartilhado
let lastAudioVol = 100;
audioMeter.onclick = () => {
  if (!sharing || !localStream?.getAudioTracks().length) return;
  if (streamCfg.audioVol > 0) {
    lastAudioVol = streamCfg.audioVol;
    streamCfg.audioVol = 0;
    toast('Áudio compartilhado mutado', 'leave', 'vol-mute');
  } else {
    streamCfg.audioVol = lastAudioVol || 100;
    toast('Áudio compartilhado ativo', 'join', 'vol-high');
  }
  setAudioVol.value = streamCfg.audioVol;
  audioMeter.classList.toggle('muted', streamCfg.audioVol === 0);
  localStorage.setItem('streamCfg', JSON.stringify(streamCfg));
  if (audioProc) audioProc.gain.gain.value = streamCfg.audioVol / 100;
};

// Quem me vê na grade recebe uma versão leve: poupa o upload e a placa de vídeo
const LOW = { h: 720, fps: 30, kbps: 2500 };
const lowViewers = new Set();
const setLow = (id, on) => (on ? lowViewers.add(id) : lowViewers.delete(id));

// Aplica os parâmetros de envio num sender (res/fps/bitrate ao vivo, sem recapturar)
function applyEncodingParams(sender, low = false) {
  const p = sender.getParameters();
  p.encodings = p.encodings?.length ? p.encodings : [{}];
  const enc = p.encodings[0];

  const rate = low ? Math.min(streamCfg.bitrate || LOW.kbps, LOW.kbps) : streamCfg.bitrate;
  if (rate) enc.maxBitrate = rate * 1000;
  else delete enc.maxBitrate;
  enc.maxFramerate = low ? Math.min(streamCfg.fps, LOW.fps) : streamCfg.fps;
  enc.priority = 'high'; // vídeo tem prioridade na alocação de recursos

  // Desativa SVC (camadas temporais do VP9/AV1) — alguns drivers corrompem
  // o vídeo inteiro em blocos quando SVC tá ativo. L1T1 = camada única.
  enc.scalabilityMode = 'L1T1';

  // Downscale no encoder: captura nativa, envia na resolução escolhida
  const s = localStream?.getVideoTracks()[0]?.getSettings();
  const targetH = low ? Math.min(RES[streamCfg.res][1], LOW.h) : RES[streamCfg.res][1];
  if (s?.height && s.height > targetH) enc.scaleResolutionDownBy = s.height / targetH;
  else delete enc.scaleResolutionDownBy;

  // 'balanced' degrada resolução se a rede não aguentar — melhor que
  // 'maintain-resolution', que força res cheia e vira sopa de pixels
  // Sob carga, sacrifica resolução em vez de fps — stream de jogo fluida
  // (mantém framerate, degrada nitidez, nunca sopa de pixel)
  p.degradationPreference = 'maintain-framerate';
  sender.setParameters(p).catch((e) => console.warn('setParameters falhou:', e));
}

// Aplica as configurações ao vivo, sem reiniciar a transmissão
function applyStreamCfg() {
  if (!sharing || !localStream) return;

  // FPS muda na captura também (preview local acompanha)
  localStream.getVideoTracks()[0]?.applyConstraints({
    frameRate: { ideal: streamCfg.fps, max: 240 },
  }).catch(() => {});

  const atrack = localStream.getAudioTracks()[0];
  if (atrack) atrack.enabled = streamCfg.audio;

  sendConns.forEach((pc, id) => {
    pc.getSenders().forEach((s) => {
      if (s.track?.kind === 'video') applyEncodingParams(s, lowViewers.has(id));
    });
  });
}

// ===== HOST: capturar e transmitir =====
// Modal próprio: escolhe o tipo de fonte — o seletor nativo já abre na aba certa
const capModal = $('capModal');
const capTiles = $('capTiles');
let capSurface = 'monitor';
let capturing = false;

shareBtn.onclick = () => {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    toast('Este navegador não permite compartilhar a tela', 'leave', 'alert');
    return;
  }
  capModal.classList.add('on');
};
$('emptyInvite').onclick = () => $('inviteBtn').click();
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  capModal.classList.remove('on');
  settingsPop.classList.remove('on');
  settingsBtn.classList.remove('active');
});
$('capCancel').onclick = () => capModal.classList.remove('on');
capModal.onclick = (e) => { if (e.target === capModal) capModal.classList.remove('on'); };
capTiles.querySelectorAll('.cap-tile').forEach((t) => {
  t.onclick = () => {
    capSurface = t.dataset.s;
    capTiles.querySelectorAll('.cap-tile').forEach((x) => x.classList.toggle('sel', x === t));
  };
});
$('capContinue').onclick = () => {
  capModal.classList.remove('on');
  startCapture(capSurface);
};

async function startCapture(surface) {
  if (capturing || sharing) return; // seletor do navegador já aberto
  capturing = true;
  try {
    // Captura sempre em qualidade nativa — resolução de envio é ajustada no encoder
    // (assim dá pra trocar ao vivo sem recapturar a tela)
    localStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: 7680 },
        height: { ideal: 4320 },
        frameRate: { ideal: streamCfg.fps, max: 240 },
        displaySurface: surface, // abre o seletor nativo já na aba certa
      },
      // áudio da aba/sistema quando o navegador permitir. restrictOwnAudio tira da
      // captura o som desta página (senão a tela que eu assisto voltaria como eco)
      audio: streamCfg.audio ? { restrictOwnAudio: true } : false,
      systemAudio: 'include',
      surfaceSwitching: 'include', // permite trocar a fonte no meio da live
    });
  } catch (e) {
    if (e?.name !== 'NotAllowedError') toast('Não foi possível capturar a tela', 'leave', 'alert');
    return; // NotAllowedError = usuário cancelou
  } finally {
    capturing = false;
  }

  const vtrack = localStream.getVideoTracks()[0];
  // 'motion' = prioriza fluidez (ideal pra jogos); 'detail' seguraria nitidez
  // mas derrubaria o fps quando a GPU tá ocupada
  vtrack.contentHint = 'motion';

  vtrack.onended = stopSharing; // usuário clicou em "parar" do navegador

  sharing = true;
  guardEcho();
  syncViews(); // mostra minha tela — ou segue na que eu já estava assistindo
  shareBtn.classList.add('hidden');
  stopBtn.classList.add('on');
  renderPeers();
  wsSend({ type: 'stream-started' });
  addChatSys('Você começou a transmitir');
  saveSession({ wasSharing: true });
  startAudioMeter(); // VU meter — confirma visualmente que o áudio tá saindo
  startShareChecks();
  syncMBar?.();
  // Viewers pedem o stream via 'watch' — quem não tá vendo nada conecta automático
};

// ===== Avisos pra quem transmite =====
// Imagem toda preta: costuma ser conteúdo protegido (DRM) ou tela bloqueada. O site só
// avisa: não identifica o programa, não guarda a imagem e não contorna a proteção
const isBlack = (px) => {
  let dark = 0;
  for (let i = 0; i < px.length; i += 4) if (Math.max(px[i], px[i + 1], px[i + 2]) < 12) dark++;
  return dark / (px.length / 4) > 0.985;
};
let blackTimer, loadTimer;
function startShareChecks() {
  stopShareChecks();
  const track = localStream.getVideoTracks()[0];
  const c = document.createElement('canvas');
  c.width = 48; c.height = 27;
  const g = c.getContext('2d', { willReadFrequently: true });
  let black = 0, busy = false, warned = false;
  const grab = window.ImageCapture ? new ImageCapture(track) : null;
  blackTimer = setInterval(async () => {
    if (busy || !grab || track.readyState !== 'live' || track.muted) return;
    busy = true; // tela parada pode demorar a entregar um quadro
    try {
      const bmp = await grab.grabFrame();
      g.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      black = isBlack(g.getImageData(0, 0, c.width, c.height).data) ? black + 1 : 0;
      if (!black) warned = false;
      if (black >= 3 && !warned && sharing) {
        warned = true;
        toast('Sua transmissão está toda preta. Alguns serviços bloqueiam a captura', 'leave', 'alert');
        addChatSys('Só você vê este aviso: sua transmissão está toda preta. Serviços como Disney+ e Netflix protegem os filmes contra captura, e o site não contorna isso. Veja a Política de conteúdo em "Compartilhar tela".');
      }
    } catch {} finally { busy = false; }
  }, 3000);

  // O navegador diz quando encolhe a imagem por falta de processador ou de internet
  const streak = {}, told = new Set();
  loadTimer = setInterval(async () => {
    const seen = new Set();
    for (const [id, pc] of [...sendConns]) {
      if (lowViewers.has(id)) continue;
      const stats = await pc.getStats().catch(() => null);
      const full = track.getSettings().height || 0;
      const want = Math.min(full, RES[streamCfg.res][1]);
      stats?.forEach((r) => {
        if (r.type === 'outbound-rtp' && r.kind === 'video' && r.frameHeight && r.frameHeight < want * 0.7) seen.add(r.qualityLimitationReason);
      });
    }
    for (const why of ['cpu', 'bandwidth']) {
      streak[why] = seen.has(why) ? (streak[why] || 0) + 1 : 0;
      if (streak[why] < 4 || told.has(why) || !sharing) continue;
      told.add(why);
      addChatSys(why === 'cpu'
        ? 'Só você vê este aviso: seu computador não está dando conta da transmissão. Nas configurações, tente "Jogos (H264)" ou uma resolução menor.'
        : 'Só você vê este aviso: sua internet não está dando conta de enviar nessa qualidade. Nas configurações, diminua a resolução ou a taxa de bits.');
    }
  }, 5000);
}
function stopShareChecks() {
  clearInterval(blackTimer);
  clearInterval(loadTimer);
}

// VU meter discreto pro streamer — analyser no audio track da captura
let meterSrc, meterAnalyser, meterRaf, meterData;

function startAudioMeter() {
  stopAudioMeter();
  if (!localStream?.getAudioTracks().length) return;
  try {
    audioCtx = audioCtx || new AudioContext();
    audioCtx.resume(); // pode nascer suspenso (autoplay policy)
    // Mede o stream PROCESSADO — o VU mostra o que realmente sai (mute = barras mortas)
    const shared = getSharedAudioTrack();
    meterSrc = audioCtx.createMediaStreamSource(new MediaStream([shared]));
    meterAnalyser = audioCtx.createAnalyser();
    meterAnalyser.fftSize = 64;
    meterSrc.connect(meterAnalyser); // só analisa — não vai pro alto-falante
    meterData = new Uint8Array(meterAnalyser.frequencyBinCount);
    audioMeter.classList.add('on');
    audioMeter.classList.toggle('muted', streamCfg.audioVol === 0);
    const tick = () => {
      meterRaf = requestAnimationFrame(tick);
      meterAnalyser.getByteFrequencyData(meterData);
      for (let i = 0; i < amBars.length; i++) {
        const v = meterData[Math.floor((i * meterData.length) / amBars.length)] / 255;
        amBars[i].style.transform = `scaleY(${Math.max(0.28, Math.min(1, v * 1.15))})`;
      }
    };
    tick();
  } catch {}
}

function stopAudioMeter() {
  cancelAnimationFrame(meterRaf);
  try { meterSrc?.disconnect(); } catch {}
  audioMeter.classList.remove('on');
}

stopBtn.onclick = stopSharing;

function stopSharing() {
  if (!sharing) return;
  sharing = false;
  wsSend({ type: 'stream-stopped' });
  addChatSys('Você parou de transmitir');
  saveSession({ wasSharing: false });
  localStream?.getTracks().forEach((t) => t.stop());
  audioProc?.ctx?.close().catch(() => {});
  audioProc = null;
  localStream = null;
  [...sendConns.keys()].forEach(closeSendConn);
  closeOldSends();
  stopShareChecks();
  shareBtn.classList.remove('hidden');
  stopBtn.classList.remove('on');
  stopAudioMeter();
  if (echoMuted) userMuted = echoMuted = false; // sem captura não há mais eco
  syncViews(); // se eu assistia alguém, continua assistindo
  renderPeers();
  syncMBar?.();
}

// Áudio compartilhado passa por um GainNode — volume/mute ao vivo sem renegociar
let audioProc = null; // { ctx, gain, src, track }
function getSharedAudioTrack() {
  const src = localStream?.getAudioTracks()[0];
  if (!src) return null;
  if (!audioProc || audioProc.src !== src) {
    audioProc?.ctx?.close().catch(() => {});
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(new MediaStream([src]));
    const gain = ctx.createGain();
    gain.gain.value = streamCfg.audioVol / 100;
    const dest = ctx.createMediaStreamDestination();
    source.connect(gain).connect(dest);
    audioProc = { ctx, gain, src, track: dest.stream.getAudioTracks()[0] };
  }
  return audioProc.track;
}

// HOST: cria conexão e envia offer a um viewer
async function offerTo(viewerId) {
  closeSendConn(viewerId);
  if (!localStream) return;
  const pc = new RTCPeerConnection(rtcConfig());
  pc.cid = uid(); // identifica esta conexão na sinalização (ver findConn)
  sendConns.set(viewerId, pc);
  updateWatching();

  // Stream de saída: vídeo direto + áudio já processado pelo GainNode
  const outStream = new MediaStream();
  localStream.getVideoTracks().forEach((t) => outStream.addTrack(t));
  const sharedAudio = getSharedAudioTrack();
  if (sharedAudio) outStream.addTrack(sharedAudio);

  for (const track of outStream.getTracks()) {
    const sender = pc.addTrack(track, outStream);
    if (track.kind === 'video') applyEncodingParams(sender, lowViewers.has(viewerId));
  }
  preferHighQualityCodecs(pc);

  pc.onicecandidate = (e) => {
    if (e.candidate) wsSend({ type: 'ice', to: viewerId, candidate: e.candidate, cid: pc.cid });
  };
  pc.onconnectionstatechange = () => {
    // 'disconnected' é passageiro (oscilação de rede) e costuma voltar sozinho
    if (pc.connectionState === 'failed' && sendConns.get(viewerId) === pc) {
      closeSendConn(viewerId);
      updateWatching();
    }
  };

  try {
    await pc.setLocalDescription(await pc.createOffer());
  } catch (e) { // conexão fechada/substituída no meio da negociação
    if (sendConns.get(viewerId) === pc) { closeSendConn(viewerId); updateWatching(); }
    return;
  }
  wsSend({ type: 'offer', to: viewerId, sdp: pc.localDescription, cid: pc.cid });
}

function closeSendConn(viewerId) {
  const pc = sendConns.get(viewerId);
  if (pc) { pc.close(); iceQueue.delete(pc); }
  sendConns.delete(viewerId);
}

// Acha a conexão a que uma mensagem se refere. Duas pessoas podem se assistir (ou
// se ouvir) ao mesmo tempo, então existem DUAS conexões entre o mesmo par: só o id
// do peer não basta — os candidatos ICE iam pra conexão errada e o vídeo não abria.
function findConn(msg, senderOnly = false) {
  const voice = msg.kind === 'voice';
  const out = (voice ? micSendConns : sendConns).get(msg.from);
  const inc = senderOnly ? null
    : voice ? micRecvConns.get(msg.from)
      : views.get(msg.from)?.pc;
  if (msg.cid) return [out, inc].find((pc) => pc?.cid === msg.cid);
  return out || inc; // cliente antigo, sem cid
}

// ICE que chega antes do remoteDescription ia pro catch e era perdida —
// em conexões remotas (latência) isso matava o handshake. Fila por conexão.
const iceQueue = new Map(); // RTCPeerConnection -> candidate[]
function queueIce(pc, cand) {
  if (!pc) return;
  if (pc.remoteDescription) pc.addIceCandidate(cand).catch(() => {});
  else {
    const q = iceQueue.get(pc) || [];
    q.push(cand);
    iceQueue.set(pc, q);
  }
}
function flushIce(pc) {
  const q = iceQueue.get(pc) || [];
  iceQueue.delete(pc);
  q.forEach((c) => pc.addIceCandidate(c).catch(() => {}));
}

// ===== VIEWER: receber stream =====
async function handleOffer(msg) {
  const v = views.get(msg.from);
  if (!v) { // não pedi (ou já troquei de stream)
    wsSend({ type: 'unwatch', to: msg.from });
    return;
  }
  if (v.pc) { iceQueue.delete(v.pc); v.pc.close(); }
  const pc = new RTCPeerConnection(rtcConfig());
  pc.cid = msg.cid;
  v.pc = pc;
  v.stream = null;
  v.since = Date.now();
  const current = () => views.get(msg.from)?.pc === pc;

  pc.onicecandidate = (e) => {
    if (e.candidate) wsSend({ type: 'ice', to: msg.from, candidate: e.candidate, cid: pc.cid });
  };

  pc.ontrack = (e) => {
    if (!e.streams[0] || !current()) return;
    v.stream = e.streams[0];
    if (msg.from === watchingId) guardEcho();
    refreshStage();
  };

  pc.onconnectionstatechange = () => {
    if (!current()) return;
    v.since = Date.now();
    if (pc.connectionState === 'connected') v.retries = 0;
    if (pc.connectionState === 'failed') retryWatch(msg.from);
  };

  try {
    await pc.setRemoteDescription(msg.sdp);
    flushIce(pc); // aplica os candidatos que chegaram antes da descrição
    await pc.setLocalDescription(await pc.createAnswer());
  } catch (e) {
    if (current()) { console.warn('offer falhou:', e); retryWatch(msg.from); }
    return;
  }
  wsSend({ type: 'answer', to: msg.from, sdp: pc.localDescription, cid: pc.cid });
}

// Conexão P2P falhou: tenta de novo algumas vezes antes de desistir
function retryWatch(streamerId) {
  if (!online()) return; // sem o site não dá pra pedir de novo; ao voltar, tudo é refeito
  const v = views.get(streamerId);
  if (v && streamers.has(streamerId) && v.retries < 3) {
    v.retries++;
    openView(streamerId);
    refreshStage();
    return;
  }
  skipView.add(streamerId);
  dropView(streamerId);
  toast(`Não foi possível conectar à tela de ${peers.get(streamerId)?.name || 'alguém'}`, 'leave', 'alert');
}

// Para de ver uma tela, seja a principal ou outra da grade
function dropView(id) {
  closeView(id);
  dropGhost();
  if (watchingId === id) watchingId = null;
  syncViews();
}
const stopWatching = () => dropView(watchingId);

// Único lugar que decide o que aparece na tela principal: quem eu assisto tem
// prioridade; sem isso, mostra minha própria transmissão; senão, tela vazia.
let stageStream = null;
function refreshStage() {
  recvConn = views.get(watchingId)?.pc || null;
  if (views.get(watchingId)?.stream) dropGhost();
  remoteStream = views.get(watchingId)?.stream || ghost?.stream || null;
  // Na grade minha tela tem o próprio quadro; não ocupa o de quem está conectando
  const stream = remoteStream || (sharing && !(isGrid() && watchingId) ? localStream : null);
  const on = !!stream;
  video.muted = !remoteStream || userMuted; // nunca toca meu próprio áudio
  if (stream !== stageStream) {
    stageStream = stream;
    video.srcObject = stream;
    resetConnStats();
    if (on) {
      showQuality();
      video.play().catch((e) => {
        if (e.name !== 'NotAllowedError' || stream !== stageStream) return;
        // Autoplay com som bloqueado: toca mudo em vez de ficar tela preta
        userMuted = true;
        video.muted = true;
        syncMuteBtn();
        video.play().catch(() => {});
        toast('Som bloqueado pelo navegador — clique no volume pra ativar', '', 'vol-mute');
      });
    } else clearInterval(qualityTimer);
  }
  video.classList.toggle('on', on);
  stage.classList.toggle('streaming', on);
  streamOverlay.classList.toggle('on', on);
  qualityInfo.classList.toggle('on', on);
  liveBadge.classList.toggle('on', on);
  syncMuteBtn();
  renderWatchBar();
}

// Diz de quem é a tela aberta e oferece as outras transmissões da sala
function renderWatchBar() {
  renderTiles();
  const others = liveOthers().filter((id) => id !== watchingId);
  const nameOf = (id) => peers.get(id)?.name || 'Alguém';
  const label = document.createElement('span');
  label.className = 'wb-label';
  const who = document.createElement('b');
  if (watchingId) {
    who.textContent = nameOf(watchingId);
    label.append(remoteStream ? 'Assistindo: ' : 'Conectando à tela de ', who);
  } else if (sharing) {
    who.textContent = 'sua própria tela';
    label.append('Vendo: ', who);
  } else label.append('Ao vivo agora:');

  const chip = (text, onclick, id) => {
    const b = document.createElement('button');
    b.className = 'wb-chip';
    const av = document.createElement('span');
    av.className = 'avatar';
    av.ariaHidden = 'true';
    paintAvatar(av, avatarInfo(id, id === myId ? myName : peers.get(id)?.name));
    b.append(av);
    if (id !== myId) b.insertAdjacentHTML('beforeend', '<span class="live-mark"></span>');
    b.append(text);
    b.onclick = onclick;
    return b;
  };
  watchBar.replaceChildren(label,
    ...others.map((id) => chip(`Ver tela de ${nameOf(id)}`, () => startWatching(id), id)),
    ...(sharing && watchingId ? [chip('Ver minha tela', () => stopWatching(), myId)] : []));
  watchBar.classList.toggle('on', !isGrid() && !!(watchingId || sharing || others.length));
}

// ===== Quadros do palco =====
// Foco: só a principal. Grade: um quadro por tela. Ninguém ao vivo: um cartão por pessoa.
const tilesEl = $('tiles'), mainTile = $('mainTile'), layoutSeg = $('layoutSeg');
const tileEls = new Map(); // id -> quadro com vídeo (reaproveitado, senão a imagem pisca)
const personName = (id) => (id === myId ? nick() : peers.get(id)?.name || 'Alguém');

const tileBtn = (icon, label, run) => {
  const b = document.createElement('button');
  b.className = 'ovl-btn';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = ic(icon, 'sm');
  b.onclick = run;
  return b;
};

// Nome, som e fechar de cada quadro. Clicar no resto do quadro abre em Foco
function paintTile(el, id) {
  const main = id === (watchingId || myId), mine = id === myId, seen = mine || views.has(id);
  const key = [id, main, seen, !!views.get(id)?.stream, personName(id), userMuted].join('|');
  el.classList.toggle('speaking', speakingIds.has(id));
  el.dataset.id = id;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.querySelectorAll('.tile-ui').forEach((x) => x.remove());
  const ui = (tag, cls) => Object.assign(document.createElement(tag), { className: `tile-ui ${cls}` });

  const open = ui('button', 'tile-open');
  open.title = seen ? 'Ver em tamanho grande' : 'Assistir';
  open.setAttribute('aria-label', mine ? 'Ver minha tela em tamanho grande' : `${seen ? 'Ver grande a' : 'Assistir à'} tela de ${personName(id)}`);
  open.onclick = () => (seen ? setLayout('focus', id) : startWatching(id));

  const name = ui('span', 'tile-name');
  const text = document.createElement('span');
  text.textContent = mine ? 'Sua tela' : personName(id);
  name.append(text);
  if (main && !mine) name.insertAdjacentHTML('beforeend', ic(userMuted ? 'vol-mute' : 'vol-high', 'xs'));

  const parts = [open, name];
  if (!mine && seen) {
    const tools = ui('span', 'tile-tools');
    if (!main) tools.append(tileBtn('vol-high', `Ouvir a tela de ${personName(id)}`, () => startWatching(id)));
    tools.append(tileBtn('x', `Parar de ver ${personName(id)}`, () => { skipView.add(id); dropView(id); }));
    parts.push(tools);
  }
  if (!mine && !views.get(id)?.stream) {
    const wait = ui('span', 'tile-wait'), av = document.createElement('span'), note = document.createElement('span');
    av.className = 'avatar';
    paintAvatar(av, avatarInfo(id, personName(id)));
    note.textContent = seen ? 'Conectando…' : 'Assistir';
    note.className = seen ? '' : 'tile-go';
    wait.append(av, note);
    parts.unshift(wait);
  }
  el.append(...parts);
}

function personTile(id) {
  const el = document.createElement(id === myId ? 'div' : 'button');
  el.className = 'tile person' + (speakingIds.has(id) ? ' speaking' : '');
  el.dataset.id = id;
  const av = document.createElement('span'), name = document.createElement('span');
  av.className = 'avatar';
  paintAvatar(av, avatarInfo(id, id === myId ? myName : personName(id)));
  name.className = 'tile-name';
  name.append(Object.assign(document.createElement('span'), { textContent: personName(id) + (id === myId ? ' (você)' : '') }));
  const voice = id === myId ? inVoice : voicers.has(id);
  if (voice) name.insertAdjacentHTML('beforeend', voiceIcon(id === myId ? micMuted : peers.get(id)?.muted));
  el.append(av, name);
  if (id !== myId) {
    el.setAttribute('aria-label', `Opções de ${personName(id)}`);
    el.onclick = (e) => { e.stopPropagation(); openPeerMenu(id, el); };
  }
  return el;
}

function renderTiles() {
  const live = liveOthers(), grid = isGrid();
  const people = !screenCount() && peers.size > 0;
  const single = !grid && stage.classList.contains('streaming');
  stage.classList.toggle('grid', grid);
  stage.classList.toggle('people', people);
  document.body.classList.toggle('multi', grid || people);

  layoutSeg.hidden = screenCount() < 2;
  for (const b of layoutSeg.children) {
    b.classList.toggle('on', b.dataset.layout === layout);
    b.setAttribute('aria-pressed', b.dataset.layout === layout);
  }

  const shown = grid ? [...(sharing ? [myId] : []), ...live] : [];
  const mainId = watchingId || (sharing ? myId : null);
  mainTile.hidden = !(single || (grid && mainId));
  if (!grid) { mainTile.querySelectorAll('.tile-ui').forEach((x) => x.remove()); delete mainTile.dataset.key; mainTile.classList.remove('speaking'); }
  for (const [id, el] of tileEls) {
    if (shown.includes(id) && id !== mainId) continue;
    const v = el.querySelector('video');
    if (v) v.srcObject = null;
    el.remove();
    tileEls.delete(id);
  }
  shown.forEach((id, i) => {
    let el = id === mainId ? mainTile : tileEls.get(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tile';
      const v = document.createElement('video');
      v.autoplay = v.playsInline = v.muted = true; // só a principal tem som
      el.append(v);
      tileEls.set(id, el);
      tilesEl.append(el);
    }
    if (el !== mainTile) {
      const v = el.querySelector('video'), stream = id === myId ? localStream : views.get(id)?.stream || null;
      if (v.srcObject !== stream) { v.srcObject = stream; if (stream) v.play().catch(() => {}); }
      v.hidden = !stream;
    }
    el.style.order = i;
    paintTile(el, id);
  });

  tilesEl.querySelectorAll('.person').forEach((x) => x.remove());
  if (people) tilesEl.append(...[myId, ...peers.keys()].map(personTile));
  fitTiles();

  // Aviso no lugar da tela
  emptyState.hidden = single || grid;
  const title = emptyState.querySelector('h2'), hint = $('emptyHint');
  title.textContent = watchingId ? `Conectando à tela de ${personName(watchingId)}…`
    : live.length ? 'Escolha uma tela pra assistir' : 'Ninguém está compartilhando';
  hint.hidden = !!live.length;
  $('emptyInvite').hidden = !!live.length;
}

// Maior tamanho 16:9 em que todos os quadros cabem no palco
function fitTiles() {
  const els = [...tilesEl.children].filter((x) => !x.hidden);
  const people = stage.classList.contains('people');
  if (!people && !stage.classList.contains('grid')) return;
  const box = tilesEl.getBoundingClientRect(), gap = 8, pad = 16;
  const size = (n) => {
    let best = 0;
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c);
      best = Math.max(best, Math.min((box.width - pad - gap * (c - 1)) / c, ((box.height - pad - gap * (r - 1)) / r) * 16 / 9));
    }
    return Math.floor(best);
  };
  tilesEl.querySelector('.more')?.remove();
  let n = els.length, w = size(n);
  // Sala cheia em tela pequena: mostra os que cabem num tamanho legível
  while (people && w < 96 && n > 2) w = size(--n);
  els.forEach((x, i) => x.classList.toggle('cut', people && n < els.length && i >= n - 1));
  if (people && n < els.length) {
    const more = document.createElement('div');
    more.className = 'tile person more';
    more.textContent = `+${els.length - n + 1}`;
    tilesEl.append(more);
  }
  if (people) w = Math.min(w, 340);
  tilesEl.style.setProperty('--tw', `${w}px`);
}
new ResizeObserver(() => fitTiles()).observe(stage);

layoutSeg.onclick = (e) => {
  const b = e.target.closest('button');
  if (b && b.dataset.layout !== layout) setLayout(b.dataset.layout);
};
document.addEventListener('keydown', (e) => {
  if (!joined || e.ctrlKey || e.metaKey || e.altKey || e.key?.toLowerCase() !== 'g' || screenCount() < 2) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  setLayout(layout === 'grid' ? 'focus' : 'grid');
});

// Sem restrictOwnAudio (Chrome antigo, Firefox), o som de quem eu assisto entraria
// na minha captura e voltaria como eco — começa mudo, a pessoa liga se quiser
let echoMuted = false;
function guardEcho() {
  if (!sharing || !watchingId || userMuted || !localStream?.getAudioTracks().length) return;
  if (navigator.mediaDevices.getSupportedConstraints?.().restrictOwnAudio) return;
  userMuted = echoMuted = true;
  toast('Tela assistida ficou muda pra não dar eco na sua transmissão', '', 'vol-mute');
}

// ===== Chat de voz — mesh P2P de áudio (mesma sinalização, kind:'voice') =====
let micDeviceId = localStorage.getItem('micId') || '';
let voiceOutId = localStorage.getItem('voiceOutId') || '';

// Lista os microfones (labels só aparecem depois de permitir o mic uma vez)
async function listMics() {
  if (!navigator.mediaDevices?.enumerateDevices || !setMic) return;
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const mics = devs.filter((d) => d.kind === 'audioinput');
    setMic.innerHTML = '<option value="">Padrão do sistema</option>' +
      mics.map((d, i) => `<option value="${d.deviceId}">${escapeHtml(d.label || `Microfone ${i + 1}`)}</option>`).join('');
    if (![...setMic.options].some((o) => o.value === micDeviceId)) micDeviceId = '';
    setMic.value = micDeviceId;
    // Saídas de áudio — voz da call pode ir pro fone e não voltar pra captura
    if (setVoiceOut) {
      const outs = devs.filter((d) => d.kind === 'audiooutput');
      setVoiceOut.innerHTML = '<option value="">Padrão do sistema</option>' +
        outs.map((d, i) => `<option value="${d.deviceId}">${escapeHtml(d.label || `Saída ${i + 1}`)}</option>`).join('');
      if (![...setVoiceOut.options].some((o) => o.value === voiceOutId)) voiceOutId = '';
      setVoiceOut.value = voiceOutId;
    }
  } catch {}
}
listMics();
navigator.mediaDevices?.addEventListener?.('devicechange', listMics); // plugou fone/mic → atualiza

setMic && (setMic.onchange = async () => {
  micDeviceId = setMic.value;
  localStorage.setItem('micId', micDeviceId);
  // Trocou o mic com a voz ligada → sai e volta com o dispositivo novo
  if (inVoice) {
    const wasMuted = micMuted;
    leaveVoice();
    await toggleVoice();
    if (wasMuted && inVoice) setMicMuted(true);
  }
});

// Anti-echo: roteia a voz remota pra outra saída (fone) — a captura do sistema
// não pega a call, acaba a duplicidade pros espectadores
function applyVoiceOut() {
  document.querySelectorAll('audio[id^="va-"]').forEach((el) => {
    el.setSinkId?.(voiceOutId).catch(() => {});
  });
}
setVoiceOut && (setVoiceOut.onchange = () => {
  voiceOutId = setVoiceOut.value;
  localStorage.setItem('voiceOutId', voiceOutId);
  applyVoiceOut();
});

let micStream = null;
let inVoice = false;
let micMuted = false;             // na call, mas sem transmitir minha voz
const micSendConns = new Map(); // quem me ouve: watcherId -> pc
const micRecvConns = new Map(); // quem eu ouço:  streamerId -> pc
const voicers = new Set();

let joiningVoice = false;
async function toggleVoice() {
  if (inVoice) return leaveVoice();
  if (joiningVoice) return; // clique duplo abria dois microfones
  joiningVoice = true;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true,
        ...(micDeviceId ? { deviceId: { exact: micDeviceId } } : {}),
      },
    });
  } catch (e) {
    toast(
      e?.name === 'NotAllowedError' ? 'Mic bloqueado pelo navegador' : 'Sem acesso ao microfone',
      'leave', 'alert'
    );
    return;
  } finally {
    joiningVoice = false;
  }
  inVoice = true;
  listMics(); // permissão concedida → labels reais dos dispositivos
  micStream.getAudioTracks()[0].onended = leaveVoice;
  wsSend({ type: 'voice-started' });
  addChatSys('Você entrou na voz');
  voicers.forEach((id) => id !== myId && startVoiceWatch(id)); // ouço quem já tá na voz
  startSpeakingDetect(); // anel verde de quem fala
  updateMicBtn();
}

function leaveVoice() {
  if (!inVoice) return;
  inVoice = false;
  micMuted = false;
  wsSend({ type: 'voice-stopped' });
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  micSendConns.forEach((pc) => { iceQueue.delete(pc); pc.close(); });
  micSendConns.clear();
  [...micRecvConns.keys()].forEach(closeVoiceConn);
  stopSpeakingDetect();
  addChatSys('Você saiu da voz');
  updateMicBtn();
}

// Detecção de fala — analyser no meu mic, broadcast 'speaking' com histéresis
let speakCtx, speakTimer, speaking = false;
function startSpeakingDetect() {
  stopSpeakingDetect();
  try {
    speakCtx = new AudioContext();
    speakCtx.resume().catch(() => {}); // política de autoplay do mobile
    const src = speakCtx.createMediaStreamSource(micStream);
    const an = speakCtx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const data = new Uint8Array(an.fftSize);
    let quietTicks = 5; // começa em silêncio
    speakTimer = setInterval(() => {
      // RMS do sinal no tempo — mede o volume real da voz, não bins de frequência
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const d = data[i] - 128; sum += d * d; }
      const rms = Math.sqrt(sum / data.length);
      // On: voz detectada | Off: só depois de ~5 ticks (800ms) de silêncio
      const talking = rms > 5;
      if (talking) quietTicks = 0; else quietTicks++;
      const next = talking || quietTicks < 5;
      if (next !== speaking) {
        speaking = next;
        wsSend({ type: 'speaking', on: speaking });
        applySpeaking(myId, speaking);
      }
    }, 160);
  } catch {}
}
function stopSpeakingDetect() {
  clearInterval(speakTimer);
  speakCtx?.close().catch(() => {});
  speakCtx = null;
  if (speaking) { speaking = false; applySpeaking(myId, false); }
}
// Marca visual: anel verde no peer que tá falando
const speakingIds = new Set(); // renderPeers recria as linhas — guarda quem fala
function applySpeaking(peerId, on) {
  if (on) speakingIds.add(peerId); else speakingIds.delete(peerId);
  document.querySelectorAll(`:is(.peer, .tile)[data-id="${peerId}"]`).forEach((x) => x.classList.toggle('speaking', on));
}

function updateMicBtn() {
  micBtn.classList.toggle('live', inVoice);
  micBtn.querySelector('span').textContent = inVoice ? 'Sair da voz' : 'Entrar na voz';
  micIco.setAttribute('href', inVoice ? '#i-door-out' : '#i-mic');
  micMuteBtn.classList.toggle('on', inVoice);
  micMuteBtn.classList.toggle('muted', micMuted);
  micMuteBtn.setAttribute('aria-pressed', micMuted);
  micMuteBtn.querySelector('span').textContent = micMuted ? 'Mutado' : 'Mutar';
  micMuteBtn.title = micMuted ? 'Ativar microfone (M)' : 'Mutar microfone (M)';
  $('micMuteIco').setAttribute('href', micMuted ? '#i-mic-off' : '#i-mic');
  renderPeers(); // badge de mic na minha linha também
}

// Desliga só a minha voz: continuo na call ouvindo todo mundo
function setMicMuted(on) {
  if (!inVoice || !micStream) return;
  micMuted = on;
  micStream.getAudioTracks().forEach((t) => { t.enabled = !on; });
  wsSend({ type: 'voice-mute', on });
  updateMicBtn();
}
micMuteBtn.onclick = () => setMicMuted(!micMuted);
document.addEventListener('keydown', (e) => {
  if (!inVoice || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.key?.toLowerCase() !== 'm') return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  setMicMuted(!micMuted);
});

function startVoiceWatch(streamerId) {
  if (streamerId === myId || isQuiet(streamerId)) return;
  wsSend({ type: 'watch', to: streamerId, kind: 'voice' });
}

// HOST do áudio: eu falo → crio pc por ouvinte e mando offer
async function offerVoiceTo(watcherId) {
  closeMicSend(watcherId);
  const pc = new RTCPeerConnection(rtcConfig());
  pc.cid = uid();
  micSendConns.set(watcherId, pc);
  micStream.getTracks().forEach((t) => pc.addTrack(t, micStream));
  pc.onicecandidate = (e) =>
    e.candidate && wsSend({ type: 'ice', to: watcherId, candidate: e.candidate, kind: 'voice', cid: pc.cid });
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' && micSendConns.get(watcherId) === pc) closeMicSend(watcherId);
  };
  try {
    await pc.setLocalDescription(await pc.createOffer());
  } catch { // saí da voz / conexão substituída no meio da negociação
    if (micSendConns.get(watcherId) === pc) closeMicSend(watcherId);
    return;
  }
  wsSend({ type: 'offer', to: watcherId, sdp: pc.localDescription, kind: 'voice', cid: pc.cid });
}
const closeMicSend = (id) => {
  const pc = micSendConns.get(id);
  if (pc) { iceQueue.delete(pc); pc.close(); micSendConns.delete(id); }
};

// OUVINTE: recebo o offer, toco o áudio e respondo
async function handleVoiceOffer(msg) {
  if (!inVoice || isQuiet(msg.from)) return; // só ouve quem está na voz
  closeVoiceConn(msg.from);
  const pc = new RTCPeerConnection(rtcConfig());
  pc.cid = msg.cid;
  micRecvConns.set(msg.from, pc);
  pc.onicecandidate = (e) =>
    e.candidate && wsSend({ type: 'ice', to: msg.from, candidate: e.candidate, kind: 'voice', cid: pc.cid });
  pc.ontrack = (e) => {
    let el = $(`va-${msg.from}`);
    if (!el) {
      el = document.createElement('audio');
      el.id = `va-${msg.from}`;
      el.autoplay = true;
      document.body.appendChild(el);
      el.setSinkId?.(voiceOutId).catch(() => {}); // saída escolhida (anti-echo)
    }
    el.srcObject = e.streams[0];
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState !== 'failed' || micRecvConns.get(msg.from) !== pc) return;
    closeVoiceConn(msg.from);
    if (inVoice && voicers.has(msg.from)) startVoiceWatch(msg.from); // pede de novo
  };
  try {
    await pc.setRemoteDescription(msg.sdp);
    flushIce(pc);
    await pc.setLocalDescription(await pc.createAnswer());
  } catch {
    if (micRecvConns.get(msg.from) === pc) closeVoiceConn(msg.from);
    return;
  }
  wsSend({ type: 'answer', to: msg.from, sdp: pc.localDescription, kind: 'voice', cid: pc.cid });
}
function closeVoiceConn(streamerId) {
  const pc = micRecvConns.get(streamerId);
  if (pc) { iceQueue.delete(pc); pc.close(); micRecvConns.delete(streamerId); }
  $(`va-${streamerId}`)?.remove();
}

micBtn.onclick = () => {
  // getUserMedia só existe em contexto seguro (https/localhost) — IP local http falha
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Voz indisponível: o site precisa estar em HTTPS', 'leave', 'alert');
    return;
  }
  toggleVoice();
};

// ===== Controles do stream (estilo Discord) =====
let fitMode = 'contain'; // 'contain' = barras pretas mantendo proporção | 'fill' = estica

fitBtn.onclick = () => {
  fitMode = fitMode === 'contain' ? 'fill' : 'contain';
  video.classList.toggle('stretch', fitMode === 'fill');
  fitBtn.classList.toggle('active', fitMode === 'fill');
  fitBtn.title = fitMode === 'fill' ? 'Ajustar à tela (manter proporção)' : 'Esticar para preencher';
};

const toggleFs = async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    const hasVideo = video.classList.contains('on');
    // Stage leva o overlay junto — controles disponíveis dentro do fullscreen
    // (estilo YouTube). iOS Safari só faz fullscreen em <video> — fallback.
    const req = stage.requestFullscreen || stage.webkitRequestFullscreen?.bind(stage);
    if (req) {
      await req.call(stage);
      // Mobile: fullscreen pede landscape (lock só vale dentro de fs)
      try { await screen.orientation?.lock?.('landscape'); } catch {}
    } else if (hasVideo && video.webkitEnterFullscreen) {
      video.webkitEnterFullscreen(); // iOS Safari
    } else {
      throw new Error('unsupported');
    }
  } catch {
    toast('Não foi possível entrar em tela cheia', 'leave', 'alert');
  }
};
fsBtn.onclick = toggleFs;
video.ondblclick = toggleFs; // duplo clique = tela cheia

// Touch: overlay do player aparece no toque e some sozinho (estilo YouTube)
if (matchMedia('(hover: none)').matches) {
  let ovlFlashT;
  const flashOvl = () => {
    if (!streamOverlay.classList.contains('on')) return;
    streamOverlay.classList.add('flash');
    clearTimeout(ovlFlashT);
    ovlFlashT = setTimeout(() => streamOverlay.classList.remove('flash'), 2600);
  };
  stage.addEventListener('pointerdown', flashOvl);
  stage.addEventListener('pointermove', flashOvl);

  // Swipe → direita fecha o drawer do chat (gesto natural de voltar)
  let swipeX = null;
  chatPanel.addEventListener('touchstart', (e) => { swipeX = e.touches[0].clientX; }, { passive: true });
  chatPanel.addEventListener('touchend', (e) => {
    if (swipeX !== null && e.changedTouches[0].clientX - swipeX > 72) {
      chatPanel.classList.add('hidden');
    }
    swipeX = null;
  }, { passive: true });
}

pipBtn.onclick = async () => {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await video.requestPictureInPicture();
  } catch {}
};

const syncMuteBtn = () => {
  muteBtn.innerHTML = ic(userMuted ? 'vol-mute' : volSlider.value < 50 ? 'vol-low' : 'vol-high');
  if (isGrid() && watchingId) paintTile(mainTile, watchingId);
};

muteBtn.onclick = () => {
  userMuted = !userMuted;
  echoMuted = false;
  video.muted = !remoteStream || userMuted;
  syncMuteBtn();
};

volSlider.oninput = () => {
  video.volume = volSlider.value / 100;
  userMuted = volSlider.value === '0';
  video.muted = !remoteStream || userMuted;
  syncMuteBtn();
};

// Quando a resolução do stream muda (ex: jogo 4:3), o <video> dispara 'resize'
// e o object-fit já recalcula as barras pretas automaticamente.
video.onresize = () => {
  if (video.srcObject) showQualityOnce(video.srcObject);
};

// ===== Chat =====
chatToggleBtn.onclick = () => {
  chatPanel.classList.toggle('hidden');
  chatToggleBtn.classList.remove('unread');
};

chatInput.onkeydown = (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const text = chatInput.value.trim();
  if (!text) return;
  const msgId = uid();
  if (!wsSend({ type: 'chat', text, msgId })) {
    toast('Sem conexão — mensagem não enviada', 'leave', 'alert');
    return;
  }
  addChatMsg(nick(), text, Date.now(), myId, msgId);
  chatInput.value = '';
};

// ===== Sons estilo Discord (sintetizados via Web Audio) =====
let audioCtx;

function tone(freqs, dur = 0.25, vol = 0.12, type = 'sine') {
  try {
    audioCtx = audioCtx || new AudioContext();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    freqs.forEach(([f, at]) => o.frequency.setValueAtTime(f, t + at));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  } catch {}
}

const playNotif = () => tone([[940, 0], [660, 0.09]], 0.28);          // msg no chat
const playJoin = () => tone([[440, 0], [660, 0.08]], 0.22);           // entrou na sala
const playLeave = () => tone([[660, 0], [440, 0.08]], 0.22);          // saiu da sala
const playStream = () => tone([[587, 0], [880, 0.07], [1174, 0.14]], 0.35); // começou a transmitir

// ===== Toasts =====
function toast(text, kind = '', icon = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  if (icon) el.insertAdjacentHTML('beforeend', ic(icon, 'sm'));
  el.appendChild(document.createTextNode(text));
  $('toasts').appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  }, 3500);
}

// Entrou/saiu/ao vivo já fica no chat — só vira aviso flutuante com o chat fechado
function roomToast(...args) {
  if (!chatPanel.offsetWidth) toast(...args);
}

function addChatSys(text) {
  const nearBottom = chatNearBottom();
  const el = document.createElement('div');
  el.className = 'chat-sys';
  el.textContent = text;
  chatMessages.appendChild(el);
  lastChatFrom = null; // quebra o agrupamento
  if (nearBottom) chatMessages.scrollTop = chatMessages.scrollHeight;
}

let lastChatFrom = null;
let lastChatTime = 0;

function chatNearBottom() {
  return chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 80;
}

const REACTS = ['👍', '❤️', '😂', '🔥'];
const msgReacts = new Map(); // msgId -> Map<emoji, Set<peerId>>

// Cor do avatar puxada pro tom do texto — legível em qualquer tema
const whoColor = (bg) => `color-mix(in srgb, ${bg} var(--who-mix, 60%), var(--ice))`;

function addChatMsg(name, text, time, from, msgId) {
  const nearBottom = chatNearBottom();
  const t = new Date(time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  // Agrupa mensagens seguidas da mesma pessoa (< 5 min), estilo Discord
  const grouped = from === lastChatFrom && time - lastChatTime < 5 * 60 * 1000;

  const el = document.createElement('div');
  el.className = grouped ? 'chat-msg compact' : 'chat-msg';
  el.dataset.msgid = msgId || '';
  el.dataset.from = from || '';
  const av = avatarInfo(from, name);

  const reactBar = `<div class="react-bar">${REACTS.map((r) => `<button data-e="${r}">${r}</button>`).join('')}</div>`;

  if (grouped) {
    el.innerHTML = `${reactBar}<span class="time-inline">${t}</span><div class="txt"></div><div class="reactions"></div>`;
  } else {
    el.innerHTML = `${reactBar}
      <div class="avatar" style="background:${av.bg}">${av.html}</div>
      <div>
        <span class="who"></span><span class="time">${t}</span>
        <div class="txt"></div>
        <div class="reactions"></div>
      </div>`;
    const whoEl = el.querySelector('.who');
    whoEl.textContent = name;
    whoEl.style.color = whoColor(av.bg); // nome na cor do avatar — estilo Discord
  }
  // GIF/figurinha (domínio giphy validado) ou texto comum com twemoji
  const txtEl = el.querySelector('.txt');
  let gifUrl = null;
  if (text.startsWith('gif:')) {
    try {
      const u = new URL(text.slice(4));
      if (u.protocol === 'https:' && (u.hostname === 'giphy.com' || u.hostname.endsWith('.giphy.com'))) {
        gifUrl = u.href;
      }
    } catch {}
  }
  if (gifUrl) {
    const img = document.createElement('img');
    img.className = 'chat-gif';
    img.src = gifUrl;
    img.loading = 'lazy';
    txtEl.appendChild(img);
  } else {
    // Índices ímpares do split são os links; o resto entra como texto puro
    text.split(/(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/i).forEach((part, i) => {
      if (i % 2 === 0) { txtEl.append(part); return; }
      const a = document.createElement('a');
      a.href = part;
      a.textContent = part;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      txtEl.append(a);
    });
    window.twemoji?.parse(el); // emoji nativo → imagem estilo Discord
  }

  if (msgId) {
    el.querySelectorAll('.react-bar button').forEach((b) => {
      b.onclick = () => sendReact(msgId, b.dataset.e);
    });
  } else {
    el.querySelector('.react-bar')?.remove();
  }

  chatMessages.appendChild(el);

  lastChatFrom = from;
  lastChatTime = time;
  // Só rola pro fim se já estiver perto do fim ou se for sua própria mensagem
  if (nearBottom || from === myId) {
    chatMessages.scrollTop = chatMessages.scrollHeight;
    $('chatJump').classList.remove('on');
  } else {
    $('chatJump').classList.add('on');
  }
}

$('chatJump').onclick = () => {
  chatMessages.scrollTop = chatMessages.scrollHeight;
  $('chatJump').classList.remove('on');
};
chatMessages.onscroll = () => {
  if (chatNearBottom()) $('chatJump').classList.remove('on');
};

// iOS Safari não encolhe o viewport pro teclado — rola o input pra vista
chatInput.addEventListener('focus', () => {
  setTimeout(() => chatInput.scrollIntoView({ block: 'end', behavior: 'smooth' }), 300);
});

// ===== UI =====
const COLORS = ['#5865f2', '#23a55a', '#f0b232', '#e74c8b', '#9b59f2', '#1abc9c'];
const colorFor = (id) => COLORS[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

const voiceIcon = (muted) => `<svg class="ic xs vmic${muted ? ' muted' : ''}"><use href="#i-mic${muted ? '-off' : ''}"/></svg>`;

function renderPeers() {
  peerList.innerHTML = '';
  const all = [...peers.entries()];
  peerCount.textContent = all.length + 1;

  // Eu primeiro — estilo Discord: você sempre aparece na lista
  if (myId) {
    const me = document.createElement('div');
    const canPreview = sharing && !!watchingId; // volta pra prévia da minha tela
    me.className = 'peer' + (canPreview ? ' clickable' : '') + (speakingIds.has(myId) ? ' speaking' : '');
    if (canPreview) { me.title = 'Clique pra ver sua própria tela'; me.onclick = () => stopWatching(); }
    me.dataset.id = myId;
    const myAv = avatarInfo(myId, myName);
    me.innerHTML = `
      <div class="avatar-wrap">
        <div class="avatar" style="background:${myAv.bg}">${myAv.html}</div>
        <div class="presence"></div>
      </div>
      <div class="name"></div>
      ${discordMark(myAv)}
      <span class="you">(você)</span>
      <span class="peer-tags">
        ${inVoice ? voiceIcon(micMuted) : ''}
        ${sharing ? '<span class="live-mark" title="Ao vivo"></span>' : ''}
        ${hostTag(myId, iAmOwner)}
      </span>`;
    me.querySelector('.name').textContent = nick();
    peerList.appendChild(me);
  }

  for (const [id, p] of all) {
    const el = document.createElement('div');
    el.dataset.id = id;
    const streaming = streamers.has(id);
    const av = avatarInfo(id, p.name);
    el.className = 'peer' +
      (streaming && id !== myId ? ' clickable' : '') +
      (watchingId === id ? ' watching' : '') +
      (speakingIds.has(id) ? ' speaking' : '');
    el.innerHTML = `
      <div class="avatar-wrap">
        <div class="avatar" style="background:${av.bg}">${av.html}</div>
        <div class="presence"></div>
      </div>
      <div class="name"></div>
      ${discordMark(av)}
      <span class="peer-tags">
        ${isIgnored(id) ? '<span class="tag">Ignorado</span>' : isQuiet(id) ? '<span class="tag">Sem voz</span>' : ''}
        ${voicers.has(id) ? voiceIcon(p.muted) : ''}
        ${streaming ? '<span class="live-mark" title="Ao vivo"></span>' : ''}
        ${streaming ? `<span class="tag go">${views.has(id) ? 'Vendo' : 'Assistir'}</span>`
          : hostTag(id, p.owner)}
      </span>
      <button class="peer-more" aria-haspopup="menu">${ic('dots', 'sm')}</button>`;
    el.querySelector('.name').textContent = p.name;
    const more = el.querySelector('.peer-more');
    more.setAttribute('aria-label', `Opções de ${p.name}`);
    more.title = 'Opções';
    more.onclick = (e) => { e.stopPropagation(); openPeerMenu(id, more); };
    if (streaming && id !== myId) {
      el.title = 'Clique pra assistir';
      el.onclick = () => startWatching(id);
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.onkeydown = (e) => { if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); startWatching(id); } };
    }
    peerList.appendChild(el);
  }
  updateWatching();
  renderWatchBar();
  refreshChannelsSoon();
}

// Marca quem manda na sala. O dono é quem criou; sem ele, o host é quem está há mais tempo
const hostTag = (id, owner) => (owner ? '<span class="tag">Dono</span>' : id === hostId ? '<span class="tag">Host</span>' : '');

// ===== Silenciar e ignorar (só pra mim) =====
// Guardado neste navegador pelo código da pessoa nesta sala, então vale quando ela volta
let quietList = JSON.parse(localStorage.getItem('quiet') || '{}'); // pid → 'mute' | 'ignore'
const isIgnored = (id) => quietList[peers.get(id)?.pid] === 'ignore';
const isQuiet = (id) => !!quietList[peers.get(id)?.pid];

function setQuiet(id, mode) {
  const pid = peers.get(id)?.pid;
  if (!pid) return;
  delete quietList[pid]; // reinsere no fim: os mais antigos saem primeiro
  if (mode) quietList[pid] = mode;
  quietList = Object.fromEntries(Object.entries(quietList).slice(-300));
  localStorage.setItem('quiet', JSON.stringify(quietList));

  if (mode) {
    if (micRecvConns.has(id)) wsSend({ type: 'unwatch', to: id, kind: 'voice' });
    closeVoiceConn(id);
  } else if (inVoice && voicers.has(id)) startVoiceWatch(id);
  if (mode === 'ignore') {
    clearTyping(id);
    closeView(id);
    if (watchingId === id) watchingId = null;
  }
  syncViews();
  chatMessages.querySelectorAll(`.chat-msg[data-from="${id}"]`).forEach((m) => { m.hidden = mode === 'ignore'; });
  updateChatAuthor(id, peers.get(id).name);
  renderPeers();
}

// ===== Menu de cada pessoa =====
const peerMenu = $('peerMenu');
let menuFor = null, menuBtn = null;
function closePeerMenu() {
  menuFor = null;
  peerMenu.classList.remove('on');
}
function openPeerMenu(id, btn) {
  if (menuFor === id) { closePeerMenu(); return; }
  const p = peers.get(id);
  if (!p) return;
  menuFor = id;
  menuBtn = btn;
  const mode = quietList[p.pid];
  const item = (label, note, run, danger) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitem');
    b.className = danger ? 'danger' : '';
    const t = document.createElement('b'), s = document.createElement('span');
    t.textContent = label;
    s.textContent = note;
    b.append(t, s);
    b.onclick = (e) => {
      e.stopPropagation();
      if (danger && !b.dataset.sure) { // remover alguém pede um segundo clique
        b.dataset.sure = '1';
        t.textContent = 'Clique de novo pra confirmar';
        return;
      }
      closePeerMenu();
      run();
    };
    return b;
  };
  const title = document.createElement('div');
  title.className = 'pm-title';
  title.textContent = p.name;
  const items = [title,
    mode === 'mute' ? item('Voltar a ouvir', 'Você ouve a voz de novo', () => setQuiet(id, null))
      : mode !== 'ignore' && item('Silenciar pra mim', 'Só você deixa de ouvir a voz', () => setQuiet(id, 'mute')),
    mode === 'ignore' ? item('Parar de ignorar', 'Voz, chat e foto voltam', () => setQuiet(id, null))
      : item('Ignorar', 'Esconde voz, chat e foto só pra você', () => setQuiet(id, 'ignore'))];
  if (isHost && !p.owner) items.push(item('Expulsar da sala', 'Pode voltar em 5 minutos', () => wsSend({ type: 'kick', to: id }), true));
  if (iAmOwner && !p.owner) items.push(item('Bloquear na sala', 'Não entra mais até você liberar', () => wsSend({ type: 'kick', to: id, ban: true }), true));
  peerMenu.replaceChildren(...items.filter(Boolean));
  peerMenu.classList.add('on');
  const r = btn.getBoundingClientRect();
  peerMenu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - peerMenu.offsetWidth - 8))}px`;
  peerMenu.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - peerMenu.offsetHeight - 8))}px`;
  peerMenu.querySelector('button').focus();
}
document.addEventListener('click', (e) => { if (menuFor && !peerMenu.contains(e.target)) closePeerMenu(); });
document.addEventListener('keydown', (e) => {
  if (!menuFor) return;
  if (e.key === 'Escape') {
    const again = peerList.querySelector(`[data-id="${menuFor}"] .peer-more`) || menuBtn;
    closePeerMenu();
    again.focus();
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const all = [...peerMenu.querySelectorAll('button')];
  all[(all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
});

// ===== Opções da sala (host e dono) e privacidade =====
let iAmOwner = false;
let bans = []; // só o dono recebe: [{ id, name }]
const roomModal = $('roomModal');
const NO_TURN = 'Indisponível: o servidor está sem TURN configurado.';

function renderRoomState() {
  $('roomBtn').hidden = !isHost;
  if (!isHost) roomModal.classList.remove('on');
  $('roomFlags').replaceChildren(...[
    roomState.locked && 'Trancada', roomState.hidden && 'Oculta', roomState.relay && 'Privada',
  ].filter(Boolean).map((t) => Object.assign(document.createElement('span'), { className: 'flag', textContent: t })));

  $('optLocked').checked = roomState.locked;
  $('optHidden').checked = roomState.hidden;
  $('optRelay').checked = roomState.relay;
  $('optRelay').disabled = !canRelay && !roomState.relay;
  $('optRelayNote').textContent = canRelay
    ? 'Vídeo e voz passam pelo servidor: ninguém descobre o IP de ninguém. Pode ficar um pouco mais lento.' : NO_TURN;
  $('ownerOpts').hidden = !iAmOwner;
  $('hostOnly').hidden = iAmOwner;
  $('banBox').hidden = !iAmOwner || !bans.length;
  $('banList').replaceChildren(...bans.map((b) => {
    const row = document.createElement('div');
    row.className = 'ban-row';
    const n = document.createElement('span'), btn = document.createElement('button');
    n.textContent = b.name;
    btn.className = 'btn-mini';
    btn.textContent = 'Liberar';
    btn.setAttribute('aria-label', `Liberar ${b.name}`);
    btn.onclick = () => wsSend({ type: 'unban', id: b.id });
    row.append(n, btn);
    return row;
  }));

  $('setRelay').checked = relayMe;
  $('setRelay').disabled = !canRelay && !relayMe;
  $('setRelayNote').textContent = relayMe && !canRelay
    ? 'Ligado, mas o servidor está sem TURN: vídeo e voz não conectam até você desligar.'
    : canRelay ? 'Normalmente a conexão é direta e quem está na sala pode descobrir seu IP. Ligado, tudo passa pelo servidor.'
      : `A conexão é direta: quem está na sala pode descobrir seu IP. ${NO_TURN}`;
}
$('roomBtn').onclick = () => { renderRoomState(); roomModal.classList.add('on'); $('roomClose').focus(); };
$('roomClose').onclick = () => { roomModal.classList.remove('on'); $('roomBtn').focus(); };
roomModal.onclick = (e) => { if (e.target === roomModal) $('roomClose').click(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && roomModal.classList.contains('on')) $('roomClose').click(); });

// Política de conteúdo: abre na entrada e na janela de compartilhar
const policyModal = $('policyModal');
let policyFrom = null;
document.querySelectorAll('.policy-open').forEach((b) => {
  b.onclick = () => { policyFrom = b; policyModal.classList.add('on'); $('policyClose').focus(); };
});
const closePolicy = () => { policyModal.classList.remove('on'); policyFrom?.focus(); };
$('policyClose').onclick = $('policyOk').onclick = closePolicy;
policyModal.onclick = (e) => { if (e.target === policyModal) closePolicy(); };
addEventListener('keydown', (e) => { // antes dos outros: Esc fecha só a política
  if (e.key !== 'Escape' || !policyModal.classList.contains('on')) return;
  e.stopImmediatePropagation();
  closePolicy();
}, true);
for (const [id, field] of [['optLocked', 'locked'], ['optHidden', 'hidden'], ['optRelay', 'relay']]) {
  $(id).onchange = (e) => {
    // Quem confirma é o servidor ('room-state'): sem resposta, a chave volta como estava
    if (!wsSend({ type: 'room-set', [field]: e.target.checked })) toast('Sem conexão — nada foi mudado', 'leave', 'alert');
    setTimeout(renderRoomState, 1500);
  };
}
$('setRelay').onchange = (e) => {
  relayMe = e.target.checked;
  localStorage.setItem('relayMe', relayMe ? '1' : '0');
  renderRoomState();
  reconnectMedia(true);
};

// Refaz vídeo e voz com a configuração nova. mine: também o que eu envio
function reconnectMedia(mine) {
  [...views.keys()].forEach(openView);
  refreshStage();
  if (inVoice) voicers.forEach((id) => startVoiceWatch(id));
  if (!mine) return;
  [...sendConns.keys()].forEach((id) => offerTo(id));
  if (inVoice && micStream) [...micSendConns.keys()].forEach((id) => offerVoiceTo(id));
}

// Uma vez por navegador: a conexão direta mostra o IP
function privacyNotice() {
  if (relayMe && !canRelay) toast('Modo privado ligado, mas o servidor está sem TURN: nada vai conectar', 'leave', 'alert');
  if (localStorage.getItem('ipNote') || roomState.relay || relayMe) return;
  localStorage.setItem('ipNote', '1');
  addChatSys('Vídeo e voz vão direto entre as pessoas: quem está na sala pode descobrir seu IP. Entre só com quem você confia ou veja "Privacidade" nas configurações.');
}

function updateWatching() {
  if (sharing) {
    watchingBadge.classList.add('on');
    watchingCount.textContent = sendConns.size;
  } else {
    watchingBadge.classList.remove('on');
  }
}

// ===== Status de conexão (ping / bitrate / perda) =====
let lastRx = 0, lastRxT = 0; // viewer: bytes recebidos
let lastTx = 0, lastTxT = 0; // host: bytes enviados

function resetConnStats() {
  lastRx = lastRxT = lastTx = lastTxT = 0;
  connStats.classList.remove('on');
}

async function updateConnStats() {
  try {
    if (sharing && !remoteStream) {
      // HOST: pior ping entre os viewers + bitrate total de upload
      let rtt = 0, bytes = 0;
      for (const pc of sendConns.values()) {
        const stats = await pc.getStats();
        stats.forEach((r) => {
          if (r.type === 'candidate-pair' && r.nominated) {
            rtt = Math.max(rtt, (r.currentRoundTripTime || 0) * 1000);
          }
          if (r.type === 'outbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) {
            bytes += r.bytesSent;
          }
        });
      }
      const now = performance.now();
      const kbps = lastTxT ? (Math.max(0, bytes - lastTx) * 8) / ((now - lastTxT) / 1000) / 1000 : 0;
      lastTx = bytes; lastTxT = now;
      if (sendConns.size) renderConnStats(rtt, kbps, 0);
    } else if (recvConn) {
      // VIEWER: ping até o host + bitrate recebido + perda de pacotes
      const stats = await recvConn.getStats();
      let rtt = 0, bytes = 0, lost = 0, received = 0;
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.nominated) {
          rtt = Math.max(rtt, (r.currentRoundTripTime || 0) * 1000);
        }
        if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) {
          bytes = r.bytesReceived;
          lost = r.packetsLost;
          received = r.packetsReceived;
        }
      });
      const now = performance.now();
      const kbps = lastRxT ? (Math.max(0, bytes - lastRx) * 8) / ((now - lastRxT) / 1000) / 1000 : 0;
      lastRx = bytes; lastRxT = now;
      const loss = received ? (lost / (lost + received)) * 100 : 0;
      renderConnStats(rtt, kbps, loss);
    }
  } catch {}
}

function renderConnStats(rtt, kbps, loss) {
  const cls = loss > 5 || rtt > 150 ? 'bad' : loss > 2 || rtt > 80 ? 'warn' : 'ok';
  connStats.innerHTML = `<span class="st-dot ${cls}"></span> ${Math.round(rtt)}ms • ${(kbps / 1000).toFixed(1)} Mbps` +
    (loss > 1 ? `<span class="loss">${ic('alert', 'xs')} ${loss.toFixed(0)}%</span>` : '');
  connStats.classList.add('on');
}

let qualityTimer;
function showQuality() {
  clearInterval(qualityTimer);
  qualityInfo.classList.add('on');
  showQualityOnce();
  updateConnStats();
  qualityTimer = setInterval(() => {
    showQualityOnce();
    updateConnStats();
  }, 2000);
}

// Lê a resolução REAL do stream via getStats (o que efetivamente sai/entra),
// não as constraints da captura — assim dá pra ver o efeito ao trocar de res
async function showQualityOnce() {
  let w = 0, h = 0, fps = 0;
  try {
    if (sharing && !remoteStream && sendConns.size) {
      // Streamer: resolução que tá saindo pro primeiro viewer
      const stats = await sendConns.values().next().value.getStats();
      stats.forEach((r) => {
        if (r.type === 'outbound-rtp' && r.kind === 'video' && r.frameWidth) {
          w = r.frameWidth; h = r.frameHeight; fps = Math.round(r.framesPerSecond || 0);
        }
      });
    } else if (recvConn) {
      // Viewer: resolução que tá chegando
      const stats = await recvConn.getStats();
      stats.forEach((r) => {
        if (r.type === 'inbound-rtp' && r.kind === 'video' && r.frameWidth) {
          w = r.frameWidth; h = r.frameHeight; fps = Math.round(r.framesPerSecond || 0);
        }
      });
    }
  } catch {}

  // Fallback 1: frame decodificado no elemento de vídeo (resolução real recebida)
  if (!w && video.videoWidth) { w = video.videoWidth; h = video.videoHeight; }

  // Fallback 2: transmitindo sem viewer — mostra a res-alvo calculada
  if (!w && sharing) {
    const s = localStream?.getVideoTracks()[0]?.getSettings();
    if (s?.height) {
      const th = RES[streamCfg.res][1];
      const sc = s.height > th ? s.height / th : 1;
      w = Math.round(s.width / sc); h = Math.round(s.height / sc);
      fps = Math.round(s.frameRate || 0);
    }
  }

  if (!w) { qualityInfo.textContent = ''; return; }
  qualityInfo.textContent = `${w}x${h}${fps ? ` @ ${fps}fps` : ''}`;
}

// ===== Reações nas mensagens =====
function sendReact(msgId, emoji) {
  if (!wsSend({ type: 'react', msgId, emoji })) return;
  applyReact(msgId, emoji, myId);
}

function applyReact(msgId, emoji, from) {
  if (!msgId || !emoji) return;
  if (!msgReacts.has(msgId)) msgReacts.set(msgId, new Map());
  const reacts = msgReacts.get(msgId);
  if (!reacts.has(emoji)) reacts.set(emoji, new Set());
  const set = reacts.get(emoji);
  if (set.has(from)) set.delete(from);
  else set.add(from);
  if (!set.size) reacts.delete(emoji);

  const el = chatMessages.querySelector(`[data-msgid="${CSS.escape(msgId)}"]`);
  if (!el) return;
  const container = el.querySelector('.reactions');
  container.innerHTML = '';
  for (const [e, users] of reacts) {
    const chip = document.createElement('button');
    chip.className = 'react-chip' + (users.has(myId) ? ' me' : '');
    chip.textContent = `${e} ${users.size}`;
    chip.onclick = () => sendReact(msgId, e);
    container.appendChild(chip);
  }
}

// ===== "Digitando..." =====
const typingUsers = new Map(); // from -> {name, timer}
let lastTypingSent = 0;

chatInput.oninput = () => {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (Date.now() - lastTypingSent < 2000) return;
  lastTypingSent = Date.now();
  ws.send(JSON.stringify({ type: 'typing' }));
};

function addTyping(from, name) {
  const cur = typingUsers.get(from);
  if (cur) clearTimeout(cur.timer);
  typingUsers.set(from, {
    name,
    timer: setTimeout(() => {
      typingUsers.delete(from);
      renderTyping();
    }, 3500),
  });
  renderTyping();
}

function clearTyping(from) {
  const cur = typingUsers.get(from);
  if (!cur) return;
  clearTimeout(cur.timer);
  typingUsers.delete(from);
  renderTyping();
}

function renderTyping() {
  const names = [...typingUsers.values()].map((u) => u.name);
  typingEl.textContent =
    names.length === 0 ? '' :
    names.length === 1 ? `${names[0]} está digitando…` :
    names.length === 2 ? `${names[0]} e ${names[1]} estão digitando…` :
    'Várias pessoas estão digitando…';
}

// ===== Notificações do sistema =====
function notify(title, body) {
  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted' || !document.hidden) return;
  try { new Notification(title, { body, silent: true }); } catch {}
}

// ===== Picker: Emoji / GIFs / Figurinhas =====
// Chave grátis em https://developers.giphy.com → Create App → API Key → cola aqui
// A chave GIPHY fica no servidor; o navegador consulta apenas /api/giphy.
const EMOJIS = [
  '😀','😂','🤣','😊','😍','🥰','😘','😎','🤩','😜','🤪','😏','😌','🙃','😴','🤤',
  '🤯','🥳','😱','🤗','🤔','🤨','😐','😬','😢','😭','😤','😡','🥺','😳','😇','😉',
  '👍','👎','👏','🙏','💪','🤝','👊','✊','🤟','👀','👋','✌️','🤞','🤙','🖖','🙌',
  '🔥','💯','⚡','✨','⭐','🌟','💥','💫','🎉','🎊','🚀','🏆','🥇','🎯','🎮','🕹️',
  '💀','☠️','👻','🤖','👽','🎃','😈','👺','💩','🤡','👑','💎','🍀','🌈','☀️','🌙',
  '❤️','🧡','💛','💚','💙','💜','🖤','🤍','💔','❣️','💕','💖','💘','✅','❌','🚫',
];
const emGrid = $('emGrid');
const gifGrid = $('gifGrid'), stGrid = $('stGrid');
const gifSearch = $('gifSearch'), stSearch = $('stSearch');

EMOJIS.forEach((e) => {
  const b = document.createElement('button');
  b.textContent = e;
  b.onclick = () => {
    chatInput.setRangeText(e, chatInput.selectionStart, chatInput.selectionEnd, 'end');
    chatInput.focus();
  };
  emGrid.appendChild(b);
});
window.twemoji?.parse(emGrid);

// Abas do picker
emojiPop.querySelectorAll('.pop-tab').forEach((tab) => {
  tab.onclick = () => {
    emojiPop.querySelectorAll('.pop-tab').forEach((t) => t.classList.toggle('on', t === tab));
    emojiPop.querySelectorAll('.pop-pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === tab.dataset.tab));
    if (tab.dataset.tab === 'gif' && !gifGrid.children.length) searchGiphy(gifGrid, 'gifs', '');
    if (tab.dataset.tab === 'sticker' && !stGrid.children.length) searchGiphy(stGrid, 'stickers', '');
  };
});

// Busca GIPHY com debounce (query vazia = trending)
let giphyTimer;
function debouncedGiphy(grid, kind, q) {
  clearTimeout(giphyTimer);
  giphyTimer = setTimeout(() => searchGiphy(grid, kind, q), 350);
}
gifSearch.oninput = () => debouncedGiphy(gifGrid, 'gifs', gifSearch.value.trim());
stSearch.oninput = () => debouncedGiphy(stGrid, 'stickers', stSearch.value.trim());

// onPick: o que fazer com o GIF escolhido (padrão: mandar no chat)
async function searchGiphy(grid, kind, q, onPick = (g) => sendGif(g.images.original.url)) {
  const turn = grid.turn = (grid.turn || 0) + 1; // resposta atrasada não apaga a busca nova
  grid.innerHTML = '<div class="gif-hint">Buscando…</div>';
  try {
    const params = new URLSearchParams({ kind, q });
    const response = await fetch(`/api/giphy?${params}`);
    if (!response.ok) throw new Error(`GIPHY ${response.status}`);
    const { data } = await response.json();
    if (turn !== grid.turn) return;
    grid.innerHTML = '';
    if (!data.length) { grid.innerHTML = '<div class="gif-empty">Nada encontrado</div>'; return; }
    data.forEach((g) => {
      const img = document.createElement('img');
      img.src = g.images.fixed_height_small.url;
      img.loading = 'lazy';
      img.alt = g.title || 'GIF';
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.onclick = () => onPick(g);
      img.onkeydown = (e) => { if (e.key === 'Enter') onPick(g); };
      grid.appendChild(img);
    });
  } catch {
    if (turn !== grid.turn) return;
    grid.innerHTML = '<div class="gif-empty">Falha ao buscar</div>';
  }
}

// GIF/sticker vai como mensagem especial — o chat renderiza inline
function sendGif(url) {
  const text = `gif:${url}`;
  const msgId = uid();
  if (!wsSend({ type: 'chat', text, msgId })) {
    toast('Sem conexão — mensagem não enviada', 'leave', 'alert');
    return;
  }
  addChatMsg(nick(), text, Date.now(), myId, msgId);
  emojiPop.classList.remove('on');
}
emojiBtn.onclick = (e) => {
  e.stopPropagation();
  emojiPop.classList.toggle('on');
};
document.addEventListener('click', (e) => {
  if (!emojiPop.contains(e.target) && e.target !== emojiBtn) {
    emojiPop.classList.remove('on');
  }
});

// ===== Modo teatro =====
const toggleTheater = () => {
  document.body.classList.toggle('theater');
  theaterBtn.classList.toggle('active', document.body.classList.contains('theater'));
};
theaterBtn.onclick = toggleTheater;
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (joined && !e.ctrlKey && !e.metaKey && !e.altKey && e.key?.toLowerCase() === 't' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
    toggleTheater();
  }
});

// ===== Trocar de canal direto da sidebar =====
const chanList = $('chanList');
const chanReload = $('chanReload');

// Contagem sempre em dia: atualiza quando algo muda na sala e a cada 10s pras outras
let chanTimer;
function refreshChannelsSoon() {
  if (!joined) return;
  clearTimeout(chanTimer);
  chanTimer = setTimeout(() => loadChannels(true), 400);
}
setInterval(() => { if (joined && !document.hidden) loadChannels(true); }, 10000);

async function loadChannels(quiet) {
  if (quiet !== true) chanReload?.classList.add('spin');
  try {
    const chans = await (await fetch('/rooms')).json();
    renderChannels(chans);
  } catch {} finally {
    chanReload?.classList.remove('spin');
  }
}
chanReload && (chanReload.onclick = loadChannels);

function renderChannels(list) {
  chanList.innerHTML = '';
  if (!list.some((r) => r.name === roomName)) { // sala oculta não vem na lista
    list = [{ name: roomName, users: peers.size + 1, sharing: streamers.size > 0 || sharing, private: roomState.private }, ...list];
  }
  // Sala atual em cima marcada, depois as outras (ao vivo primeiro)
  const sorted = [...list].sort((a, b) =>
    (b.name === roomName) - (a.name === roomName) || (b.sharing - a.sharing));
  sorted.forEach((r) => {
    const el = document.createElement('div');
    el.className = 'chan-item' + (r.name === roomName ? ' cur' : '');
    el.innerHTML = `
      <span class="hash">#</span>
      <span class="ci-name">${escapeHtml(r.name)}</span>
      ${r.sharing ? '<span class="ci-live" title="Ao vivo"></span>' : ''}
      ${r.private ? '<svg class="ic xs"><use href="#i-lock"/></svg>' : ''}
      <span class="ci-count">${r.users}</span>`;
    if (r.name !== roomName) el.onclick = () => switchRoom(r);
    chanList.appendChild(el);
  });
  if (!chanList.children.length) {
    chanList.innerHTML = '<div class="chan-empty">Nenhuma sala aberta</div>';
  }
}

// Troca de sala = navega pro link de convite da sala — o reload entra pela sessão
function switchRoom(r) {
  let pwd = '';
  if (r.private) {
    pwd = prompt(`Senha da sala #${r.name}:`);
    if (pwd === null || !pwd) return;
  }
  sessionStorage.setItem('switchPassword', pwd);
  saveSession({ room: r.name, wasSharing: false });
  sessionStorage.setItem('switchJoin', '1'); // clique explícito → reentra direto
  location.href = inviteUrl(r.name); // a senha vai pela sessão, não pela URL
}
// ===== Hotbar mobile — navegação principal =====
const mChan = $('mChan'), mChat = $('mChat'), mShare = $('mShare');
const mInvite = $('mInvite'), mProf = $('mProf'), mDot = $('mDot'), mShareIco = $('mShareIco');

function syncMBar() {
  if (!mChan) return;
  mChan.classList.toggle('on', sidebarEl.classList.contains('open'));
  mChat.classList.toggle('on', !chatPanel.classList.contains('hidden'));
  mProf.classList.toggle('on', profileModal.classList.contains('on'));
  mShare.classList.toggle('live', sharing);
  mDot.classList.toggle('on', chatToggleBtn.classList.contains('unread'));
  mShareIco.setAttribute('href', sharing ? '#i-stop' : '#i-screen');
  mShare.setAttribute('aria-label', sharing ? 'Parar transmissão' : 'Transmitir');
}

if (mChan) {
  mChan.onclick = () => { sidebarEl.classList.toggle('open'); syncMBar(); };
  mChat.onclick = () => chatToggleBtn.click();
  mShare.onclick = () => (sharing ? stopBtn.click() : shareBtn.click());
  // No mobile: abre o share sheet nativo (WhatsApp, Discord…) — desktop: copia link
  mInvite.onclick = async () => {
    const url = inviteUrl(roomName, joinPassword);
    if (navigator.share) {
      try { await navigator.share({ title: 'Discordios Stream', text: `Cola na sala #${roomName}`, url }); }
      catch {} // usuário cancelou — ok
    } else {
      copyLink(url);
    }
  };
  mProf.onclick = () => profileBtn.click();
  // Re-sincroniza a hotbar depois de qualquer clique (drawers/modais)
  document.addEventListener('click', () => setTimeout(syncMBar, 0));
  document.addEventListener('touchend', () => setTimeout(syncMBar, 0), { passive: true });
}

// Chat no mobile é inline (embaixo do player) — começa aberto, fecha pelo botão
const sidebarEl = document.querySelector('.sidebar');
// No computador o mesmo botão recolhe a lateral, e a escolha fica guardada
const wide = matchMedia('(min-width: 1025px)');
const setSide = (off) => {
  document.body.classList.toggle('side-off', off);
  peersToggleBtn.title = off ? 'Mostrar pessoas e salas' : 'Esconder pessoas e salas';
  peersToggleBtn.setAttribute('aria-label', wide.matches ? peersToggleBtn.title : 'Pessoas na sala');
};
setSide(localStorage.getItem('sideOff') === '1');
peersToggleBtn.onclick = () => {
  if (!wide.matches) { sidebarEl.classList.toggle('open'); return; }
  const off = !document.body.classList.contains('side-off');
  localStorage.setItem('sideOff', off ? '1' : '0');
  setSide(off);
};
// Botão sair na topbar (compacto) — mesmo fluxo do leaveBtn da sidebar
$('leaveTop') && ($('leaveTop').onclick = () => $('leaveBtn').click());
document.addEventListener('click', (e) => {
  // Clique fora do drawer fecha — menos os botões que abrem ele
  // (sem o guard, o mesmo clique que abre já fecha na hora)
  if (window.innerWidth <= 1024 && sidebarEl.classList.contains('open') &&
      !sidebarEl.contains(e.target) &&
      !e.target.closest('#peersToggleBtn') &&
      !e.target.closest('#mChan')) {
    sidebarEl.classList.remove('open');
  }
});

// ===== Personalização (perfil + aparência) =====
const profileBtn = $('profileBtn');
const profileModal = $('profileModal');
const profClose = $('profClose');
const profAvatarPreview = $('profAvatarPreview');
const profName = $('profName');
const modelGrid = $('modelGrid');
const profEmojis = $('profEmojis');
const profColors = $('profColors');
const accentSwatches = $('accentSwatches');
const themeGallery = $('themeGallery');

let profile = {
  emoji: '', color: '', accent: '#5865f2', theme: 'dark',
  photoSrc: '', photo: '', // photoSrc: '' | 'upload' (miniatura ou GIF do GIPHY) | 'discord'
  dim: 30, // % de escurecimento do fundo com imagem
  motion: undefined, // fundo animado: true | false | indefinido = segue o sistema
  mine: null, // { hue, sat, accent } tirados da imagem de fundo da pessoa
  model: '', // nome do modelo pronto, só pra marcar na lista
  ...JSON.parse(localStorage.getItem('profile') || '{}'),
};
const saveProfile = () => localStorage.setItem('profile', JSON.stringify(profile));

const ACCENTS = ['#5865f2', '#8b5cf6', '#e74c8b', '#23a55a', '#f0b232', '#1abc9c', '#f23f43'];
const AV_COLORS = ['', ...COLORS, '#e74c8b', '#f23f43', '#313338'];

// Conta do Discord (opcional). ticket prova a conta pro servidor
let discord = { enabled: false, user: null, ticket: null };

// Foto → URL exibível: endereço no próprio site (/foto/…), CDN do Discord, GIPHY ou a
// minha própria miniatura (data:), que
// vira blob: uma vez só, pra não repetir o base64 em cada mensagem do chat
const photoCache = new Map();
function photoUrl(photo) {
  if (!photo) return '';
  if (/^\/foto\/[\w-]{43}$/.test(photo)) return photo;
  if (/^https:\/\/cdn\.discordapp\.com\/[\w/.-]+\.png\?size=128$/.test(photo)) return photo;
  if (/^https:\/\/media\.giphy\.com\/media\/[A-Za-z0-9]{1,40}\/200w\.webp$/.test(photo)) return photo;
  const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
  if (!m) return '';
  if (!photoCache.has(photo)) {
    try {
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      photoCache.set(photo, URL.createObjectURL(new Blob([bytes], { type: m[1] })));
    } catch { return ''; }
  }
  return photoCache.get(photo);
}
const myPhoto = () => (profile.photoSrc === 'discord' ? discord.user?.avatar
  : profile.photoSrc === 'upload' ? profile.photo : '') || '';

// Retorna { bg, html, discord } do avatar de alguém (meu = profile, outros = o que o servidor mandou)
function avatarInfo(id, name) {
  const av = id === myId
    ? { emoji: profile.emoji, color: profile.color, photo: myPhoto(), discord: discord.user?.username }
    : isIgnored(id) ? { color: peers.get(id).avatar?.color } : peers.get(id)?.avatar;
  const url = photoUrl(av?.photo);
  const text = (av?.emoji || [...(name || '?')][0].toUpperCase()).replace(/[<>&"']/g, '?');
  return {
    // vem de outros usuários e entra em innerHTML — só aceita formato conhecido
    bg: /^#[0-9a-f]{6}$/i.test(av?.color || '') ? av.color : colorFor(id || name || '?'),
    html: url ? `<img class="photo" src="${url}" alt="" draggable="false">` : text,
    discord: av?.discord ? escapeHtml(String(av.discord)) : '',
  };
}
const discordMark = (av) => (av.discord
  ? `<span class="d-mark" title="Conta do Discord: ${av.discord}">${ic('discord', 'xs')}</span>` : '');
function paintAvatar(el, av) {
  el.style.background = av.bg;
  el.innerHTML = av.html;
  window.twemoji?.parse(el);
}

// O que vai pro servidor. A foto só viaja quando muda (ou ao entrar na sala)
let sentPhoto = null;
function avatarMsg(force) {
  const photo = profile.photoSrc === 'discord' ? (discord.user ? 'discord' : null)
    : profile.photoSrc === 'upload' ? profile.photo : null;
  const msg = { emoji: profile.emoji, color: profile.color };
  if (force || photo !== sentPhoto) msg.photo = photo;
  sentPhoto = photo;
  return msg;
}

function refreshMyPanel() {
  const av = avatarInfo(myId, myName);
  paintAvatar($('myAvatar'), av);
}

// Manda perfil atualizado pra sala (nome/emoji/cor aparecem pros outros)
function pushProfile() {
  if (roomNick && !roomNick.startsWith(myName)) roomNick = myName; // o servidor confirma em 'your-name'
  refreshMyPanel();
  renderPeers();
  updateChatAuthor(myId, nick());
  if (joined && ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'update-profile',
      name: myName,
      avatar: avatarMsg(),
      ticket: discord.ticket,
    }));
  }
}

function applyAccent(c) {
  const s = document.documentElement.style;
  s.setProperty('--blurple', c);
  // c pode ser hex ou hsl() (temas gerados)
  s.setProperty('--blurple-hover', `color-mix(in srgb, ${c} 82%, black)`);
}

// Galeria de temas — presets fixos + paletas geradas por matriz HSL (~400)
const hslv = (h, s, l, a = 1) =>
  a >= 1 ? `hsl(${h} ${s}% ${l}%)` : `hsl(${h} ${s}% ${l}% / ${a})`;

// Paleta completa derivada de matiz + saturação + profundidade da base
function genVars(hue, sat, base) {
  return {
    '--bg-darker': hslv(hue, sat * .55, base),
    '--bg-dark':   hslv(hue, sat * .50, base + 2),
    '--bg-mid':    hslv(hue, sat * .45, base + 5),
    '--bg-light':  hslv(hue, sat * .40, base + 9),
    '--ink-2':     hslv(hue, sat * .38, base + 14),
    '--line':      `hsl(${hue} ${sat}% 72% / .09)`,
    '--line-2':    `hsl(${hue} ${sat}% 74% / .17)`,
    '--ice':       hslv(hue, Math.min(sat, 60), 94),
    '--text':      hslv(hue, sat * .35, 84),
    '--text-muted':hslv(hue, sat * .30, 72),
    '--text-dim':  hslv(hue, sat * .28, 60),
  };
}

// Mesma ideia, claro
function genLight(hue, sat) {
  return {
    '--bg-darker': hslv(hue, sat, 95), '--bg-dark': hslv(hue, sat, 92),
    '--bg-mid': hslv(hue, sat, 97), '--bg-light': hslv(hue, sat * .8, 89), '--ink-2': hslv(hue, sat * .7, 82),
    '--line': `hsl(${hue} ${sat}% 20% / .1)`, '--line-2': `hsl(${hue} ${sat}% 20% / .2)`,
    '--ice': hslv(hue, sat * .7, 10), '--text': hslv(hue, sat * .5, 18),
    '--text-muted': hslv(hue, sat * .4, 30), '--text-dim': hslv(hue, sat * .35, 37),
  };
}

const THEMES = [
  { id: 'dark',     name: 'Broadcast', accent: '#5865f2', vars: null },
  { id: 'violet',   name: 'Nebulosa',  accent: '#8b5cf6', vars: null },
  { id: 'aurora',   name: 'Aurora',    accent: '#1abc9c', vars: null },
  { id: 'terminal', name: 'Terminal',  accent: '#34c07f', vars: null },
  { id: 'ember',    name: 'Ember',     accent: '#e3a93c', vars: null },
  { id: 'light',    name: 'Estúdio',   accent: '#5865f2', vars: null, light: true },
];
THEMES.forEach((t) => { t.cat = t.light ? 'light' : 'color'; });

// Cenas ilustradas (scenes.js)
SCENES.forEach((s) => THEMES.push({
  id: s.id, name: s.name, accent: s.accent, art: s.art, light: s.light, cat: 'scene', fx: FX.SCENE[s.id.slice(2)],
  vars: s.light ? genLight(s.hue, s.sat) : genVars(s.hue, s.sat, s.base),
}));

// Fotos: a imagem grande só é baixada quando o tema é escolhido; a galeria usa a miniatura
PHOTOS.forEach(([id, name, hue, sat, by, page, fx]) => THEMES.push({
  id: `f-${id}`, name, accent: hslv(hue, Math.max(sat, 55), 62), cat: 'photo', by, page, fx,
  art: () => `url("fotos/${id}.webp")`, thumb: `url("fotos/${id}-mini.webp")`, vars: genVars(hue, sat, 5),
}));

// Gradientes: três manchas de cor sobre uma base escura
[
  ['Uva', 280, '#7b2ff7', '#f107a3', '#2b1055'], ['Oceano', 210, '#0077ff', '#00d4c8', '#0a1a4a'],
  ['Pôr do sol', 345, '#ff512f', '#dd2476', '#4a1259'], ['Menta', 165, '#11998e', '#38ef7d', '#06363a'],
  ['Lava', 10, '#ff2d00', '#ff9a00', '#3b0a0a'], ['Chiclete', 325, '#ff5fa2', '#8e7bff', '#4a1c54'],
  ['Elétrico', 235, '#3a1cff', '#00e1ff', '#120a4a'], ['Tropical', 175, '#ff7a45', '#00c9a7', '#0b3b4f'],
  ['Ametista', 268, '#9d50bb', '#5b4ee6', '#1f1147'], ['Limão', 95, '#a8e063', '#2f9e44', '#12301a'],
  ['Noite', 225, '#243b7a', '#3d2c8d', '#070b1c'], ['Pêssego', 18, '#ffb088', '#e8607a', '#4b1f2e'],
  ['Esmeralda', 150, '#00b16a', '#0b7a75', '#042a22'], ['Rubi', 352, '#e0115f', '#8b0a32', '#2a0412'],
  ['Mel', 38, '#ffb300', '#d1600a', '#3a1c05'], ['Gelo', 200, '#7fd8ff', '#4a7bd8', '#0f2744'],
  ['Neon', 300, '#ff00e5', '#00f0ff', '#1a0533'], ['Café', 28, '#a9714b', '#5c3a21', '#1c100a'],
  ['Lavanda', 255, '#b8a4ff', '#7b8cff', '#262052'], ['Floresta', 140, '#4f8f4b', '#1f5f5b', '#0c1f17'],
  ['Algodão', 310, '#ff9ed2', '#8fc7ff', '#3b2358'], ['Magma', 330, '#ff3c6f', '#ff8a00', '#3a0730'],
  ['Petróleo', 190, '#0f6d7c', '#1c3f6e', '#051820'], ['Aurora', 160, '#00e39f', '#7a4dff', '#07203a'],
  ['Flamingo', 340, '#ff6f91', '#ffc75f', '#45163a'], ['Abismo', 215, '#0b5cff', '#0a1f5c', '#03071a'], ['Kiwi', 85, '#9be15d', '#00a86b', '#13290f'],
  ['Papaia', 15, '#ff7e5f', '#feb47b', '#45182a'], ['Galáctico', 275, '#6a11cb', '#2575fc', '#12062e'], ['Framboesa', 335, '#e30b5c', '#ff7eb3', '#35051d'],
  ['Lagoa', 185, '#00c9ff', '#2bd9a0', '#062a3a'], ['Brasa', 14, '#ff4e00', '#ec9f05', '#2b0a02'], ['Jacarandá', 262, '#7f53ac', '#647dee', '#1b1038'],
  ['Sorvete', 330, '#ff9a9e', '#a0e9ff', '#43254f'], ['Selva', 130, '#1e9600', '#c6d400', '#0b2408'], ['Meia-noite', 240, '#4b4fd6', '#8a2be2', '#06061c'],
  ['Pitaia', 318, '#e100a8', '#7fe05f', '#360a30'], ['Tangerina', 28, '#ff8008', '#ff4b6b', '#3b1405'], ['Ártico', 195, '#a8edff', '#3f7fd0', '#0b2238'],
  ['Vinho', 345, '#8e1f4f', '#c94b6a', '#22060f'], ['Holograma', 200, '#7df9ff', '#ff8af0', '#1c1a4a'], ['Cobre', 22, '#c8744a', '#7d3b24', '#1d0d08'],
  ['Turmalina', 172, '#13c4a3', '#ff6fa8', '#0d2b30'], ['Vulcânico', 5, '#ff3b1f', '#5c1030', '#140306'], ['Glicínia', 285, '#c08bff', '#ff9ed8', '#2f1a4a'],
  ['Musgo', 100, '#6f9c3a', '#2f6b4a', '#10200f'], ['Estelar', 230, '#5f7cff', '#ff7ac6', '#0b0f2e'], ['Champanhe', 42, '#e8c27a', '#b5763f', '#2b1c0e'],
].forEach(([name, hue, a, b, c], i) => THEMES.push({
  id: `d${i}`, name, accent: a, cat: 'grad', vars: genVars(hue, 45, 5),
  fx: [['blobs', { c: [a, b], a: .5, s: 420 }], ...FX.soft(i, '#fff')],
  art: () => `radial-gradient(at 12% 15%, ${a}, transparent 55%), radial-gradient(at 88% 22%, ${b}, transparent 52%), radial-gradient(at 62% 100%, ${a}, transparent 50%), linear-gradient(${c}, ${c})`,
}));

// Claros coloridos
[
  ['Céu', 208, '#1f6fd0'], ['Rosé', 345, '#c72c63'], ['Creme', 40, '#9a5b00'], ['Hortelã', 155, '#0a7a55'],
  ['Lilás', 268, '#7140d0'], ['Coral', 14, '#c2431c'], ['Água', 185, '#077a8a'], ['Grafite', 220, '#3b4458'],
  ['Pistache', 95, '#4a7a12'], ['Damasco', 28, '#b04f0c'], ['Tulipa', 320, '#b8257f'], ['Areia', 45, '#80610a'],
  ['Oceano claro', 198, '#0a6f9c'], ['Uva verde', 125, '#1f7a2f'], ['Lavanda clara', 250, '#5148cf'], ['Cereja clara', 0, '#c02f2f'],
].forEach(([name, hue, accent], i) => THEMES.push({
  id: `l${i}`, name, accent, light: true, cat: 'light', vars: genLight(hue, name === 'Grafite' ? 8 : 55),
}));

const HUE_NAMES = ['Vermelho', 'Tijolo', 'Terracota', 'Laranja', 'Âmbar', 'Ouro', 'Oliva', 'Limão', 'Lima', 'Folha',
  'Grama', 'Verde', 'Trevo', 'Jade', 'Menta', 'Esmeralda', 'Turquesa', 'Água', 'Ciano', 'Lagoa',
  'Celeste', 'Azul', 'Cobalto', 'Safira', 'Anil', 'Índigo', 'Violeta', 'Uva', 'Roxo', 'Púrpura',
  'Orquídea', 'Magenta', 'Fúcsia', 'Pink', 'Cereja', 'Carmim'];
const colorName = (h, s, d) => `${HUE_NAMES[h / 10]} ${{ 14: 'cinza', 30: 'suave', 55: 'médio', 80: 'vivo' }[s]}${{ 1.5: ' 3', 3.5: ' 2', 6: '' }[d]}`;

// ~430 temas gerados: 36 matizes × 4 saturações × 3 profundidades
let themeN = 0;
for (let h = 0; h < 360; h += 10) {
  for (const s of [14, 30, 55, 80]) {
    for (const d of [1.5, 3.5, 6]) {
      THEMES.push({
        id: `g${themeN}`,
        name: colorName(h, s, d),
        cat: 'color',
        order: -s * 100 - d, // mais coloridos primeiro
        accent: hslv(h, Math.max(s, 70), 60),
        vars: genVars(h, s, d),
        title: `Matiz ${h}° · sat ${s} · base ${d}`,
      });
      themeN++;
    }
  }
}
// Quem não tem desenho próprio ganha luzes na cor do tema e um efeito discreto
THEMES.forEach((t, i) => {
  if (!t.art) {
    const mix = (k) => `color-mix(in srgb, ${t.accent} ${k}%, transparent)`, [a, b] = t.light ? [26, 18] : [34, 24];
    t.back = `radial-gradient(at 82% 12%, ${mix(a)}, transparent 55%), radial-gradient(at 10% 92%, ${mix(b)}, transparent 55%)`;
  }
  t.fx ||= FX.soft(i * 5 + Math.floor(i / 12), t.accent); // vizinhos na lista ficam com efeitos diferentes
});

// Guard: se o HTML tá desatualizado em cache, não derruba o script inteiro
const THEME_VARS = [
  '--bg-darker', '--bg-dark', '--bg-mid', '--bg-light', '--ink-2',
  '--line', '--line-2', '--ice', '--text', '--text-muted', '--text-dim',
];

// Galeria por categoria — cada aba só é montada quando aberta
let themeCat = '';
// De quem é a foto do tema em uso
function showCredit() {
  const t = THEMES.find((x) => x.id === profile.theme && x.by);
  $('photoBy').hidden = themeCat !== 'photo';
  if (!t) return void $('photoBy').replaceChildren('Fotos de uso livre: Wikimedia Commons (CC0) e NASA');
  const a = document.createElement('a');
  Object.assign(a, { href: t.page, target: '_blank', rel: 'noopener noreferrer', textContent: t.by });
  $('photoBy').replaceChildren('Foto: ', a, t.page.includes('nasa.gov') ? ' (NASA)' : ' (CC0, Wikimedia Commons)');
}

function showThemes(cat) {
  themeCat = cat;
  $('themeTabs').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.cat === cat);
    b.setAttribute('aria-pressed', b.dataset.cat === cat);
  });
  $('minePane').hidden = cat !== 'mine';
  themeGallery.hidden = cat === 'mine';
  showCredit();
  if (cat === 'mine') {
    if (!$('bgGrid').children.length) searchGiphy($('bgGrid'), 'gifs', 'loop wallpaper', pickGifBg);
    return;
  }
  themeGallery.replaceChildren(...THEMES.filter((t) => t.cat === cat)
    .sort((a, b) => (a.order || -1e6) - (b.order || -1e6)).map(themeCard));
  themeGallery.scrollTop = 0;
}
function themeCard(t) {
  const c = document.createElement('button');
  c.className = `theme-card t-${t.id}`;
  c.dataset.t = t.id;
  c.title = t.name;
  c.classList.toggle('sel', t.id === profile.theme);
  c.innerHTML = '<span class="tp"></span><span class="tn"></span>';
  c.lastChild.textContent = t.name;
  if (t.vars) {
    const tp = c.firstChild;
    tp.classList.add('art');
    tp.style.backgroundImage = t.thumb || (t.art ? t.art()
      : `radial-gradient(circle at 78% 24%, ${t.accent}, transparent 58%), linear-gradient(135deg, ${t.vars['--bg-dark']} 40%, ${t.vars['--ink-2']})`);
  }
  // Prévia animada ao passar o mouse ou focar
  c.onpointerenter = c.onfocus = () => previewFx(c, t);
  c.onclick = () => {
    profile.theme = t.id;
    profile.accent = t.accent;
    saveProfile();
    applyAccent(t.accent);
    applyTheme();
    showCredit();
    refreshProfileUI();
  };
  return c;
}
const openThemes = () => showThemes(themeCat || (profile.theme === 'dark' ? 'photo'
  : profile.theme === 'mine' ? 'mine' : THEMES.find((t) => t.id === profile.theme)?.cat || 'scene'));
$('themeTabs').onclick = (e) => { if (e.target.dataset.cat) showThemes(e.target.dataset.cat); };
$('themeCount').textContent = `${THEMES.length} temas animados`;

// ===== Fundo com imagem da pessoa =====
// Grande demais pro localStorage: fica no IndexedDB deste navegador
const bgStore = (mode, run) => new Promise((ok, fail) => {
  const open = indexedDB.open('discordios', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('bg');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('bg', mode);
    const req = run(tx.objectStore('bg'));
    tx.oncomplete = () => { ok(req.result); open.result.close(); };
    tx.onerror = tx.onabort = () => { fail(tx.error); open.result.close(); };
  };
});
let mineUrl = '';
function showMine(blob) {
  if (mineUrl) URL.revokeObjectURL(mineUrl);
  mineUrl = blob ? URL.createObjectURL(blob) : '';
  $('bgClear').hidden = !blob;
  applyTheme();
}

// Cor dominante: média dos matizes, com mais peso pros pixels coloridos
function dominantHue(bmp) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 40;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, 40, 40);
  const d = g.getImageData(0, 0, 40, 40).data;
  const bins = new Array(36).fill(0);
  let total = 0;
  for (let i = 0; i < d.length; i += 4) {
    const [r, gr, b] = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
    const max = Math.max(r, gr, b), chroma = max - Math.min(r, gr, b);
    total += chroma;
    if (chroma < .06) continue;
    const h = max === r ? ((gr - b) / chroma + 6) % 6 : max === gr ? (b - r) / chroma + 2 : (r - gr) / chroma + 4;
    bins[Math.floor(h * 6) % 36] += chroma;
  }
  const best = bins.indexOf(Math.max(...bins));
  return { hue: best * 10 + 5, sat: Math.round(Math.min(60, 8 + total / 1600 * 160)) };
}

async function setBackground(blob) {
  const bmp = await createImageBitmap(blob);
  const { hue, sat } = dominantHue(bmp);
  let out = blob;
  if (blob.type !== 'image/gif') { // foto: reduz pra caber leve na tela
    const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k);
    cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    out = await new Promise((r) => cv.toBlob(r, 'image/jpeg', .85));
  }
  bmp.close();
  await bgStore('readwrite', (s) => s.put(out, 'mine'));
  const accent = hslv(hue, Math.max(sat, 55), 62);
  Object.assign(profile, { theme: 'mine', accent, mine: { hue, sat, accent } });
  saveProfile();
  applyAccent(accent);
  showMine(out);
  refreshProfileUI();
}
const BG_MAX = 20e6;
$('bgPick').onclick = () => $('bgFile').click();
$('bgFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > BG_MAX) { toast('Arquivo grande demais (máximo 20 MB)', 'leave', 'alert'); return; }
  try { await setBackground(file); }
  catch { toast('Não consegui usar essa imagem. Tente JPG, PNG ou GIF', 'leave', 'alert'); }
};
async function pickGifBg(g) {
  try {
    const res = await fetch((g.images.downsized_medium || g.images.original).url);
    if (!res.ok) throw new Error(res.status);
    await setBackground(await res.blob());
  } catch { toast('Não consegui baixar esse GIF', 'leave', 'alert'); }
}
let bgTimer;
$('bgSearch').oninput = () => {
  clearTimeout(bgTimer);
  bgTimer = setTimeout(() => searchGiphy($('bgGrid'), 'gifs', $('bgSearch').value.trim() || 'loop wallpaper', pickGifBg), 350);
};
$('bgClear').onclick = async () => {
  await bgStore('readwrite', (s) => s.delete('mine')).catch(() => {});
  if (profile.theme === 'mine') Object.assign(profile, { theme: 'dark', accent: THEMES[0].accent });
  profile.mine = null;
  saveProfile();
  applyAccent(profile.accent);
  showMine(null);
  refreshProfileUI();
};
$('bgDim').oninput = () => {
  profile.dim = +$('bgDim').value;
  saveProfile();
  document.body.style.setProperty('--dim', profile.dim / 100);
};
if (profile.mine) bgStore('readonly', (s) => s.get('mine')).then((b) => b && showMine(b)).catch(() => {});

// ===== Animação do fundo =====
const bgFx = new FX.Player($('fx'));
let fxTheme = '';
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Sem escolha feita, segue o sistema (há quem passe mal com movimento)
const motionOn = () => profile.motion ?? !lessMotion.matches;
// Com uma tela aberta o fundo quase não aparece: para tudo e deixa a placa de vídeo pra transmissão
const fxAwake = () => motionOn() && !document.hidden && !stage.classList.contains('streaming');
function syncMotion() {
  document.body.classList.toggle('fx-pause', !fxAwake());
  document.body.classList.toggle('fx-on', motionOn());
  $('bgMotion').checked = motionOn();
  if (!fxAwake()) bgFx.draw(0); // parado, mas com o efeito desenhado
}
lessMotion.onchange = syncMotion;
document.addEventListener('visibilitychange', syncMotion);
new ResizeObserver(() => { if (!fxAwake()) bgFx.draw(0); }).observe($('fx'));
$('bgMotion').onchange = (e) => {
  profile.motion = e.target.checked;
  saveProfile();
  syncMotion();
};

// Um cartão por vez mostra a animação dele
const cardCv = document.createElement('canvas'), cardFx = new FX.Player(cardCv);
function previewFx(card, t) {
  if (cardCv.parentNode === card.firstChild) return;
  card.firstChild.append(cardCv);
  cardFx.set(t.fx);
}

// O fundo balança devagar. Vai no mesmo relógio, e não em CSS, pra não redesenhar a tela toda na taxa do monitor
function driftScene() {
  const k = Math.sin(bgFx.t / 14);
  if (document.body.dataset.cat === 'photo') { // câmera lenta: aproxima e desliza
    $('sceneMove').style.transform = `translate(${k * 1.5}%, ${Math.cos(bgFx.t / 19) * 1.2}%) scale(${1.05 + Math.sin(bgFx.t / 23) * .04})`;
    return;
  }
  const drawn = ['scene', 'mine'].includes(document.body.dataset.cat);
  $('sceneMove').style.transform = drawn ? `translate(${k * 1.4}%, ${k * -.9}%)` : `translate(${k * 5}%, ${k * -3}%) rotate(${k * 1.5}deg)`;
}

// Um relógio só, a no máximo 30 quadros por segundo
let fxLast = 0;
function fxTick(now) {
  const dt = (now - fxLast) / 1000;
  if (dt >= .031) {
    fxLast = now;
    const step = Math.min(dt, .1);
    if (document.body.classList.contains('fx-pause') === fxAwake()) syncMotion(); // abriu ou fechou uma tela
    if (fxAwake()) {
      bgFx.draw(step);
      driftScene();
    }
    if (motionOn() && cardCv.isConnected && profileModal.classList.contains('on')) cardFx.draw(step);
  }
  requestAnimationFrame(fxTick); // com a aba escondida o navegador já não chama
}
requestAnimationFrame(fxTick);

function applyTheme() {
  const mine = profile.theme === 'mine' && profile.mine;
  const t = mine ? { id: 'mine', cat: 'mine', vars: genVars(mine.hue, mine.sat, 5), art: () => mineUrl && `url("${mineUrl}")`, fx: FX.soft(0, mine.accent) }
    : THEMES.find((x) => x.id === profile.theme) || THEMES[0];
  document.body.dataset.theme = t.id;
  document.body.classList.toggle('light', !!t.light);
  document.body.dataset.cat = t.cat;
  const art = t.art ? t.art() : t.back;
  document.body.classList.toggle('has-scene', !!art);
  $('sceneArt').style.backgroundImage = art || 'none';
  if (fxTheme !== t.id) { fxTheme = t.id; bgFx.set(t.fx); }
  syncMotion();
  document.body.style.setProperty('--dim', profile.dim / 100);
  $('dimRow').hidden = !art;
  $('bgDim').value = profile.dim;
  $('dimRow').firstElementChild.textContent = t.light ? 'Clarear fundo' : 'Escurecer fundo';
  // Tema gerado injeta vars inline; preset confia nas regras CSS
  if (t.vars) THEME_VARS.forEach((v) => document.body.style.setProperty(v, t.vars[v]));
  else THEME_VARS.forEach((v) => document.body.style.removeProperty(v));
  themeGallery?.querySelectorAll('.theme-card').forEach((c) =>
    c.classList.toggle('sel', c.dataset.t === t.id));
}

function refreshProfileUI() {
  const av = avatarInfo(myId, myName || nameInput.value.trim());
  if (!profile.color) av.bg = 'var(--blurple)';
  paintAvatar(profAvatarPreview, av);
  paintAvatar($('lobbyAvatar'), av);
  $('photoDiscord').hidden = !discord.user || profile.photoSrc === 'discord';
  $('photoClear').hidden = !profile.photoSrc;
  modelGrid.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('sel', profile.photoSrc === 'upload' && b.title === profile.model));
  profEmojis.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('sel', b.dataset.e === profile.emoji));
  profColors.querySelectorAll('.swatch').forEach((s) =>
    s.classList.toggle('sel', s.dataset.c === profile.color));
  accentSwatches.querySelectorAll('.swatch').forEach((s) =>
    s.classList.toggle('sel', s.dataset.c === profile.accent));
}

// Opção "sem emoji" (volta pra letra do nome)
const noEmoji = document.createElement('button');
noEmoji.innerHTML = ic('x');
noEmoji.dataset.e = '';
noEmoji.title = 'Usar letra do nome';
noEmoji.onclick = () => { profile.emoji = ''; profile.photoSrc = ''; saveProfile(); refreshProfileUI(); pushProfile(); };
profEmojis.appendChild(noEmoji);
EMOJIS.forEach((e) => {
  const b = document.createElement('button');
  b.textContent = e;
  b.dataset.e = e;
  b.onclick = () => { profile.emoji = e; profile.photoSrc = ''; saveProfile(); refreshProfileUI(); pushProfile(); };
  profEmojis.appendChild(b);
});
window.twemoji?.parse(profEmojis);

AV_COLORS.forEach((c) => {
  const s = document.createElement('button');
  s.className = 'swatch' + (c ? '' : ' none');
  s.dataset.c = c;
  if (c) s.style.background = c;
  else s.textContent = '?';
  s.title = c || 'Cor automática';
  s.onclick = () => { profile.color = c; saveProfile(); refreshProfileUI(); pushProfile(); };
  profColors.appendChild(s);
});

ACCENTS.forEach((c) => {
  const s = document.createElement('button');
  s.className = 'swatch';
  s.dataset.c = c;
  s.style.background = c;
  s.title = `Destaque ${c}`;
  s.onclick = () => { profile.accent = c; saveProfile(); applyAccent(c); refreshProfileUI(); };
  accentSwatches.appendChild(s);
});

// Troca de nome ao vivo: atualiza painel, persiste, msgs antigas e avisa a sala
let namePushTimer;
profName.oninput = () => {
  const nm = profName.value.trim();
  if (!nm) return; // não deixa apagar o nome — "Anônimo" não existe mais
  myName = nm;
  nameInput.value = myName;
  $('myName').textContent = myName;
  localStorage.setItem('myName', myName);
  refreshProfileUI();
  updateChatAuthor(myId, myName);
  clearTimeout(namePushTimer);
  namePushTimer = setTimeout(pushProfile, 400);
};

// Atualiza o autor de mensagens já renderizadas (estilo Discord)
function updateChatAuthor(peerId, newName) {
  if (!peerId || !newName) return;
  const av = avatarInfo(peerId, newName);
  chatMessages.querySelectorAll(`.chat-msg[data-from="${peerId}"]`).forEach((m) => {
    const w = m.querySelector('.who');
    if (w) { w.textContent = newName; w.style.color = whoColor(av.bg); }
    const a = m.querySelector(':scope > .avatar');
    if (a) paintAvatar(a, av);
  });
}

profileBtn.onclick = (e) => {
  e.stopPropagation();
  profileModal.classList.add('on');
  openThemes();
  refreshProfileUI();
};
profClose.onclick = () => profileModal.classList.remove('on');
profileModal.addEventListener('click', (e) => {
  if (e.target === profileModal) profileModal.classList.remove('on');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') profileModal.classList.remove('on');
});

// Sair da sala — limpa a sessão e volta pro lobby. notice: por que fui tirado
$('leaveBtn').onclick = () => leaveRoom();
function leaveRoom(notice) {
  if (notice) sessionStorage.setItem('notice', notice);
  clearSession();
  joined = false; // antes do close: impede o onclose de agendar reconnect
  clearTimeout(reconnectTimer);
  leaveVoice(); // solta o mic e avisa a sala
  sendConns.forEach((pc) => pc.close());
  sendConns.clear();
  views.forEach((v) => v.pc?.close());
  try { ws?.close(); } catch {}
  // Restaura o lobby imediatamente — se a navegação falhar/atrasar,
  // o usuário cai no lobby em vez de ficar numa tela preta
  document.body.classList.remove('in-room');
  document.body.classList.remove('theater');
  joinOverlay.classList.remove('hidden');
  loadRooms();
  lobbyTimer = setInterval(loadRooms, 5000);
  location.replace('/');
}

// ===== Foto de perfil =====
// Corta no centro e reduz pra 128px no próprio navegador: a foto original (e os
// metadados dela, como localização) nunca sai do aparelho
async function makeThumb(file) {
  const anim = await makeAnimThumb(file).catch(() => null);
  if (anim) return anim;
  if (file.type === 'image/gif' && !window.ImageDecoder) toast('Este navegador não anima GIF enviado: a foto fica parada', '', 'alert');
  const bmp = await createImageBitmap(file);
  return drawThumb(bmp);
}
function drawThumb(bmp) {
  // Num <img> da página, width é o tamanho exibido: usar o do arquivo, senão corta a imagem
  const w = bmp.naturalWidth || bmp.width, h = bmp.naturalHeight || bmp.height;
  const side = Math.min(w, h);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 128, 128);
  bmp.close?.();
  const webp = cv.toDataURL('image/webp', 0.85);
  if (webp.startsWith('data:image/webp')) return webp;
  // Safari não gera webp: jpeg não tem transparência, então põe um fundo
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = '#1b2028';
  g.fillRect(0, 0, 128, 128);
  return cv.toDataURL('image/jpeg', 0.85);
}

// GIF (ou webp/png) animado → webp animado de 96px, leve o bastante pra ir a todos.
// Devolve null quando não é animado ou o navegador não sabe decodificar
const ANIM_FRAMES = 40, ANIM_BYTES = 94 * 1024;
async function makeAnimThumb(file) {
  if (!window.ImageDecoder || !(await ImageDecoder.isTypeSupported(file.type))) return null;
  const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type });
  try {
    await dec.tracks.ready;
    await dec.completed;
    const total = dec.tracks.selectedTrack.frameCount;
    if (total < 2) return null;
    const step = Math.ceil(total / ANIM_FRAMES);
    const shots = [];
    for (let i = 0; i < total; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const ms = Math.max(20, (image.duration || 100000) / 1000);
      if (i % step) shots.at(-1).ms += ms; // quadro pulado: o anterior dura mais
      else {
        const side = Math.min(image.displayWidth, image.displayHeight);
        const cv = document.createElement('canvas');
        cv.width = cv.height = 96;
        const g = cv.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(image, (image.displayWidth - side) / 2, (image.displayHeight - side) / 2, side, side, 0, 0, 96, 96);
        shots.push({ cv, ms });
      }
      image.close();
    }
    for (const q of [0.75, 0.5, 0.25, 0.08]) {
      const frames = await Promise.all(shots.map(async ({ cv, ms }) => {
        const blob = await new Promise((r) => cv.toBlob(r, 'image/webp', q));
        if (blob?.type !== 'image/webp') throw new Error('sem webp');
        return { ms, data: new Uint8Array(await blob.arrayBuffer()) };
      }));
      const out = muxWebp(frames, 96);
      if (out.length > ANIM_BYTES) continue;
      let bin = '';
      for (let i = 0; i < out.length; i += 8192) bin += String.fromCharCode(...out.subarray(i, i + 8192));
      return `data:image/webp;base64,${btoa(bin)}`;
    }
    return null;
  } finally { dec.close(); }
}
// Junta quadros webp num arquivo animado (contêiner RIFF: VP8X + ANIM + ANMF…)
function muxWebp(frames, size) {
  const le = (n, bytes) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 255);
  const chunk = (id, ...parts) => {
    const len = parts.reduce((n, x) => n + x.length, 0);
    const out = new Uint8Array(8 + len + (len & 1));
    out.set([...id].map((ch) => ch.charCodeAt(0)));
    out.set(le(len, 4), 4);
    let at = 8;
    for (const x of parts) { out.set(x, at); at += x.length; }
    return out;
  };
  const dim = le(size - 1, 3);
  const body = [
    chunk('VP8X', [0x12, 0, 0, 0], dim, dim), // animação + transparência
    chunk('ANIM', [0, 0, 0, 0, 0, 0]),        // repete pra sempre
    ...frames.map(({ ms, data }) => {
      // Do arquivo de cada quadro só interessam os pedaços da imagem
      const parts = [];
      for (let i = 12; i + 8 <= data.length;) {
        const id = String.fromCharCode(...data.subarray(i, i + 4));
        const len = data[i + 4] | data[i + 5] << 8 | data[i + 6] << 16 | data[i + 7] << 24;
        const end = i + 8 + len + (len & 1);
        if (/^(ALPH|VP8 |VP8L)$/.test(id)) parts.push(data.subarray(i, end));
        i = end;
      }
      return chunk('ANMF', le(0, 6), dim, dim, le(Math.round(ms), 3), [2], ...parts); // 2 = não mistura com o anterior
    }),
  ];
  return chunk('RIFF', [87, 69, 66, 80], ...body);
}

function setPhoto(src, photo = '', model = '') {
  profile.model = model;
  profile.modelOk = true;
  profile.photoSrc = src;
  profile.photo = photo;
  saveProfile();
  refreshProfileUI();
  pushProfile();
}
$('photoPick').onclick = () => $('photoFile').click();
$('photoFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // permite escolher o mesmo arquivo de novo
  if (!file) return;
  if (file.size > 20e6) { toast('Arquivo grande demais (máximo 20 MB)', 'leave', 'alert'); return; }
  try { setPhoto('upload', await makeThumb(file)); }
  catch { toast('Não consegui abrir essa imagem. Tente JPG ou PNG', 'leave', 'alert'); }
};

// Modelos prontos: o desenho vira miniatura, igual a uma foto enviada
AVATAR_MODELS.forEach((m) => {
  const b = document.createElement('button');
  b.title = m.name;
  b.innerHTML = `<img src="${m.src}" alt="${m.name}" draggable="false">`;
  b.onclick = async () => {
    const img = b.firstChild;
    await img.decode();
    setPhoto('upload', drawThumb(img), m.name);
  };
  modelGrid.appendChild(b);
  // Fotos salvas quando o modelo saía cortado: refaz uma vez
  if (profile.photoSrc === 'upload' && profile.model === m.name && !profile.modelOk) b.onclick();
});

// Abas Modelos / GIFs / Emoji
const pickGifPhoto = (g) => {
  if (/^[A-Za-z0-9]{1,40}$/.test(g.id)) setPhoto('upload', `https://media.giphy.com/media/${g.id}/200w.webp`);
};
$('avTabs').onclick = (e) => {
  const tab = e.target.dataset.av;
  if (!tab) return;
  $('avTabs').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b === e.target);
    b.setAttribute('aria-pressed', b === e.target);
  });
  profileModal.querySelectorAll('.av-pane').forEach((x) => { x.hidden = x.dataset.av !== tab; });
  if (tab === 'gif' && !$('avGifGrid').children.length) searchGiphy($('avGifGrid'), 'gifs', '', pickGifPhoto);
};
let avGifTimer;
$('avGifSearch').oninput = () => {
  clearTimeout(avGifTimer);
  avGifTimer = setTimeout(() => searchGiphy($('avGifGrid'), 'gifs', $('avGifSearch').value.trim(), pickGifPhoto), 350);
};
$('photoDiscord').onclick = () => setPhoto('discord');
$('photoClear').onclick = () => setPhoto('');
$('lobbyAvatar').onclick = () => {
  myName = nameInput.value.trim() || myName;
  profName.value = myName || '';
  profileModal.classList.add('on');
  openThemes();
  refreshProfileUI();
};
nameInput.oninput = () => { myName = nameInput.value.trim(); refreshProfileUI(); };

// ===== Discord (opcional) =====
function renderDiscord() {
  document.querySelectorAll('.discord-slot').forEach((slot) => {
    slot.replaceChildren();
    if (!discord.enabled) return; // servidor sem credencial: nem mostra
    const b = document.createElement('button');
    if (discord.user) {
      const who = document.createElement('b');
      who.textContent = discord.user.username;
      const txt = document.createElement('span');
      txt.append('Discord: ', who);
      slot.insertAdjacentHTML('beforeend', ic('discord', 'sm'));
      b.className = 'link-btn';
      b.textContent = 'Desconectar';
      b.onclick = disconnectDiscord;
      slot.append(txt, b);
    } else {
      b.className = 'btn-discord';
      b.innerHTML = `${ic('discord', 'sm')}Conectar Discord`;
      b.title = 'Usa seu nome e sua foto. A sala vê seu usuário do Discord';
      b.onclick = connectDiscord;
      slot.append(b, 'Opcional');
    }
  });
}

// A prova da conta (ticket) vence em 24h: numa aba aberta há muito tempo, busca outra
// antes de entrar na sala — senão o selo e a foto do Discord sumiam ao reconectar
let ticketAt = 0;
async function fetchMe() {
  const r = await fetch('/api/me', { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`/api/me ${r.status}`);
  discord = await r.json();
  ticketAt = Date.now();
}
async function freshTicket() {
  if (!discord.user || Date.now() - ticketAt < 60 * 60 * 1000) return;
  try { await fetchMe(); } catch {} // sem resposta: entra com o que tem
}

async function loadMe(justConnected) {
  try { await fetchMe(); } catch { return; }
  if (justConnected && discord.user) {
    if (!nameInput.value.trim() && !joined) {
      nameInput.value = myName = discord.user.name;
      localStorage.setItem('myName', myName);
    }
    if (!profile.photoSrc) { profile.photoSrc = 'discord'; saveProfile(); }
    toast(`Discord conectado: ${discord.user.username}`, 'join', 'discord');
  }
  renderDiscord();
  refreshProfileUI();
  if (joined) pushProfile();
}

// Abre numa janelinha pra não derrubar a sala; se o navegador bloquear, vai na
// mesma aba (só no lobby) e guarda o convite pra restaurar na volta
function connectDiscord() {
  if (window.open('/auth/discord', 'discord-auth', 'width=520,height=760')) return;
  if (joined) { toast('Libere pop-ups deste site pra conectar o Discord', 'leave', 'alert'); return; }
  sessionStorage.setItem('authReturn', JSON.stringify({ room: roomInput.value, pass: roomPass.value }));
  location.href = '/auth/discord';
}
async function disconnectDiscord() {
  try { await fetch('/auth/logout', { method: 'POST' }); } catch { return; }
  if (profile.photoSrc === 'discord') { profile.photoSrc = ''; saveProfile(); }
  await loadMe();
}
new BroadcastChannel('discord-auth').onmessage = (e) => {
  if (e.data === 'ok') loadMe(true);
  else toast('Não foi possível conectar o Discord', 'leave', 'alert');
};
const authReturn = JSON.parse(sessionStorage.getItem('authReturn') || 'null');
sessionStorage.removeItem('authReturn');
if (authReturn) {
  roomInput.value = authReturn.room;
  roomPass.value = authReturn.pass;
  roomPass.oninput();
}
loadMe(!!authReturn);
refreshProfileUI();

// Aplica tema/acento salvos ao carregar
applyAccent(profile.accent);
applyTheme();
