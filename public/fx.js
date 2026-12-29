// Animação dos temas: um canvas leve por cima da imagem de fundo.
// Usa as mesmas coordenadas das cenas (1600×900, cortando as sobras), então o efeito
// cai no lugar certo do desenho. Cada efeito é [nome, opções].
const FX = (() => {
  const W = 1600, H = 900, TAU = Math.PI * 2;
  const R = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));

  // Bolinha de luz já pronta: bem mais barata que criar um gradiente por quadro
  // (o degradê só dá a transparência; a cor entra depois, senão a borda escurece)
  const tint = (g, gradient, color) => {
    g.fillStyle = gradient;
    g.fillRect(0, 0, 64, 128);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, 64, 128);
  };
  const lights = new Map();
  const light = (color) => {
    if (!lights.has(color)) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, '#000');
      gr.addColorStop(1, 'transparent');
      tint(g, gr, color);
      if (lights.size > 40) lights.clear();
      lights.set(color, cv);
    }
    return lights.get(color);
  };

  // Desenho de cada partícula, já posicionada e girada
  const SHAPES = {
    dot: (g, s) => { g.beginPath(); g.arc(0, 0, s, 0, TAU); g.fill(); },
    ring: (g, s) => { g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, s, 0, TAU); g.stroke(); g.beginPath(); g.arc(-s * .35, -s * .35, s * .2, 0, TAU); g.fill(); },
    glow: (g, s, q) => g.drawImage(light(q.c), -s, -s, s * 2, s * 2),
    petal: (g, s, q, t) => { g.scale(1, .35 + .65 * Math.abs(Math.sin(t * 1.3 + q.k))); g.beginPath(); g.ellipse(0, 0, s, s * .55, 0, 0, TAU); g.fill(); },
    leaf: (g, s, q, t) => { g.scale(1, .3 + .7 * Math.abs(Math.sin(t + q.k))); g.beginPath(); g.moveTo(-s, 0); g.quadraticCurveTo(0, -s, s, 0); g.quadraticCurveTo(0, s, -s, 0); g.fill(); },
    square: (g, s) => g.fillRect(-s, -s, s * 2, s * 2),
    paper: (g, s, q, t) => { g.scale(1, Math.sin(t * 3 + q.k)); g.fillRect(-s, -s * .5, s * 2, s); },
    drop: (g, s, q) => { g.lineWidth = 1.6; g.beginPath(); g.moveTo(0, 0); g.lineTo(-q.vx * .035, -s * 5); g.stroke(); },
    heart: (g, s) => { g.beginPath(); g.moveTo(0, s); g.bezierCurveTo(-s * 1.7, -s * .2, -s * .8, -s * 1.4, 0, -s * .4); g.bezierCurveTo(s * .8, -s * 1.4, s * 1.7, -s * .2, 0, s); g.fill(); },
    bird: (g, s, q, t) => { const w = Math.sin(t * 7 + q.k) * s * .6; g.lineWidth = s * .22; g.beginPath(); g.moveTo(-s, -w); g.quadraticCurveTo(-s * .4, -s * .3, 0, 0); g.quadraticCurveTo(s * .4, -s * .3, s, -w); g.stroke(); },
    bat: (g, s, q, t) => { const w = Math.sin(t * 10 + q.k) * s * .5; g.beginPath(); g.moveTo(0, -s * .3); g.quadraticCurveTo(s * .5, -s * .6 - w, s * 1.4, -w); g.quadraticCurveTo(s * .9, 0, s * .6, s * .3); g.quadraticCurveTo(s * .3, 0, 0, s * .4); g.quadraticCurveTo(-s * .3, 0, -s * .6, s * .3); g.quadraticCurveTo(-s * .9, 0, -s * 1.4, -w); g.quadraticCurveTo(-s * .5, -s * .6 - w, 0, -s * .3); g.fill(); },
    fish: (g, s, q, t) => { g.scale(Math.sign(q.vx) || 1, 1); g.beginPath(); g.ellipse(0, 0, s, s * .5, 0, 0, TAU); g.fill(); const w = Math.sin(t * 8 + q.k) * s * .3; g.beginPath(); g.moveTo(-s * .8, 0); g.lineTo(-s * 1.6, -s * .5 + w); g.lineTo(-s * 1.6, s * .5 + w); g.fill(); },
    cloud: (g, s) => { for (const [x, y, r] of [[-1, .1, .55], [-.3, -.25, .75], [.5, -.05, .65], [1.1, .15, .4]]) { g.beginPath(); g.arc(x * s, y * s, r * s, 0, TAU); g.fill(); } },
    balloon: (g, s) => { g.beginPath(); g.arc(0, 0, s, Math.PI * .85, Math.PI * .15); g.lineTo(s * .25, s * 1.25); g.lineTo(-s * .25, s * 1.25); g.fill(); g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.ellipse(0, 0, s * .35, s, 0, 0, TAU); g.fill(); g.fillStyle = '#6b4632'; g.fillRect(-s * .2, s * 1.45, s * .4, s * .3); },
    jelly: (g, s, q, t) => { const b = 1 + Math.sin(t * 2 + q.k) * .1; g.beginPath(); g.ellipse(0, 0, s * b, s * .8, 0, Math.PI, TAU); g.fill(); g.lineWidth = 2; for (let i = -2; i < 3; i++) { g.beginPath(); g.moveTo(i * s * .35, 0); g.quadraticCurveTo(i * s * .35 + Math.sin(t * 2 + i + q.k) * s * .4, s * .8, i * s * .3, s * 1.7); g.stroke(); } },
  };

  // Partículas: nascem na área, andam, balançam e voltam pelo outro lado
  function flow(o) {
    const [x0, y0, x1, y1] = o.area || [0, 0, W, H];
    const [vx0, vx1] = o.vx || [0, 0], [vy0, vy1] = o.vy || [0, 0], [s0, s1] = o.s || [2, 4], [a0, a1] = o.a || [.3, .9];
    // Onde a área encosta na borda da tela a partícula sai de cena; no meio dela, some aos poucos
    const m = o.clip ? 0 : s1 * 2, fade = Math.min(90, (y1 - y0) / 4);
    const l = x0 > 0 ? x0 : -m, r = x1 < W ? x1 : W + m, u = y0 > 0 ? y0 : -m, d = y1 < H ? y1 : H + m, w = r - l, h = d - u;
    const soft = (v) => Math.max(0, Math.min(1, v / fade));
    const ps = list(o.n, () => ({ x: R(x0, x1), y: R(y0, y1), vx: R(vx0, vx1), vy: R(vy0, vy1), s: R(s0, s1), a: R(a0, a1), c: pick(o.c), k: R(0, TAU), w: R(.5, 1.5) }));
    const shape = SHAPES[o.shape || 'dot'];
    return (g, t, dt) => {
      if (o.clip) { g.save(); g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip(); }
      for (const q of ps) {
        q.x += (q.vx + Math.sin(t * q.w + q.k) * (o.sway || 0)) * dt;
        q.y += (q.vy + Math.cos(t * q.w * .8 + q.k) * (o.bob || 0)) * dt;
        q.x = l + (((q.x - l) % w) + w) % w;
        q.y = u + (((q.y - u) % h) + h) % h;
        const edge = o.clip ? 1 : (x0 > 0 ? soft(q.x - l) : 1) * (x1 < W ? soft(r - q.x) : 1) * (y0 > 0 ? soft(q.y - u) : 1) * (y1 < H ? soft(d - q.y) : 1);
        g.globalAlpha = q.a * edge * (o.blink ? .15 + .85 * (.5 + .5 * Math.sin(t * o.blink * q.w + q.k)) : 1);
        g.fillStyle = g.strokeStyle = q.c;
        g.save();
        g.translate(q.x, q.y);
        if (o.spin) g.rotate(q.k + t * o.spin * (q.w - 1) * 2);
        shape(g, q.s, q, t);
        g.restore();
      }
      if (o.clip) g.restore();
    };
  }

  const MAKE = {
    flow,
    stars: (o) => flow({ n: 90, c: ['#fff'], s: [.8, 2.2], a: [.4, 1], blink: 1.4, area: [0, 0, W, 520], ...o }),
    snow: (o) => flow({ n: 110, c: ['#fff'], s: [1.5, 5], vy: [35, 95], sway: 25, a: [.4, .95], ...o }),
    rain: (o) => flow({ n: 120, c: ['#b9d4ff'], shape: 'drop', s: [4, 8], vx: [-90, -70], vy: [650, 950], a: [.2, .55], ...o }),
    embers: (o) => flow({ n: 60, c: ['#ffb13d', '#ff6a2a'], shape: 'glow', s: [4, 11], vy: [-110, -30], sway: 40, a: [.5, 1], blink: 2.2, ...o }),
    fireflies: (o) => flow({ n: 42, c: ['#e9ff8a'], shape: 'glow', s: [7, 17], sway: 34, bob: 26, a: [.5, 1], blink: 1.3, ...o }),
    dust: (o) => flow({ n: 50, c: ['#fff'], shape: 'glow', s: [3, 9], vx: [4, 16], vy: [-14, -4], sway: 8, a: [.2, .7], blink: .7, ...o }),
    bubbles: (o) => flow({ n: 40, c: ['#d8f8ff'], shape: 'ring', s: [4, 13], vy: [-80, -30], sway: 18, a: [.3, .75], ...o }),
    petals: (o) => flow({ n: 50, c: ['#ffd0de', '#ffb3cc', '#ff9dbd'], shape: 'petal', s: [6, 11], vx: [15, 55], vy: [28, 65], sway: 30, spin: .6, a: [.7, 1], ...o }),
    leaves: (o) => flow({ n: 38, c: ['#ffb347', '#e8743b', '#c4472e', '#f6d365'], shape: 'leaf', s: [9, 17], vx: [10, 60], vy: [35, 80], sway: 45, spin: .9, a: [.8, 1], ...o }),
    confetti: (o) => flow({ n: 70, c: ['#ff5fa2', '#ffd35c', '#5fd6ff', '#7dff9a', '#b58cff'], shape: 'paper', s: [5, 9], vy: [50, 120], sway: 30, spin: 1.2, a: [.8, 1], ...o }),
    hearts: (o) => flow({ n: 34, c: ['#ff8fb8', '#ff5f8f', '#ffc2d6'], shape: 'heart', s: [8, 22], vy: [-65, -22], sway: 24, a: [.35, .85], ...o }),
    birds: (o) => flow({ n: 9, c: ['#2a1530'], shape: 'bird', s: [11, 20], vx: [40, 75], bob: 10, a: [.8, 1], area: [0, 90, W, 380], ...o }),
    clouds: (o) => flow({ n: 7, c: ['#fff'], shape: 'cloud', s: [45, 110], vx: [8, 26], a: [.14, .34], ...o }),
    mist: (o) => flow({ n: 9, c: ['#fff'], shape: 'glow', s: [170, 340], vx: [10, 34], a: [.08, .2], area: [0, 480, W, H], ...o }),
    squares: (o) => flow({ n: 34, c: ['#fff'], shape: 'square', s: [4, 11], vy: [-50, -16], a: [.15, .5], ...o }),
    // Manchas grandes de cor que passeiam (lâmpada de lava, gradientes)
    blobs: ({ c, n = 5, s = 330, a = .5 }) => {
      const ps = list(n, (i) => ({ c: c[i % c.length], k: R(0, TAU), x: R(.07, .15), y: R(.06, .14), s: s * R(.7, 1.3) }));
      return (g, t) => ps.forEach((q) => { g.globalAlpha = a; const x = W / 2 + Math.sin(t * q.x + q.k) * W * .46, y = H / 2 + Math.cos(t * q.y + q.k * 2) * H * .46; g.drawImage(light(q.c), x - q.s, y - q.s, q.s * 2, q.s * 2); });
    },
    // Viagem entre estrelas
    warp: ({ c = ['#fff'], n = 130, speed = .32, x = 800, y = 450 } = {}) => {
      const ps = list(n, () => ({ x: R(-1, 1), y: R(-1, 1), z: R(.05, 1), c: pick(c) }));
      return (g, t, dt) => ps.forEach((q) => {
        const old = q.z; q.z -= speed * dt;
        if (q.z < .05) { Object.assign(q, { x: R(-1, 1), y: R(-1, 1), z: 1 }); return; }
        g.globalAlpha = Math.min(1, (1 - q.z) * 1.4); g.strokeStyle = q.c; g.lineWidth = (1 - q.z) * 3.2 + .4;
        g.beginPath(); g.moveTo(x + q.x * 420 / (old + speed * .05), y + q.y * 260 / (old + speed * .05)); g.lineTo(x + q.x * 420 / q.z, y + q.y * 260 / q.z); g.stroke();
      });
    },
    // Pontos que se ligam quando chegam perto
    net: ({ c = '#fff', n = 44, d = 210, a = .5 }) => {
      const ps = list(n, () => ({ x: R(0, W), y: R(0, H), vx: R(-16, 16), vy: R(-16, 16) }));
      return (g, t, dt) => {
        g.strokeStyle = g.fillStyle = c; g.lineWidth = 1.3;
        ps.forEach((q, i) => {
          q.x = (q.x + q.vx * dt + W) % W; q.y = (q.y + q.vy * dt + H) % H;
          g.globalAlpha = a; g.beginPath(); g.arc(q.x, q.y, 2.6, 0, TAU); g.fill();
          for (let j = i + 1; j < n; j++) { const e = Math.hypot(q.x - ps[j].x, q.y - ps[j].y); if (e < d) { g.globalAlpha = a * (1 - e / d); g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(ps[j].x, ps[j].y); g.stroke(); } }
        });
      };
    },
    waves: ({ c = ['#fff'], y = 620, gap = 44, n = 6, amp = 22, a = .35, fill }) => (g, t) => {
      for (let i = 0; i < n; i++) {
        g.beginPath();
        for (let x = -20; x <= W + 20; x += 40) g.lineTo(x, y + i * gap + Math.sin(x / 190 + t * (.5 + i * .07) + i * 1.3) * amp + Math.sin(x / 83 - t * .4 + i) * amp * .3);
        g.globalAlpha = a; g.strokeStyle = g.fillStyle = c[i % c.length]; g.lineWidth = 2.5;
        if (fill) { g.lineTo(W + 20, H); g.lineTo(-20, H); g.fill(); } else g.stroke();
      }
    },
    ripples: ({ c = '#fff', n = 7, r = 230, a = .5, area = [0, 0, W, H], flat = 1 }) => {
      const put = (q) => Object.assign(q, { x: R(area[0], area[2]), y: R(area[1], area[3]), v: R(.12, .24) });
      const ps = list(n, () => put({ p: Math.random() }));
      return (g, t, dt) => ps.forEach((q) => {
        q.p += q.v * dt; if (q.p > 1) { q.p = 0; put(q); }
        g.strokeStyle = c; g.lineWidth = 2;
        for (const k of [1, .62]) { g.globalAlpha = a * (1 - q.p) * k; g.beginPath(); g.ellipse(q.x, q.y, r * q.p * k, r * q.p * k * flat, 0, 0, TAU); g.stroke(); }
      });
    },
    // Fachos de luz girando devagar a partir de um ponto
    beams: ({ c = ['#fff'], x = 800, y = -40, n = 5, len = 1300, w = .09, from = .25, to = .75, speed = .25, a = .13, turn }) => (g, t) => {
      for (let i = 0; i < n; i++) {
        const k = turn ? t * speed + i * TAU / n : Math.PI * (from + (to - from) * (.5 + .5 * Math.sin(t * speed + i * 1.9)));
        g.globalAlpha = a; g.fillStyle = c[i % c.length];
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(k - w) * len, y + Math.sin(k - w) * len); g.lineTo(x + Math.cos(k + w) * len, y + Math.sin(k + w) * len); g.fill();
      }
    },
    aurora: ({ c = ['#38f0b0', '#7b5cff', '#2fd3ff'], y = 230, a = .38 } = {}) => {
      const strips = c.map((f) => { const cv = document.createElement('canvas'); cv.width = 1; cv.height = 128; const g = cv.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'transparent'); gr.addColorStop(.75, '#000'); gr.addColorStop(1, 'transparent'); tint(g, gr, f); return cv; });
      return (g, t) => strips.forEach((s, k) => { for (let x = 0; x < W; x += 20) { const h = 300 + Math.sin(x / 47 + k + t * .5) * 70; g.globalAlpha = a * (.55 + .45 * Math.sin(x / 130 + t * .6 + k * 2)); g.drawImage(s, x, y + k * 45 + Math.sin(x / 210 + k * 2 + t * .3) * 80 - h / 2, 21, h); } });
    },
    // Chão quadriculado vindo na direção de quem olha
    floor: ({ c = '#ff4fd8', y = 600, speed = .5 } = {}) => (g, t) => { g.strokeStyle = c; g.lineWidth = 2.5; for (let i = 0; i < 10; i++) { const k = (i + (t * speed) % 1) / 10; g.globalAlpha = .25 + k * .65; g.beginPath(); g.moveTo(0, y + (H - y) * k * k); g.lineTo(W, y + (H - y) * k * k); g.stroke(); } },
    code: ({ c = '#3dff8a' } = {}) => {
      const abc = '01アイウエオカキクケコサシスセソ<>/{}=+', cols = list(42, (i) => ({ x: 19 + i * 38, y: R(-H, H), v: R(130, 330), s: list(12, () => pick([...abc])) }));
      return (g, t, dt) => { g.font = '22px monospace'; g.fillStyle = c; cols.forEach((q) => { q.y += q.v * dt; if (q.y > H + 300) q.y = R(-400, 0); if (Math.random() < .12) q.s[Math.floor(R(0, 12))] = pick([...abc]); q.s.forEach((x, i) => { g.globalAlpha = i ? .6 * (1 - i / 12) : 1; g.fillText(x, q.x, q.y - i * 25); }); }); };
    },
    meteors: ({ c = '#fff', n = 5, a = .95, maxY = 380 } = {}) => {
      const put = (q) => Object.assign(q, { x: R(300, W + 400), y: R(-80, maxY), v: R(620, 1000), p: -R(0, 2.6) }), ps = list(n, () => put({}));
      return (g, t, dt) => ps.forEach((q) => {
        q.p += dt * 1.1; if (q.p > 1) put(q); if (q.p < 0) return;
        const x = q.x - q.v * q.p, y = q.y + q.v * .42 * q.p; g.strokeStyle = c;
        for (let i = 0; i < 6; i++) { g.globalAlpha = a * Math.sin(q.p * Math.PI) * (1 - i / 6); g.lineWidth = 3.4 - i * .45; g.beginPath(); g.moveTo(x + i * 26, y - i * 11); g.lineTo(x + (i + 1) * 26, y - (i + 1) * 11); g.stroke(); }
      });
    },
    fireworks: ({ c = ['#ffd35c', '#ff5fa2', '#5fd6ff', '#7dff9a', '#b58cff'], n = 4 } = {}) => {
      const put = (q) => Object.assign(q, { x: R(200, W - 200), y: R(110, 400), c: pick(c), p: -R(0, 1.4), r: R(130, 230), k: R(0, 1) }), ps = list(n, () => put({}));
      return (g, t, dt) => ps.forEach((q) => {
        q.p += dt * .55; if (q.p > 1) put(q); if (q.p < 0) return;
        const e = 1 - (1 - q.p) ** 3; g.fillStyle = q.c;
        for (let i = 0; i < 40; i++) { const k = i / 20 * Math.PI + q.k, r = q.r * e * (i % 2 ? 1 : .62); g.globalAlpha = (1 - q.p) * .95; g.beginPath(); g.arc(q.x + Math.cos(k) * r, q.y + Math.sin(k) * r + q.p * q.p * 70, 3.6 * (1 - q.p * .6), 0, TAU); g.fill(); }
      });
    },
    // Clarão de relâmpago: fraco e espaçado de propósito, sem piscar
    bolt: ({ c = '#cfe0ff' } = {}) => {
      let wait = R(2, 5), p = 1, d = [];
      return (g, t, dt) => {
        if ((wait -= dt) < 0) { wait = R(6, 12); p = 0; let x = R(300, 1300), y = 150; d = [[x, y]]; while (y < 640) d.push([x += R(-55, 55), y += R(35, 75)]); }
        if (p >= 1) return; p += dt * 1.1;
        g.globalAlpha = Math.max(0, .14 * (1 - p)); g.fillStyle = c; g.fillRect(0, 0, W, H);
        g.globalAlpha = Math.max(0, 1 - p); g.strokeStyle = c; g.lineWidth = 4; g.beginPath(); d.forEach((q) => g.lineTo(...q)); g.stroke();
      };
    },
    orbit: ({ c = ['#ffb86b', '#ffe3b0', '#ff7a4d'], x = 800, y = 430, n = 150, min = 190, max = 560, flat = .3, tilt = -.25 } = {}) => {
      const ps = list(n, () => ({ r: R(min, max), k: R(0, TAU), c: pick(c), s: R(1, 3.4) }));
      return (g, t) => { g.save(); g.translate(x, y); g.rotate(tilt); ps.forEach((q) => { const k = q.k + t * 60 / q.r, py = Math.sin(k) * q.r * flat, px = Math.cos(k) * q.r; if (py < 0 && Math.hypot(px, py) < min * .8) return; g.globalAlpha = 1 - (q.r - min) / (max - min) * .75; g.fillStyle = q.c; g.beginPath(); g.arc(px, py, q.s, 0, TAU); g.fill(); }); g.restore(); };
    },
    eq: ({ c = ['#7b5cff', '#ff4fa3', '#ffb347'], n = 40, y = H, h = 330, a = .75 } = {}) => (g, t) => { for (let i = 0; i < n; i++) { const v = (Math.sin(t * 2.1 + i * .55) + Math.sin(t * 3.3 + i * 1.3) * .6 + Math.sin(t * 1.1 - i * .3) * .8 + 2.4) / 4.8, w = W / n; g.globalAlpha = a; g.fillStyle = c[Math.floor(i / n * c.length)]; g.fillRect(i * w + 4, y - h * v - 8, w - 8, h * v + 8); } },
  };

  // Ligado a um canvas: a página usa um, e o cartão sob o mouse usa outro
  class Player {
    constructor(cv) { this.cv = cv; this.g = cv.getContext('2d'); this.t = R(0, 50); this.items = []; }
    set(spec) { this.items = (spec || []).map(([name, o]) => MAKE[name](o || {})); this.t = R(0, 50); }
    draw(dt) {
      const { cv, g } = this, w = Math.min(cv.clientWidth, 1280), h = Math.round(w * cv.clientHeight / (cv.clientWidth || 1));
      if (!w || !h) return;
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const k = Math.max(w / W, h / H);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      g.setTransform(k, 0, 0, k, (w - W * k) / 2, (h - H * k) / 2);
      this.t += dt;
      for (const f of this.items) { g.save(); f(g, this.t, dt); g.restore(); }
    }
  }

  // Efeito de cada cena desenhada (scenes.js)
  const SCENE = {
    synth: [['floor'], ['stars', { area: [0, 0, W, 320] }]], city: [['stars', { area: [0, 0, W, 330] }], ['meteors', { n: 2 }]],
    galaxy: [['stars', { n: 130, area: [0, 0, W, H] }], ['meteors', { n: 2, maxY: 600 }]], aurora: [['aurora'], ['stars', { n: 50, area: [0, 0, W, 300] }]],
    forest: [['mist', { a: [.15, .32] }], ['birds', { n: 6, c: ['#1f5a52'] }]], peaks: [['mist', { c: ['#ffd9c0'] }], ['birds', { c: ['#3a2045'] }]],
    ocean: [['bubbles'], ['flow', { n: 9, c: ['#ffb54d', '#ff7a6b', '#ffe27a'], shape: 'fish', s: [13, 27], vx: [28, 70], bob: 10, a: [.9, 1], area: [0, 160, W, 680] }]],
    sakura: [['petals']], desert: [['flow', { n: 60, c: ['#ffd9a0'], s: [1, 2.6], vx: [130, 280], bob: 14, a: [.2, .6], area: [0, 560, W, H] }], ['birds', { n: 5 }]],
    winter: [['snow']], volcano: [['embers', { n: 80 }], ['mist', { c: ['#ff5a1f'], area: [300, 60, 1300, 500] }]], beach: [['waves', { c: ['#ffd0a0', '#ff9a8c'], y: 560, gap: 40, n: 5, amp: 7, a: .4 }], ['birds', { n: 7 }]],
    rain: [['rain', { n: 160 }]], spooky: [['flow', { n: 11, c: ['#140a1c'], shape: 'bat', s: [13, 26], vx: [60, 130], bob: 38, a: [.95, 1], area: [0, 60, W, 480] }], ['mist', { c: ['#b58cff'] }]],
    xmas: [['snow'], ['fireflies', { n: 20, c: ['#ffd35c', '#ff6b6b', '#7dff9a'], area: [0, 420, W, H] }]], pixel: [['squares', { c: ['#fff', '#ffe27a'], n: 30 }]],
    candy: [['clouds', { a: [.3, .6] }], ['dust', { c: ['#fff'] }]], field: [['clouds', { a: [.4, .7], area: [0, 0, W, 420] }], ['petals', { n: 22, c: ['#fff', '#ffe27a'] }]],
    cyber: [['rain', { n: 70, c: ['#5ff0ff', '#ff5fd0'] }], ['fireflies', { n: 16, c: ['#ff4fd8', '#37e6ff'] }]],
    circuit: [['flow', { n: 26, c: ['#7dffb0', '#5fe0ff'], shape: 'glow', s: [6, 12], vx: [90, 230], a: [.7, 1] }], ['flow', { n: 14, c: ['#7dffb0'], shape: 'glow', s: [6, 12], vy: [90, 200], a: [.7, 1] }]],
    moon: [['stars', { area: [0, 0, W, 560] }], ['meteors', { n: 2 }]], topo: [['ripples', { c: '#f0b04a', r: 420 }], ['dust', { c: ['#f0b04a'] }]],
    poly: [['stars', { n: 60, area: [0, 0, W, H], s: [1.5, 4], blink: 1 }], ['beams', { a: .06, c: ['#c9f8ff'] }]], waves: [['waves', { c: ['#8fb0ff', '#e8c36a'], y: 60, gap: 90, n: 10, amp: 24, a: .45 }]],

    fall: [['leaves']], lavender: [['petals', { c: ['#d8b8ff', '#b58cff', '#f0dcff'], s: [4, 8] }], ['birds', { n: 5 }]],
    fireworks: [['fireworks', { n: 5 }]], meteor: [['meteors', { n: 9 }], ['stars']], hole: [['orbit'], ['stars', { area: [0, 0, W, H], n: 70 }]],
    code: [['code']], swamp: [['fireflies', { n: 60 }], ['mist', { c: ['#8affd0'] }]],
    balloon: [['flow', { n: 5, c: ['#ff6b6b', '#ffb347', '#5fb8ff', '#b58cff'], shape: 'balloon', s: [22, 48], vx: [8, 22], bob: 9, a: [1, 1], area: [0, 60, W, 520] }], ['clouds', { area: [0, 0, W, 460] }]],
    beacon: [['beams', { x: 1204, y: 330, n: 2, turn: true, speed: .45, w: .1, a: .2, c: ['#fff3b8'] }], ['waves', { c: ['#5f8fd0'], y: 700, gap: 36, n: 5, amp: 10 }], ['stars', { area: [0, 0, W, 420], n: 60 }]],
    shrine: [['petals', { c: ['#ffb3b3', '#ff8a8a', '#ffe0d0'] }], ['mist', { c: ['#ffd9c0'] }]],
    castle: [['flow', { n: 9, c: ['#150c2e'], shape: 'bat', s: [11, 21], vx: [50, 110], bob: 34, a: [.95, 1], area: [0, 80, W, 460] }], ['stars', { n: 60 }]],
    pyramid: [['stars'], ['flow', { n: 55, c: ['#f0c98a'], s: [1, 2.4], vx: [90, 220], bob: 12, a: [.2, .6], area: [0, 640, W, H] }]],
    mars: [['flow', { n: 70, c: ['#ffb48a'], s: [1, 2.8], vx: [80, 210], bob: 12, a: [.2, .6], area: [0, 420, W, H] }], ['stars', { n: 40, area: [0, 0, W, 260] }]],
    window: [['rain', { area: [330, 90, 1270, 640], n: 80, clip: true }], ['dust', { c: ['#ffcf8a'], area: [0, 300, W, H] }]],
    arcade: [['squares', { c: ['#ff4fd8', '#37e6ff', '#ffe14a'], n: 44, a: [.3, .8] }], ['floor', { c: '#37e6ff', y: 660 }]],
    jelly: [['flow', { n: 9, c: ['#ff9ad8', '#a08cff', '#7fe0ff'], shape: 'jelly', s: [22, 52], vy: [-26, -9], sway: 12, a: [.45, .8] }], ['bubbles', { n: 24 }]],
    cave: [['stars', { n: 70, area: [0, 0, W, H], c: ['#e8c8ff', '#9fe8ff'], s: [1.2, 3.4] }], ['dust', { c: ['#c79bff'] }]],
    islands: [['clouds', { a: [.3, .6], n: 9 }], ['birds', { c: ['#3b3a6b'] }]], savanna: [['birds', { n: 11 }], ['dust', { c: ['#ffd98a'], area: [0, 500, W, H] }]],
    storm: [['rain', { n: 170 }], ['bolt'], ['waves', { c: ['#6f8fb8'], y: 720, gap: 34, n: 5, amp: 20 }]],
    hearts: [['hearts']], party: [['confetti'], ['beams', { c: ['#ff5fa2', '#5fd6ff', '#ffe14a', '#b58cff'], a: .15 }]],
    music: [['eq']], lamp: [['blobs', { c: ['#ff7a3d', '#ff4f8f', '#ffb347'], n: 8, s: 190, a: .8 }]],
    hyper: [['warp', { c: ['#fff', '#9fc8ff', '#c9b0ff'], n: 170, speed: .45 }]], zen: [['ripples', { c: '#8a7350', n: 5, r: 300, flat: .5 }], ['petals', { n: 14, c: ['#e89aa8'] }]],
    falls: [['flow', { n: 90, c: ['#fff', '#d0f4ff'], shape: 'drop', s: [7, 15], vy: [380, 620], a: [.3, .7], area: [640, 250, 960, 720] }], ['mist', { area: [420, 600, 1180, 850], s: [90, 190], n: 8, a: [.15, .34] }]],
    spring: [['petals', { c: ['#ff9dbd', '#fff', '#ffd35c'] }], ['clouds', { a: [.5, .8], area: [0, 0, W, 380] }]],
  };

  // Efeitos discretos pros temas de cor: cada um pega um, na cor dele
  const SOFT = [
    (c) => [['stars', { c: [c, '#fff'], area: [0, 0, W, H], s: [1, 2.8] }]], (c) => [['blobs', { c: [c], a: .2, n: 4 }]],
    (c) => [['net', { c }]], (c) => [['waves', { c: [c], y: 500 }]], (c) => [['bubbles', { c: [c] }]],
    (c) => [['fireflies', { c: [c], n: 34 }]], (c) => [['ripples', { c }]], (c) => [['warp', { c: [c, '#fff'], n: 80, speed: .12 }]],
    (c) => [['rain', { c: [c], n: 70, vy: [320, 560], vx: [-40, -30] }]], (c) => [['squares', { c: [c] }]],
    (c) => [['beams', { c: [c], a: .1 }], ['dust', { c: [c] }]], (c) => [['snow', { c: [c], n: 70, a: [.25, .7] }]],
    (c) => [['petals', { c: [c], n: 34, a: [.35, .75] }]], (c) => [['meteors', { c, n: 5, maxY: 700, a: .8 }], ['stars', { c: [c], n: 50, area: [0, 0, W, H] }]],
  ];
  const soft = (i, c) => SOFT[i % SOFT.length](c);
  return { Player, SCENE, soft, softCount: SOFT.length };
})();
