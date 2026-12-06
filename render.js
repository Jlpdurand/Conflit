/* =====================================================================
   CONFLIT — dessin de la carte : côtes vectorielles, terrains,
   lacs, fleuves et zones de contrôle.
   ===================================================================== */
'use strict';

const Render = (() => {
  const { W, H, CELL, WU, HV, grid, CITIES } = Sim;
  const { TCOL, SIDE, SEA, COAST, LAKE, GLYPHS, drawGlyph, makeCanvas } = Sprites;
  /* ---------- géométrie ---------- */
  function decode(s) {
    const a = Sim.b64(s); let i = 0;
    const read = () => { let z = 0, sh = 0, c; do { c = a[i++]; z |= (c & 127) << sh; sh += 7; } while (c & 128); return (z >>> 1) ^ -(z & 1); };
    const n = read(), lines = [];
    for (let k = 0; k < n; k++) {
      const len = read(), pts = new Float32Array(len * 2); let x = 0, y = 0;
      for (let p = 0; p < len; p++) { x += read(); y += read(); pts[2 * p] = x / GEO.Q; pts[2 * p + 1] = y / GEO.Q; }
      lines.push(pts);
    }
    return lines;
  }
  const seam = (x1, y1, x2, y2) => (Math.abs(x1 - x2) < 0.01 && (x1 < 0.01 || x1 > WU - 0.01)) || (y1 > HV + 8 && y2 > HV + 8);
  function shapes(encoded, closed) {
    return decode(encoded).map(p => {
      const path = new Path2D(), edge = new Path2D();
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, pen = false;
      for (let i = 0; i < p.length; i += 2) {
        const x = p[i], y = p[i + 1];
        if (i) path.lineTo(x, y); else path.moveTo(x, y);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        if (i) {
          if (seam(p[i - 2], p[i - 1], x, y)) pen = false;
          else { if (!pen) edge.moveTo(p[i - 2], p[i - 1]); edge.lineTo(x, y); pen = true; }
        }
      }
      if (closed) path.closePath();
      return { path, edge, x0, y0, x1, y1 };
    });
  }
  const landHi = shapes(GEO.landHi, true), landLo = shapes(GEO.landLo, true), lakes = shapes(GEO.lakes, true), rivers = shapes(GEO.rivers, false);

  /* image du terrain : une case = un pixel ; les cases marines prennent la couleur de la terre voisine
     pour que le trait de côte vectoriel reste le seul à définir le rivage */
  const dilated = new Uint8Array(grid);
  (() => {
    const isW = t => t === 0 || t === 8 || t === 9;
    for (let pass = 0; pass < 4; pass++) {
      const src = dilated.slice();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = y * W + x; if (!isW(src[k])) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
          const ny = y + dy; if (ny < 0 || ny >= H) continue;
          const t = src[ny * W + ((x + dx + W) % W)];
          if (!isW(t)) { dilated[k] = t; break; }
        }
      }
    }
  })();
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const terrain = makeCanvas(W, H);
  (() => {
    const ctx = terrain.getContext('2d'), img = ctx.createImageData(W, H), cols = TCOL.map(rgb);
    for (let k = 0; k < W * H; k++) {
      let t = dilated[k]; if (t === 0 || t === 8 || t === 9) t = Math.floor(k / W) > H * 0.85 ? 7 : 1;
      const c = cols[t], n = (((k * 2654435761) >>> 24) % 11) - 5;
      img.data.set([c[0] + n, c[1] + n, c[2] + n, 255], k * 4);
    }
    ctx.putImageData(img, 0, 0);
  })();

  /* ---------- fond de carte (mis en cache) ---------- */
  function renderBase(ctx, cam, w, h) {
    const z = cam.z, left = cam.u - w / 2 / z, top = cam.v - h / 2 / z, right = left + w / z, bottom = top + h / z;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = SEA; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(160,210,255,0.10)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let u = Math.ceil(left / 15) * 15; u < right; u += 15) { const x = Math.round((u - left) * z) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (const lat of [-60, -40, -20, 0, 20, 40, 60, 80]) {
      const v = GEO.YMAX - 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * Math.PI / 180)) * 180 / Math.PI;
      const y = Math.round((v - top) * z) + 0.5; ctx.moveTo(0, y); ctx.lineTo(w, y);
    }
    ctx.stroke();
    const land = z > 9 ? landHi : landLo;
    for (let off = Math.floor(left / WU) * WU; off < right; off += WU) {
      const l = left - off, r = right - off;
      const seen = s => s.x1 >= l && s.x0 <= r && s.y1 >= top && s.y0 <= bottom && (s.x1 - s.x0 + s.y1 - s.y0) * z > 1.2;
      const shown = land.filter(seen), fill = new Path2D(), edge = new Path2D();
      for (const s of shown) { fill.addPath(s.path); edge.addPath(s.edge); }
      ctx.setTransform(z, 0, 0, z, (off - left) * z, -top * z);
      ctx.fillStyle = TCOL[1]; ctx.fill(fill, 'evenodd');
      ctx.save(); ctx.clip(fill, 'evenodd');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(terrain, 0, 0, WU, HV);
      ctx.fillStyle = TCOL[7]; ctx.fillRect(0, HV - 0.3, WU, 40);
      const cellPx = z * CELL;
      if (cellPx >= 6) {
        const s = Math.max(1, Math.floor(cellPx / 7));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const c0 = Math.max(0, Math.floor(l / CELL)), c1 = Math.min(W - 1, Math.ceil(r / CELL));
        const r0 = Math.max(0, Math.floor(top / CELL)), r1 = Math.min(H - 1, Math.ceil(bottom / CELL));
        for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) {
          const t = grid[y * W + x]; if (!GLYPHS[t]) continue;
          const n = ((y * 7919 + x * 104729) >>> 2) % 5;
          if ((t === 1 && n) || ((t === 3 || t === 6 || t === 7) && n > 1) || (t === 4 && (x + 2 * y) % 3) || ((t === 2 || t === 5) && (x + y) % 2)) continue;
          drawGlyph(ctx, t, Math.round((x * CELL + off - left) * z + (n % 3) * s), Math.round((y * CELL - top) * z + (n % 2) * s), s);
        }
      }
      ctx.restore();
      ctx.setTransform(z, 0, 0, z, (off - left) * z, -top * z);
      ctx.fillStyle = LAKE; ctx.strokeStyle = COAST; ctx.lineWidth = 0.8 / z;
      for (const s of lakes) if (seen(s)) { ctx.fill(s.path, 'evenodd'); ctx.stroke(s.path); }
      if (z > 11) { ctx.strokeStyle = LAKE; ctx.lineWidth = 1.2 / z; for (const s of rivers) if (seen(s)) ctx.stroke(s.path); }
      ctx.strokeStyle = COAST; ctx.lineWidth = 1 / z; ctx.stroke(edge);
      /* canaux et détroits franchissables */
      if (z > 9) {
        ctx.fillStyle = '#7fc4ee';
        for (const k of passCells) { const x = (k % W) * CELL, y = Math.floor(k / W) * CELL; ctx.fillRect(x + CELL * 0.3, y + CELL * 0.3, CELL * 0.4, CELL * 0.4); }
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  const passCells = [];
  for (let k = 0; k < W * H; k++) if (grid[k] === 9) passCells.push(k);

  /* ---------- zones de contrôle ---------- */
  const nearCity = new Int16Array(W * H).fill(-1);
  (() => {
    const d = new Float64Array(W * H).fill(1e9), q = [];
    CITIES.forEach((c, i) => { const k = c.y * W + c.x; d[k] = 0; nearCity[k] = i; q.push(k); });
    for (let h = 0; h < q.length; h++) {
      const k = q[h], x = k % W, y = (k - x) / W, c = CITIES[nearCity[k]];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const ny = y + dy; if (ny < 0 || ny >= H) continue;
        const n = ny * W + ((x + dx + W) % W);
        if (!Sim.isLand(dilated[n])) continue;
        const nd = Sim.dist(c.u, c.v, ((x + dx + W) % W) * CELL, ny * CELL);
        if (nd < d[n] && nd < 11) { d[n] = nd; nearCity[n] = nearCity[k]; q.push(n); }
      }
    }
  })();
  const control = makeCanvas(W, H); let controlKey = '';
  function updateControl(state) {
    const key = state.cities.map(c => c.owner).join('');
    if (key === controlKey) return false;
    controlKey = key;
    const ctx = control.getContext('2d'), img = ctx.createImageData(W, H), cols = SIDE.map(rgb);
    for (let k = 0; k < W * H; k++) {
      const i = nearCity[k]; if (i < 0) continue;
      const o = state.cities[i].owner, x = k % W;
      const border = (x + 1 < W && nearCity[k + 1] >= 0 && state.cities[nearCity[k + 1]].owner !== o) ||
        (k + W < W * H && nearCity[k + W] >= 0 && state.cities[nearCity[k + W]].owner !== o);
      const c = border ? [20, 20, 20] : cols[o];
      img.data.set([c[0], c[1], c[2], border ? 190 : o ? 135 : 50], k * 4);
    }
    ctx.putImageData(img, 0, 0);
    return true;
  }
  function drawControl(ctx, cam, w, h) {
    const z = cam.z, left = cam.u - w / 2 / z, top = cam.v - h / 2 / z, right = left + w / z;
    for (let off = Math.floor(left / WU) * WU; off < right; off += WU) {
      ctx.setTransform(z, 0, 0, z, (off - left) * z, -top * z);
      ctx.save();
      const fill = new Path2D();
      for (const s of (z > 9 ? landHi : landLo)) if (s.x1 >= left - off && s.x0 <= right - off && s.y1 >= top && s.y0 <= top + h / z) fill.addPath(s.path);
      ctx.clip(fill, 'evenodd'); ctx.imageSmoothingEnabled = false; ctx.drawImage(control, 0, 0, WU, HV);
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  return { terrain, landLo, renderBase, updateControl, drawControl };
})();
