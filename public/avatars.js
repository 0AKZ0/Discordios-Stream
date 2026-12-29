// Modelos prontos de avatar — desenhos próprios em SVG (128×128), sem dependência externa.
// Cada modelo: [nome, fundo claro, fundo escuro, desenho]
const AVATAR_MODELS = (() => {
  // Espelha o lado esquerdo pro direito
  const both = (s) => `${s}<g transform="matrix(-1 0 0 1 128 0)">${s}</g>`;
  const c = (x, y, r, f) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}"/>`;
  const e = (x, y, rx, ry, f) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${f}"/>`;
  const p = (d, f) => `<path d="${d}" fill="${f}"/>`;
  const l = (d, s, w = 3) => `<path d="${d}" fill="none" stroke="${s}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const K = '#1d1b26';
  const eyes = (x = 48, y = 66, r = 6) => both(c(x, y, r, K) + c(x + 2, y - 2, r / 3, '#fff'));
  const smile = (y = 84, s = K) => l(`M54 ${y}q5 6 10 0q5 6 10 0`, s);
  const blush = (y = 80) => both(e(36, y, 6, 4, '#ff7d8f66'));
  const body = (f) => e(64, 132, 44, 30, f);

  return [
    ['Gato', '#ffd27a', '#f08a4b', body('#4a4458') + both(p('M28 60L30 20L58 38Z', '#4a4458') + p('M34 46L35 30L48 38Z', '#f7a8b8')) + e(64, 68, 38, 34, '#4a4458') + both(e(48, 66, 9, 10, '#ffe27a') + e(48, 66, 3, 8, K)) + p('M59 78h10l-5 6z', '#f7a8b8') + smile(85, '#fff') + both(l('M30 78L14 74M30 84L15 87', '#ffffff99', 2))],
    ['Raposa', '#8fd3ff', '#3f7fd6', body('#f0803c') + both(p('M24 62L24 16L58 40Z', '#f0803c') + p('M31 46L31 30L46 40Z', '#5a2d20')) + p('M22 58Q64 24 106 58Q100 96 64 106Q28 96 22 58Z', '#f0803c') + both(p('M23 64Q48 66 64 104Q30 96 23 64Z', '#fff4e6')) + eyes(46, 66) + e(64, 98, 7, 5, K)],
    ['Panda', '#b7f0c4', '#3fae7a', body('#2b2a35') + both(c(32, 34, 15, '#2b2a35')) + e(64, 68, 42, 37, '#fff') + both(`<ellipse cx="46" cy="66" rx="12" ry="14" fill="#2b2a35" transform="rotate(25 46 66)"/>` + c(48, 66, 5, '#fff') + c(49, 66, 3, K)) + e(64, 80, 6, 4, K) + smile(88)],
    ['Urso', '#ffe0b0', '#d98b4a', body('#8a5a3b') + both(c(32, 36, 15, '#8a5a3b') + c(32, 36, 8, '#d9a77c')) + e(64, 68, 41, 37, '#8a5a3b') + e(64, 84, 19, 14, '#e8c39c') + eyes(47, 64) + e(64, 78, 7, 5, K) + smile(87)],
    ['Coelho', '#ffc4dd', '#d66aa0', body('#fff') + both(e(48, 28, 11, 28, '#fff') + e(48, 30, 5, 20, '#ffb3c8')) + e(64, 74, 36, 32, '#fff') + eyes(48, 70) + blush(82) + p('M59 79h10l-5 6z', '#ff8fab') + smile(86)],
    ['Sapo', '#fff0a0', '#e8b93c', body('#4fb35a') + both(c(38, 40, 17, '#4fb35a') + c(38, 40, 11, '#fff') + c(40, 41, 6, K)) + e(64, 74, 44, 32, '#4fb35a') + l('M36 78Q64 100 92 78', '#1f5a2a', 4) + blush(74) + both(c(60, 66, 1.8, '#1f5a2a'))],
    ['Coala', '#c9d8ff', '#6f83d8', body('#8f98a8') + both(c(24, 52, 20, '#8f98a8') + c(24, 53, 12, '#f3c6d0')) + e(64, 68, 38, 36, '#8f98a8') + eyes(46, 62) + e(64, 74, 9, 13, '#33313f') + l('M56 93q8 5 16 0', K)],
    ['Porquinho', '#c4f1f0', '#45aeb4', body('#f59fb4') + both(p('M28 56L26 26L54 38Z', '#e57f98')) + e(64, 70, 41, 37, '#f59fb4') + eyes(44, 62) + e(64, 78, 16, 11, '#e57f98') + both(e(58, 78, 3, 5, '#9c3f58')) + l('M54 95q10 6 20 0', '#9c3f58')],
    ['Pinguim', '#d6f3ff', '#5fb4e6', body('#27304a') + e(64, 66, 42, 42, '#27304a') + both(e(49, 72, 19, 25, '#fff')) + e(64, 88, 28, 16, '#fff') + eyes(49, 64) + p('M52 76Q64 70 76 76Q64 92 52 76Z', '#ffab3d') + blush(82)],
    ['Coruja', '#cbb6ff', '#6a4bc4', body('#7a5236') + both(p('M26 52L24 20L56 36Z', '#7a5236')) + e(64, 70, 42, 40, '#7a5236') + both(c(47, 62, 19, '#f6e3c4') + c(47, 62, 12, '#ffb52e') + c(47, 62, 7, K) + c(50, 59, 2.4, '#fff')) + p('M57 74h14l-7 13z', '#ff8c2e') + l('M50 98q4 4 8 0q4 4 8 0q4 4 8 0', '#f6e3c4', 2.5)],
    ['Tigre', '#a8f0d0', '#2f9c86', body('#f7a13a') + both(c(30, 38, 14, '#f7a13a') + c(30, 38, 7, '#fff1dc')) + e(64, 68, 42, 38, '#f7a13a') + both(e(54, 84, 14, 12, '#fff1dc') + l('M24 66h12M25 78h10M50 34v10', K, 4)) + l('M64 32v14', K, 4) + eyes(46, 64) + p('M58 76h12l-6 7z', '#e0607a') + smile(86)],
    ['Polvo', '#ffb8a0', '#e0605a', both(l('M34 92Q22 112 10 104M46 98Q38 122 26 124M58 100Q56 120 50 128', '#8a4fc7', 13)) + e(64, 62, 42, 44, '#8a4fc7') + both(e(38, 38, 5, 8, '#a873e0')) + eyes(47, 66, 8) + blush(82) + l('M56 84q8 7 16 0', K)],
    ['Robô', '#a6e3ff', '#3a6ea8', body('#b9c4d3') + l('M64 32V16', '#8a96a8', 5) + c(64, 14, 6, '#ff5a6a') + both('<rect x="14" y="56" width="12" height="24" rx="5" fill="#8a96a8"/>') + '<rect x="24" y="32" width="80" height="68" rx="18" fill="#dfe6ef"/><rect x="33" y="46" width="62" height="34" rx="14" fill="#1d2536"/>' + both(c(50, 63, 7, '#4be3ff')) + l('M52 90h24', '#8a96a8', 4)],
    ['Alien', '#4b3a8f', '#1a1440', c(22, 24, 2, '#fff') + c(104, 36, 2.5, '#fff') + c(96, 14, 1.5, '#fff') + c(14, 70, 1.5, '#fff') + body('#7ddc6a') + p('M64 20C100 20 110 52 98 76C90 94 76 106 64 106C52 106 38 94 30 76C18 52 28 20 64 20Z', '#7ddc6a') + both(`<ellipse cx="46" cy="66" rx="11" ry="17" fill="${K}" transform="rotate(-28 46 66)"/>` + c(44, 59, 3.5, '#fff')) + l('M57 92q7 4 14 0', '#2f7a2a')],
    ['Fantasma', '#6b5bd6', '#2a2160', p('M24 118V64a40 40 0 0 1 80 0v54l-13-10-13 10-14-10-14 10-13-10z', '#f4f2ff') + both(e(50, 62, 7, 10, K) + c(52, 58, 2.5, '#fff')) + blush(78) + e(64, 82, 6, 8, K)],
    ['Astronauta', '#33407f', '#0e1230', c(18, 20, 2, '#fff') + c(110, 28, 2, '#ffe27a') + c(12, 84, 1.6, '#fff') + body('#e9eef5') + c(64, 62, 46, '#e9eef5') + '<rect x="28" y="36" width="72" height="54" rx="26" fill="#1b2450"/>' + e(64, 66, 24, 21, '#f2c39b') + both(c(55, 65, 3.4, K)) + l('M57 75q7 6 14 0', K) + l('M38 58Q40 44 54 42', '#ffffffaa', 4) + both(c(17, 64, 7, '#ff8a4b'))],
    ['Ninja', '#ff8f8f', '#a32d3f', body('#22232e') + p('M100 50l22-12-4 18 8 10-26-4z', '#e23c4e') + c(64, 64, 42, '#22232e') + '<rect x="26" y="52" width="76" height="26" rx="13" fill="#f2c39b"/><rect x="23" y="38" width="82" height="11" rx="4" fill="#e23c4e"/>' + eyes(48, 66, 5) + both(l('M40 57l13 4', K))],
    ['Mago', '#7e6bf0', '#33236f', body('#4b3aa8') + e(64, 76, 31, 28, '#f2c39b') + p('M34 80Q64 92 94 80Q92 124 64 126Q36 124 34 80Z', '#f1f1f6') + p('M64 4L100 56H28Z', '#4b3aa8') + '<rect x="18" y="52" width="92" height="11" rx="5.5" fill="#3a2b88"/>' + p('M64 24l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z', '#ffd84d') + eyes(51, 74, 4.5) + e(64, 83, 5, 4, '#e0a57c')],
    ['Gamer', '#5ff0c8', '#1f7a8c', body('#ff5d73') + e(64, 70, 34, 34, '#d99a6c') + p('M28 66Q26 26 64 26Q102 26 100 66Q88 50 76 50Q50 54 28 66Z', '#3a2418') + l('M26 66Q24 20 64 20Q104 20 102 66', '#23242f', 7) + both('<rect x="16" y="58" width="16" height="28" rx="8" fill="#ff5d73"/>') + eyes(51, 72, 5) + l('M55 88q9 8 18 0', K) + l('M27 86Q32 102 50 100', '#23242f', 4) + c(52, 100, 4, '#23242f')],
    ['Estilosa', '#ffd9a0', '#ef7f6a', p('M24 122V62a40 40 0 0 1 80 0v60z', '#7a3fb8') + body('#2ec4b6') + e(64, 70, 30, 33, '#8d5a3b') + p('M32 64Q36 32 66 32Q96 34 96 64Q80 60 68 44Q54 62 32 64Z', '#7a3fb8') + both('<rect x="38" y="62" width="22" height="16" rx="7" fill="#1d1b26"/>' + l('M43 67l5-1', '#ffffff99')) + l('M58 67h12', K, 4) + l('M55 88q9 8 18 0', '#fff', 4)],
  ].map(([name, a, b, art]) => ({
    name,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="128" height="128" fill="url(#g)"/>${art}</svg>`,
  })).map((m) => ({ name: m.name, src: `data:image/svg+xml,${encodeURIComponent(m.svg)}` }));
})();
