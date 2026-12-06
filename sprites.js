/* =====================================================================
   CONFLIT — graphismes originaux : couleurs, unités, villes, motifs de
   terrain, animations de combat et globe de l'écran-titre.
   ===================================================================== */
'use strict';

const Sprites = (() => {
  const TCOL = ['#1c5d99', '#60aa4e', '#2c7e3b', '#e0c268', '#9a8f7e', '#17643a', '#a2b28e', '#e9f1f8', '#3c8cc8', '#60aa4e'];
  const SEA = '#1c5d99', COAST = '#0a1f36', LAKE = '#3c8cc8';
  const SIDE = ['#c9c9c9', '#2f52ff', '#dc2a1e'];
  const SIDE_LIGHT = ['#eeeeee', '#9db0ff', '#ffa196'];
  const FONT = '"ConflitPixel", monospace';

  function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  /* motifs de relief, dessinés quand on zoome */
  const GLYPHS = {
    2: [['#14502a', ['..1..', '.111.', '11111', '..1..']]],
    5: [['#0a4326', ['.111.', '11111', '.111.', '..1..']]],
    4: [['#64584f', ['..1..', '.111.', '11111', '.....']], ['#e8e4dc', ['..1..']]],
    3: [['#c4a04a', ['.....', '.11..', '1..11', '.....']]],
    6: [['#71835f', ['.....', '1...1', '.1.1.', '.....']]],
    7: [['#b9cfe0', ['.....', '..1..', '.....', '1....']]],
    1: [['#4f963f', ['.....', '.....', '..1.1', '...1.']]]
  };
  function drawGlyph(ctx, t, x, y, s) {
    for (const [col, rows] of GLYPHS[t]) {
      ctx.fillStyle = col;
      rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] !== '.') ctx.fillRect(x + i * s, y + j * s, s, s); });
    }
  }

  /* ---------- sprites originaux ---------- */
  const ART = {
    inf: [
      '................', '......kkkk......', '.....kssssk.....', '....kkkkkkkk....', '......wwww......', '......wwww..k...',
      '....kkkkkkkkk...', '...k.kkkkkk.....', '...k.kkkkkk.....', '.....kkkkkk.....', '.....kk..kk.....', '....kkk..kkk....'],
    cav: [
      '.........kk.....', '........kkkk....', '.......kkkkkk...', '......kkkwkkkk..', '.....kkkkkkkkk..', '....kkkkkk..kk..',
      '...kkkkkkk......', '...kkkkkkk......', '..kkkkkkkkk.....', '..kkkkkkkkkk....', '................', '..wwwwwwwwwww...'],
    cru: [
      '................', '.......k........', '.......kk.......', '....k..kk..k....', '....kk.kk.kk....', '....kk.kk.kk....',
      '..kkkkkkkkkkkk..', 'kkkkkkkkkkkkkkkk', '.kkwkkwkkwkkkkk.', '..kkkkkkkkkkkk..', 'w.ww.www.ww.www.', '................'],
    sub: [
      '................', '................', '.......k........', '.......k........', '......kkk.......', '.....kkkkk......',
      '...kkkkkkkkkk...', '.kkkkkkkkkkkkkk.', 'kkkkwkkwkkkkkkkk', '..kkkkkkkkkkkk..', 'w.ww.www.ww.www.', '................'],
    tank: [
      '................', '................', '......kkkk......', '.....kkwkkk.....', '.....kkkkkkkkkkk', '.....kkkkkk.....',
      '..kkkkkkkkkkkk..', '.kkkkkkkkkkkkkk.', 'kkkkkkkkkkkkkkkk', 'kwkkwkkwkkwkkwkk', '.kkkkkkkkkkkkkk.', '................'],
    car: [
      '................', '................', '.........kk.....', '.........kk.....', '........kkkk....', '........kkkk....',
      'kkkkkkkkkkkkkkkk', 'kwwkwwkwwkwwkwwk', '.kkkkkkkkkkkkkk.', '..kkkkkkkkkkkk..', 'w.ww.www.ww.www.', '................'],
    fig: [
      '................', '.....kk.........', '.....kkk........', '.k....kkk.......', '.kk...kkkk......', '.kkkkkkkkkkkww..',
      '.kkkkkkkkkkkkkk.', '.kk...kkkk......', '.k....kkk.......', '.....kkk........', '.....kk.........', '................'],
    bom: [
      '......kk........', '......kkk.......', '.k.....kkk......', '.kk..k..kkk.....', '.kk..kk.kkkkk...', '.kkkkkkkkkkkwwk.',
      '.kkkkkkkkkkkkkkk', '.kk..kk.kkkkk...', '.kk..k..kkk.....', '.k.....kkk......', '......kkk.......', '......kk........'],
    drn: [
      '................', '.kkkkk....kkkkk.', '...k........k...', '...kk......kk...', '....kk.kk.kk....', '.....kkkkkk.....',
      '.....kkwwkk.....', '....kk.kk.kk....', '...kk......kk...', '...k........k...', '.kkkkk....kkkkk.', '................'],
    trans: [
      '................', '................', '....kkk.kkk.....', '....kkk.kkk.....', '....kkk.kkk.....', '..........kkk...',
      '..........kkk...', 'kkkkkkkkkkkkkkk.', '.kkkkkkkkkkkkk..', '..kkkkkkkkkkk...', 'w.ww.www.ww.www.', '................']
  };
  const spriteCache = {};
  function sprite(kind, side) {
    const key = kind + side;
    if (spriteCache[key]) return spriteCache[key];
    const c = makeCanvas(20, 16), x = c.getContext('2d'), naval = kind === 'cru' || kind === 'sub' || kind === 'car' || kind === 'trans';
    const air = !!(TYPES[kind] && TYPES[kind].air);
    x.fillStyle = '#000'; x.fillRect(0, 0, 20, 16);
    x.fillStyle = SIDE[side]; x.fillRect(1, 1, 18, 14);
    x.fillStyle = naval ? '#8ed0f4' : air ? '#dfe9ff' : '#f4f0dc'; x.fillRect(2, 2, 16, 12);
    if (air) { x.fillStyle = '#000'; x.fillRect(0, 0, 3, 3); x.fillRect(17, 0, 3, 3); }     // coins coupés : on reconnaît un avion de loin
    const pal = { k: side === 1 ? '#0d1a6b' : '#6b0d0d', w: naval ? '#ffffff' : air ? '#7d8db8' : '#9b9688', s: SIDE[side] };
    ART[kind].forEach((row, j) => { for (let i = 0; i < row.length; i++) if (pal[row[i]]) { x.fillStyle = pal[row[i]]; x.fillRect(2 + i, 2 + j, 1, 1); } });
    return (spriteCache[key] = c);
  }
  const kindOf = o => (o.atSea && !TYPES[o.type].naval && !TYPES[o.type].air ? 'trans' : o.type);

  function text(ctx, s, x, y, color, size = 15, align = 'center') {
    ctx.font = size + 'px ' + FONT; ctx.textAlign = align; ctx.textBaseline = 'top';
    ctx.fillStyle = '#000';
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1]]) ctx.fillText(s, x + dx, y + dy);
    ctx.fillStyle = color; ctx.fillText(s, x, y);
  }

  /* puits de pétrole : une goutte noire sur une pastille ronde à la couleur de son propriétaire */
  function drawWell(ctx, x, y, s, owner, ruined) {
    const r = Math.max(5, Math.round(s * 0.65));
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
    ctx.fillStyle = ruined ? '#55504a' : SIDE[owner]; ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - r * 0.78);
    ctx.bezierCurveTo(x + r * 0.2, y - r * 0.35, x + r * 0.55, y - r * 0.05, x + r * 0.5, y + r * 0.3);
    ctx.arc(x, y + r * 0.25, r * 0.5, 0, Math.PI);
    ctx.bezierCurveTo(x - r * 0.55, y - r * 0.05, x - r * 0.2, y - r * 0.35, x, y - r * 0.78);
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.fill(); ctx.stroke();
    if (ruined) cross(ctx, x, y, r);
  }
  function cross(ctx, x, y, r) {
    for (const [col, w] of [['#000', 5], ['#ff8a00', 2]]) {
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
      ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke();
    }
  }

  function drawCity(ctx, x, y, s, owner, cap, ruined) {
    ctx.fillStyle = '#000'; ctx.fillRect(x - s / 2 - 1, y - s / 2 - 1, s + 2, s + 2);
    ctx.fillStyle = SIDE[owner]; ctx.fillRect(x - s / 2, y - s / 2, s, s);
    if (s >= 9) {
      ctx.fillStyle = '#000';
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) ctx.fillRect(x - s / 2 + 2 + i * (s / 2 - 1), y - s / 2 + 2 + j * (s / 2 - 1), s / 2 - 3, s / 2 - 3);
      ctx.fillStyle = SIDE_LIGHT[owner]; ctx.fillRect(x - 1, y - s / 2, 2, s); ctx.fillRect(x - s / 2, y - 1, s, 2);
    }
    if (cap) text(ctx, '★', x, y - s / 2 - 13, '#ffe34d', 15);
    if (ruined) { ctx.fillStyle = 'rgba(30,22,16,0.6)'; ctx.fillRect(x - s / 2, y - s / 2, s, s); cross(ctx, x, y, s / 2 + 1); }
  }

  /* ---------- animations : tirs, explosions, ordres ---------- */
  function drawEffect(ctx, e, p, z) {
    const k = e.t / e.d;
      if (e.k === 'ring') {           // une ville vient d'être prise : ondes à la couleur du vainqueur
        for (let i = 0; i < 3; i++) {
          const q = (k * 3 + i / 3) % 1, r = 10 + Math.max(28, z * 1.4) * q;
          ctx.globalAlpha = (1 - q) * Math.min(1, (1 - k) * 3);
          for (const [col, w] of [['#000', 7], [SIDE_LIGHT[e.side], 4]]) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.stroke(); }
        }
        ctx.globalAlpha = 1;
      } else if (e.k === 'nuke') {
        const R = Math.max(26, z * NUKE_RADIUS);
        if (k < 0.12) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, R * (0.4 + k * 6), 0, 7); ctx.fill(); return; }
        const q = (k - 0.12) / 0.88;
        ctx.globalAlpha = Math.min(1, (1 - q) * 1.6);
        for (let i = 0; i < 44; i++) {
          const a = i * 2.4, stem = i < 12;
          const x = stem ? p.x + ((i % 3) - 1) * R * 0.1 : p.x + Math.cos(a) * R * (0.15 + 0.5 * ((i * 7) % 10) / 10) * (0.5 + q);
          const y = stem ? p.y - R * q * i / 12 : p.y - R * (0.35 + q * 0.8) + Math.sin(a) * R * 0.28 * (0.5 + q);
          const d = R * 0.2 * (1 - q * 0.5);
          ctx.fillStyle = q < 0.25 ? (i % 2 ? '#fff6a0' : '#ffb020') : i % 3 === 0 ? '#ff7b00' : i % 3 === 1 ? '#8a5a40' : '#4a4642';
          ctx.fillRect(x - d / 2, y - d / 2, d, d);
        }
        ctx.strokeStyle = '#ffe9b0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, R * (0.5 + q), 0, 7); ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (e.k === 'flak') {    // obus antiaériens
        const dx = Sim.wrapDx(e.tu - e.u) * z, dy = (e.tv - e.v) * z, r = 2 + 6 * k;
        ctx.fillStyle = k < 0.5 ? '#fff' : '#555';
        for (let i = 0; i < 4; i++) ctx.fillRect(p.x + dx + Math.cos(i * 1.9) * r - 2, p.y + dy + Math.sin(i * 1.9) * r - 2, 3, 3);
      } else if (e.k === 'shot') {
        const q = { x: p.x + Sim.wrapDx(e.tu - e.u) * z, y: p.y + (e.tv - e.v) * z };
        const x = p.x + (q.x - p.x) * k, y = p.y + (q.y - p.y) * k, s2 = z > 30 ? 4 : 3;
        ctx.fillStyle = '#fff6a0'; ctx.fillRect(x - s2 / 2, y - s2 / 2, s2, s2);
        ctx.fillStyle = '#ff7b00'; ctx.fillRect(x - (q.x - p.x) * 0.08 - 1, y - (q.y - p.y) * 0.08 - 1, 2, 2);
      } else if (e.k === 'boom') {
        const R = Math.max(10, z * 0.7);
        for (let i = 0; i < 16; i++) {
          const a = i * 2.4, r = R * k * (0.4 + (i % 5) / 5);
          ctx.fillStyle = k < 0.35 ? '#fff6a0' : i % 3 ? '#ff7b00' : '#444';
          const d = Math.max(2, 6 * (1 - k)); ctx.fillRect(p.x + Math.cos(a) * r - d / 2, p.y + Math.sin(a) * r - d / 2, d, d);
        }
      } else {
        const r = 4 + 18 * (1 - k);
        ctx.strokeStyle = e.attack ? '#ff4a3d' : '#fff'; ctx.lineWidth = 2; ctx.strokeRect(p.x - r, p.y - r, 2 * r, 2 * r);
      }
  }

  /* ---------- écran-titre : balayage radar sur le globe ---------- */
  let gx = null, N = 0, titleStart = null, gimg = null, gpix = [];
  function prepareTitle(terrain, coasts) {
    const globe = document.getElementById('globe'); gx = globe.getContext('2d'); N = globe.width;
    const { CELL } = Sim;
    const tc = terrain.getContext('2d').getImageData(0, 0, Sim.W, Sim.H).data;
    const lat0 = 28 * Math.PI / 180, lon0 = 12 * Math.PI / 180, R = N / 2 - 3;
    const mask = Sprites.makeCanvas(Sim.W, Sim.H), m = mask.getContext('2d');
    m.setTransform(1 / CELL, 0, 0, 1 / CELL, 0, 0);
    const p = new Path2D(); for (const s of coasts) p.addPath(s.path);
    m.fillStyle = '#fff'; m.fill(p, 'evenodd');
    const md = m.getImageData(0, 0, Sim.W, Sim.H).data;
    gimg = gx.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const X = (x - N / 2 + 0.5) / R, Y = -(y - N / 2 + 0.5) / R, r = Math.hypot(X, Y);
      if (r > 1) continue;
      const c = Math.asin(r), lat = Math.asin(Math.cos(c) * Math.sin(lat0) + (r ? Y * Math.sin(c) * Math.cos(lat0) / r : 0));
      const lon = lon0 + Math.atan2(X * Math.sin(c), r * Math.cos(c) * Math.cos(lat0) - Y * Math.sin(c) * Math.sin(lat0));
      const lonD = lon * 180 / Math.PI, latD = lat * 180 / Math.PI;
      const u = Sim.wrapU(lonD + 180), v = GEO.YMAX - 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * Math.max(-84, Math.min(86, latD)) * Math.PI / 180)) * 180 / Math.PI;
      const col = Math.floor(u / CELL) % Sim.W, row = Math.floor(v / CELL);
      let rgb = [18, 52, 96];
      if (row >= Sim.H || latD > 85) rgb = [225, 235, 245];
      else if (row >= 0 && md[(row * Sim.W + col) * 4 + 3] > 127) { const k = (row * Sim.W + col) * 4; rgb = [tc[k], tc[k + 1], tc[k + 2]]; }
      const shade = 0.55 + 0.45 * Math.cos(c);
      gpix.push({ i: (y * N + x) * 4, a: (Math.atan2(X, Y) + 2 * Math.PI) % (2 * Math.PI), rgb: rgb.map(q => q * shade) });
    }
  }
  function drawTitle(now) {
    if (titleStart === null) titleStart = now;
    const t = (now - titleStart) / 1000, sweep = t / 2.4 * 2 * Math.PI;
    if (t < 8 || Math.floor(now / 50) % 2 === 0) {
      for (const p of gpix) {
        const age = sweep - p.a;
        let r = 0, g = 0, b = 0;
        if (age >= 0) {
          const beam = Math.max(0, 1 - ((age % (2 * Math.PI)) / 0.7));
          [r, g, b] = p.rgb; r += beam * 20; g += beam * 150; b += beam * 40;
        } else { g = 22; r = 4; b = 10; }
        gimg.data[p.i] = r; gimg.data[p.i + 1] = g; gimg.data[p.i + 2] = b; gimg.data[p.i + 3] = 255;
      }
      gx.putImageData(gimg, 0, 0);
    }
    const word = 'CONFLIT', n = Math.max(0, Math.min(word.length, Math.floor((t - 2.2) / 0.22)));
    const el = document.getElementById('word');
    const shown = word.slice(0, n);
    if (el.dataset.v !== shown) { el.dataset.v = shown; el.innerHTML = shown + '<span class="rest">' + word.slice(n) + '</span>'; if (n) Sound.play('key'); }
    document.getElementById('tagline').style.opacity = t > 4.1 ? 1 : 0;
    document.getElementById('skip').style.opacity = t > 4.6 ? 1 : 0;
  }
  return { drawWell, drawEffect, prepareTitle, drawTitle, TCOL, SIDE, SIDE_LIGHT, FONT, SEA, COAST, LAKE, GLYPHS, drawGlyph, makeCanvas, sprite, kindOf, text, drawCity };
})();
