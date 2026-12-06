/* =====================================================================
   CONFLIT — moteur : temps, trajets, combats, aviation, prises de villes
   Aucune dépendance à l'affichage. L'état est un objet simple, le hasard
   est tiré d'une graine, et les joueurs n'agissent que par des « ordres »
   (Sim.exec). C'est ce qui permettra d'ajouter plus tard le jeu en réseau
   local : un poste hôte fait tourner ce moteur et reçoit les ordres.
   ===================================================================== */
'use strict';

const DT = 0.1;                // pas fixe de la simulation

const Sim = (() => {
  /* ---------- données géographiques ---------- */
  function b64(s) {
    const bin = atob(s), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  function unrle(s, n) {
    const a = b64(s), out = new Uint8Array(n);
    let i = 0, o = 0;
    while (i < a.length) {
      const v = a[i++]; let len = 0, sh = 0, c;
      do { c = a[i++]; len |= (c & 127) << sh; sh += 7; } while (c & 128);
      out.fill(v, o, o + len); o += len;
    }
    return out;
  }
  const W = GEO.W, H = GEO.H, CELL = GEO.CELL, WU = W * CELL, HV = H * CELL;
  const grid = unrle(GEO.grid, W * H);
  const seaId = unrle(GEO.seas, (W / 2) * (H / 2));
  /* les villes : une copie que chaque scénario renomme et redistribue sur place */
  const CITIES = CITY_LIST.map(c => ({ ...c }));
  function applyScenario(key) {
    const sc = SCENARIOS[key];
    CITIES.forEach((c, i) => {
      const base = CITY_LIST[i];
      c.n = base.n; c.k = base.k; c.s = base.s; c.c = base.c;
      if (sc.rename && sc.rename[base.n]) [c.n, c.k] = sc.rename[base.n];
      if (sc.own) {
        c.s = sc.own[1].includes(base.n) ? 1 : sc.own[2].includes(base.n) ? 2 : 0;
        c.c = c.s && sc.capitals[c.s].includes(base.n) ? 1 : 0;
      } else if (!sc.deploy) { c.s = 0; c.c = 0; }
    });
  }

  const latOfV = v => (Math.atan(Math.exp((GEO.YMAX - v) * Math.PI / 180 / 1.25)) * 180 / Math.PI - 45) / 0.4;
  const KX = new Float32Array(H), KY = new Float32Array(H);
  for (let r = 0; r < H; r++) {
    const lat = latOfV((r + 0.5) * CELL) * Math.PI / 180;
    KX[r] = Math.max(0.25, Math.cos(lat));
    KY[r] = Math.max(0.3, Math.cos(0.8 * lat));
  }
  const wrapU = u => ((u % WU) + WU) % WU;
  const wrapDx = d => d - WU * Math.round(d / WU);
  const rowOf = v => Math.min(H - 1, Math.max(0, Math.floor(v / CELL)));
  const colOf = u => Math.floor(wrapU(u) / CELL) % W;
  const cellOf = (u, v) => rowOf(v) * W + colOf(u);
  const center = c => ({ u: (c % W + 0.5) * CELL, v: (Math.floor(c / W) + 0.5) * CELL });
  const terrainAt = (u, v) => grid[cellOf(u, v)];
  function dist(au, av, bu, bv) {
    const r = rowOf((av + bv) / 2);
    const x = wrapDx(bu - au) * KX[r], y = (bv - av) * KY[r];
    return Math.sqrt(x * x + y * y);
  }
  const isSea = t => t === T.SEA || t === T.PASS;
  const isLand = t => (t >= 1 && t <= 7) || t === T.PASS;

  /* zones portuaires : cases d'où une troupe peut embarquer */
  const portZone = new Map();
  CITIES.forEach((c, i) => {
    if (!c.p) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const k = (c.y + dy) * W + ((c.x + dx + W) % W);
      if (!portZone.has(k)) portZone.set(k, []);
      portZone.get(k).push(i);
    }
  });

  /* masses terrestres (pour que l'IA sache ce qui est outre-mer) */
  const comp = new Int32Array(W * H);
  (() => {
    let id = 0; const stack = [];
    for (let s = 0; s < W * H; s++) {
      if (comp[s] || !(grid[s] >= 1 && grid[s] <= 7)) continue;
      comp[s] = ++id; stack.push(s);
      while (stack.length) {
        const c = stack.pop(), x = c % W, y = (c - x) / W;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const ny = y + dy; if (ny < 0 || ny >= H) continue;
          const n = ny * W + ((x + dx + W) % W);
          if (!comp[n] && isLand(grid[n])) { comp[n] = id; stack.push(n); }
        }
      }
    }
  })();
  const compAt = (u, v) => comp[cellOf(u, v)];
  /* bassins maritimes : un navire n'a pas à chercher une route vers une mer fermée */
  const basin = new Int32Array(W * H);
  (() => {
    let id = 0; const stack = [];
    for (let s = 0; s < W * H; s++) {
      if (basin[s] || !isSea(grid[s])) continue;
      basin[s] = ++id; stack.push(s);
      while (stack.length) {
        const c = stack.pop(), x = c % W, y = (c - x) / W;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const ny = y + dy; if (ny < 0 || ny >= H) continue;
          const n = ny * W + ((x + dx + W) % W);
          if (!basin[n] && isSea(grid[n])) { basin[n] = id; stack.push(n); }
        }
      }
    }
  })();

  /* ---------- recherche de trajet (A*) ---------- */
  const gS = new Float32Array(W * H), from = new Int32Array(W * H), stamp = new Uint32Array(W * H),
    done = new Uint32Array(W * H), modeA = new Uint8Array(W * H);
  let run = 0;
  const heapK = [], heapV = [];
  function push(k, v) {
    let i = heapK.length; heapK.push(k); heapV.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (heapK[p] <= k) break; heapK[i] = heapK[p]; heapV[i] = heapV[p]; i = p; }
    heapK[i] = k; heapV[i] = v;
  }
  function pop() {
    const top = heapV[0], k = heapK.pop(), v = heapV.pop(), n = heapK.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && heapK[c + 1] < heapK[c]) c++;
        if (heapK[c] >= k) break;
        heapK[i] = heapK[c]; heapV[i] = heapV[c]; i = c;
      }
      heapK[i] = k; heapV[i] = v;
    }
    return top;
  }
  function canEmbark(state, cell, side) {
    const z = portZone.get(cell);
    return !!z && z.some(i => state.cities[i].owner === side);
  }
  const hasPort = (state, land, side) => CITIES.some((c, i) => c.p && state.cities[i].owner === side && comp[c.y * W + c.x] === land);
  function findPath(state, unit, goal) {
    const type = TYPES[unit.type], naval = type.naval;
    const start = cellOf(unit.u, unit.v);
    if (start === goal) return [];
    if (naval && basin[start] && basin[goal] && basin[start] !== basin[goal]) return null;
    run++; heapK.length = 0; heapV.length = 0;
    const gx = goal % W, gy = (goal - gx) / W;
    const sameLand = !naval && !unit.atSea && comp[start] && comp[start] === comp[goal];
    if (!naval && !unit.atSea && comp[goal] && comp[start] !== comp[goal] && !hasPort(state, comp[start], unit.side)) return null;
    const vmax = naval ? type.speed : sameLand ? type.speed : Math.max(type.speed, TRANSPORT_SPEED);
    const weight = sameLand ? 1.1 : dist(unit.u, unit.v, gx * CELL, gy * CELL) > 30 ? 1.55 : 1.25;
    const h = (x, y) => dist(x * CELL, y * CELL, gx * CELL, gy * CELL) / vmax * weight;
    gS[start] = 0; stamp[start] = run; from[start] = -1;
    modeA[start] = naval || unit.atSea ? 1 : 0;
    push(0, start);
    let expanded = 0, found = false;
    while (heapK.length) {
      const c = pop();
      if (done[c] === run) continue;
      done[c] = run;
      if (c === goal) { found = true; break; }
      if (++expanded > 700000) break;
      const x = c % W, y = (c - x) / W, m = modeA[c];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const ny = y + dy; if (ny < 0 || ny >= H) continue;
        const nx = (x + dx + W) % W, n = ny * W + nx, t = grid[n];
        if (done[n] === run || t === T.LAKE) continue;
        let nm, extra = 0;
        if (naval) { if (!isSea(t)) continue; nm = 1; }
        else {
          nm = t === T.SEA ? 1 : t === T.PASS ? m : 0;
          if (m === 0 && nm === 1) { if (!canEmbark(state, c, unit.side)) continue; extra = 3; }
          else if (m === 1 && nm === 0) extra = 4;
        }
        if (dx && dy) {  // pas de passage en coin à travers l'autre élément
          const a = grid[y * W + nx], b = grid[ny * W + x];
          if (nm === 1 ? !(isSea(a) || isSea(b)) : !(isLand(a) || isLand(b))) continue;
        }
        const ex = dx * CELL * KX[y], ey = dy * CELL * KY[y];
        let speed;
        if (naval) speed = type.speed;
        else if (nm === 1) speed = TRANSPORT_SPEED;
        else { speed = type.speed * LAND_SPEED[t]; if (ATTRITION[t]) speed /= 1 + ATTRITION[t]; }
        const g = gS[c] + Math.sqrt(ex * ex + ey * ey) / speed + extra;
        if (stamp[n] !== run || g < gS[n]) {
          stamp[n] = run; gS[n] = g; from[n] = c; modeA[n] = nm;
          push(g + h(nx, ny), n);
        }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let c = goal; c !== start; c = from[c]) cells.push(c);
    cells.reverse();
    /* lissage : lignes droites tant que le terrain ne change pas */
    const straight = (a, b, t) => {
      const ax = a % W, ay = (a - ax) / W; let bx = b % W; const by = (b - bx) / W;
      let ddx = bx - ax; ddx -= W * Math.round(ddx / W);
      const n = Math.max(Math.abs(ddx), Math.abs(by - ay)) * 3;
      for (let i = 1; i <= n; i++) {
        const px = Math.floor(ax + 0.5 + ddx * i / n), py = Math.floor(ay + 0.5 + (by - ay) * i / n);
        if (grid[py * W + ((px + W) % W)] !== t) return false;
      }
      return true;
    };
    const out = [];
    let anchor = start, i = 0;
    while (i < cells.length) {
      let j = i;
      const t = grid[anchor];
      if (grid[cells[i]] === t) {
        while (j + 1 < cells.length && j - i < 16 && grid[cells[j + 1]] === t && modeA[cells[j + 1]] === modeA[cells[i]] && straight(anchor, cells[j + 1], t)) j++;
      }
      const p = center(cells[j]);
      out.push({ u: p.u, v: p.v, m: modeA[cells[j]] });
      anchor = cells[j]; i = j + 1;
    }
    return out;
  }

  /* ---------- création d'une partie ---------- */
  function rnd(state) {
    let t = (state.rng = (state.rng + 0x6D2B79F5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function cityIndex(name) {
    const i = CITIES.findIndex(c => c.n === name);
    return i >= 0 ? i : CITY_LIST.findIndex(c => c.n === name);
  }
  const baseIndex = name => CITY_LIST.findIndex(c => c.n === name);
  const dockPoint = c => ({ u: (c.dx + 0.5) * CELL, v: (c.dy + 0.5) * CELL });
  const scenarioOf = state => SCENARIOS[state.scenario];
  const isAir = o => !!TYPES[o.type].air;
  const isLandUnit = o => !TYPES[o.type].naval && !TYPES[o.type].air;
  const flying = o => isAir(o) && o.mode !== 'ground';

  function makeUnit(state, side, type, u, v) {
    const naval = !!TYPES[type].naval;
    const unit = { id: state.nextId++, side, type, u: wrapU(u), v, hp: 100, path: [], dest: null, atSea: naval,
      eng: 0, hold: 0, target: null, delay: 0, flanked: false, revealed: 0, shot: 0, task: null, wait: 0,
      chase: null, aim: null, repath: 0, healing: false };
    if (TYPES[type].air) Object.assign(unit, { base: null, mode: 'ground', goal: null, loiter: 0, rest: 0, cover: type === 'fig', auto: false });
    state.units.push(unit);
    return unit;
  }
  function spawnAt(state, side, type, ci) {
    if (TYPES[type].air) {
      let base = { c: ci };
      if (hangarUse(state, base) >= CITY_HANGAR) base = findBase(state, side, CITIES[ci].u, CITIES[ci].v, 1e9) || base;
      return spawnPlane(state, side, type, base);
    }
    const c = CITIES[ci];
    const base = TYPES[type].naval ? dockPoint(c) : { u: c.u, v: c.v };
    const near = state.units.filter(o => o.side === side && !isAir(o) && !!TYPES[o.type].naval === !!TYPES[type].naval && dist(o.u, o.v, base.u, base.v) < 0.8).length;
    for (let k = near; k < near + 14; k++) {
      if (k === 0) break;
      const a = k * 2.4, r = 0.22 + 0.07 * Math.min(k, 8);
      const u = base.u + Math.cos(a) * r, v = base.v + Math.sin(a) * r, t = terrainAt(u, v);
      if (TYPES[type].naval ? isSea(t) : (isLand(t) && compAt(u, v) === compAt(c.u, c.v))) return makeUnit(state, side, type, u, v);
    }
    return makeUnit(state, side, type, base.u, base.v);
  }
  function spawnPlane(state, side, type, base) {
    const unit = makeUnit(state, side, type, 0, 0);
    unit.base = base;
    const p = basePos(state, unit);
    unit.u = p.u; unit.v = p.v;
    return unit;
  }

  /* ---------- puits de pétrole ---------- */
  const vOfLat = lat => GEO.YMAX - 1.25 * Math.log(Math.tan((45 + 0.4 * lat) * Math.PI / 180)) * 180 / Math.PI;
  const WELLS = OIL_LIST.map(([n, lon, lat, q]) => {
    const u0 = wrapU(lon + 180), v0 = vOfLat(lat);
    const fits = (u, v) => isLand(terrainAt(u, v)) && !CITIES.some(c => dist(c.u, c.v, u, v) < 0.8);
    for (let r = 0; r < 3; r += 0.2) for (let a = 0; a < 16; a++) {
      const u = wrapU(u0 + Math.cos(a * Math.PI / 8) * r), v = v0 + Math.sin(a * Math.PI / 8) * r;
      if (fits(u, v)) return { n, u, v, q };
    }
    return { n, u: u0, v: v0, q };
  });

  /* ---------- Terre inconnue : deux têtes de pont tirées au sort ---------- */
  function randomWorld(state) {
    const landOf = CITIES.map(c => compAt(c.u, c.v));
    const homes = CITIES.map((c, i) => i).filter(i => CITIES[i].p && landOf.filter(l => l === landOf[i]).length >= 3);
    const pick = list => list[Math.floor(rnd(state) * list.length)];
    const taken = new Set(), clusters = [];
    const first = pick(homes);
    /* des départs équitables : même richesse à portée de conquête, à 15 % près si possible */
    const potential = h => CITIES.reduce((s, c, i) => s + c.i / (1 + dist(c.u, c.v, CITIES[h].u, CITIES[h].v) / 15) * (landOf[i] === landOf[h] ? 1 : 0.3), 0);
    const worth = potential(first);
    const far = homes.filter(i => dist(CITIES[i].u, CITIES[i].v, CITIES[first].u, CITIES[first].v) > 60);
    let others = far.filter(i => Math.abs(potential(i) / worth - 1) < 0.15);
    if (!others.length) others = (far.length ? far : homes.filter(i => i !== first)).sort((a, b) => Math.abs(potential(a) - worth) - Math.abs(potential(b) - worth)).slice(0, 3);
    const second = pick(others);
    for (const home of [first, second]) {
      const h = CITIES[home];
      taken.add(home);
      const near = CITIES.map((c, i) => i).filter(i => !taken.has(i) && i !== first && i !== second && landOf[i] === landOf[home])
        .sort((a, b) => dist(h.u, h.v, CITIES[a].u, CITIES[a].v) - dist(h.u, h.v, CITIES[b].u, CITIES[b].v)).slice(0, 2);
      near.forEach(i => taken.add(i));
      clusters.push([home, ...near]);
    }
    clusters.forEach((cl, k) => {
      const side = k + 1;
      cl.forEach((i, j) => { CITIES[i].s = side; CITIES[i].c = j < 2 ? 1 : 0; state.cities[i].owner = side; });
      for (let n = 0; n < 5; n++) spawnAt(state, side, 'inf', cl[n % cl.length]);
      for (let n = 0; n < 2; n++) spawnAt(state, side, 'tank', cl[n % cl.length]);
      const port = cl.find(i => CITIES[i].p);
      for (const t of ['cru', 'cru', 'sub']) spawnAt(state, side, t, port);
      spawnAt(state, side, 'fig', cl[0]);
    });
  }

  function newGame(opts) {
    const key = opts.scenario || '1914', sc = SCENARIOS[key];
    applyScenario(key);
    const state = {
      seed: opts.seed | 0, rng: opts.seed | 0, tick: 0, time: 0, nextIncome: MONTH, month: 0, scenario: key,
      human: opts.side, level: opts.level, levels: opts.levels || null, nextId: 1, units: [],
      cities: CITIES.map(c => ({ owner: c.s, ready: 0, lock: 0, ruin: 0, warn: 0, infl: [0, 0, 0], aidReady: 0 })),
      wells: sc.oil ? WELLS.map(() => ({ owner: 0, lock: 0, ruin: 0, warn: 0 })) : [],
      money: [0, sc.money, sc.money], oil: [0, 120, 120], short: [false, false, false],
      missiles: [0, sc.nukes || 0, sc.nukes || 0], sats: [0, sc.sat || 0, sc.sat || 0], satWait: [0, 0, 0],
      flights: [], scans: [], aidBlock: [0, 0, 0],
      explored: sc.fog ? [null, new Uint8Array(FW * FH), new Uint8Array(FW * FH)] : null,
      winner: 0, reason: '', visible: [null, {}, {}], events: [], ai: {}
    };
    if (opts.aiMoney !== undefined) state.money[3 - opts.side] = opts.aiMoney;
    if (!sc.deploy) randomWorld(state);
    else for (const side of [1, 2]) {
      const list = sc.deploy[side];
      /* les porte-avions d'abord : leurs escadrilles embarquent avec eux */
      for (const type of Object.keys(list).sort((a, b) => !!TYPES[a].air - !!TYPES[b].air)) for (const entry of list[type]) {
        const [name, count] = entry.split('*');
        for (let k = 0; k < (+count || 1); k++) {
          const unit = spawnAt(state, side, type, baseIndex(name));
          if (type === 'car') for (const wing of sc.oil ? ['fig'] : ['fig', 'bom']) spawnPlane(state, side, wing, { s: unit.id });
        }
      }
    }
    state.wells.forEach((w, i) => {
      w.owner = sc.wells[1].includes(WELLS[i].n) ? 1 : sc.wells[2].includes(WELLS[i].n) ? 2 : 0;
    });
    updateVision(state, true);
    state.events.length = 0;
    return state;
  }

  /* ---------- ordres des joueurs ---------- */
  const fail = msg => ({ ok: false, msg });

  /* ---------- aviation : bases et missions ---------- */
  function basePos(state, o) {
    if (o.base.c !== undefined) return CITIES[o.base.c];
    return state.units.find(x => x.id === o.base.s) || null;
  }
  const sameBase = (a, b) => a.c === b.c && a.s === b.s;
  const hangarCap = base => (base.c !== undefined ? CITY_HANGAR : TYPES.car.hangar);
  const hangarUse = (state, base) => state.units.filter(o => isAir(o) && o.base && sameBase(o.base, base)).length;
  function baseOk(state, side, base) {
    if (base.c !== undefined) { const c = state.cities[base.c]; return c.owner === side && c.ruin <= state.month; }
    return state.units.some(o => o.id === base.s && o.side === side && o.hp > 0);
  }
  function findBase(state, side, u, v, reach) {
    let best = null, bd = reach;
    const consider = (base, pu, pv) => { const d = dist(u, v, pu, pv); if (d <= bd && hangarUse(state, base) < hangarCap(base)) { bd = d; best = base; } };
    CITIES.forEach((c, i) => { if (baseOk(state, side, { c: i })) consider({ c: i }, c.u, c.v); });
    for (const o of state.units) if (o.side === side && o.type === 'car' && o.hp > 0) consider({ s: o.id }, o.u, o.v);
    return best;
  }
  const NO_FUEL = 'Pénurie de pétrole : les avions restent au sol.';
  /* un point sur une base alliée = changement de base ; ailleurs = mission de frappe */
  function airOrder(state, o, u, v, target) {
    const type = TYPES[o.type];
    let to = null;
    if (!target) {
      const ci = CITIES.findIndex((c, i) => state.cities[i].owner === o.side && dist(c.u, c.v, u, v) < 0.6);
      if (ci >= 0) to = { c: ci };
      else { const car = state.units.find(x => x.side === o.side && x.type === 'car' && dist(x.u, x.v, u, v) < 0.6); if (car) to = { s: car.id }; }
    }
    if (to && sameBase(to, o.base)) {
      if (o.mode !== 'ground') { o.mode = 'back'; o.chase = null; }
      return { ok: true };
    }
    if (o.mode === 'ground') {
      if (state.short[o.side]) return fail(NO_FUEL);
      if (o.rest > state.time) return fail('Les avions se ravitaillent : patientez quelques secondes.');
    }
    if (to) {
      if (!baseOk(state, o.side, to)) return fail('Cette base est inutilisable.');
      const p = to.c !== undefined ? CITIES[to.c] : state.units.find(x => x.id === to.s);
      if (dist(o.u, o.v, p.u, p.v) > type.radius * 1.5) return fail('Base trop éloignée : avancez par étapes.');
      if (hangarUse(state, to) >= hangarCap(to)) return fail('Plus de place dans cette base.');
      o.base = to; o.mode = 'ferry'; o.chase = null; o.goal = null;
      return { ok: true };
    }
    const home = basePos(state, o);
    if (!home || dist(home.u, home.v, u, v) > type.radius) return fail('Hors de portée des ' + type.name.toLowerCase() + ' : rapprochez leur base.');
    o.mode = 'out'; o.goal = { u: wrapU(u), v }; o.chase = target ? target.id : null; o.loiter = STATION_TIME; o.auto = false;
    return { ok: true };
  }
  function fly(o, u, v, step) {
    const d = dist(o.u, o.v, u, v);
    if (d <= step) { o.u = wrapU(u); o.v = v; return true; }
    o.u = wrapU(o.u + wrapDx(u - o.u) * step / d); o.v += (v - o.v) * step / d;
    return false;
  }
  function stepAir(state, o, byId) {
    const type = TYPES[o.type];
    if (o.delay > 0) o.delay -= DT;
    if (!baseOk(state, o.side, o.base)) {
      const alt = o.mode === 'ground' ? null : findBase(state, o.side, o.u, o.v, type.radius * 2);
      if (!alt) { o.hp = 0; return; }
      o.base = alt; o.mode = 'back'; o.chase = null;
    }
    const home = basePos(state, o);
    if (o.mode === 'ground') {
      o.u = home.u; o.v = home.v;
      if (o.type === 'fig' && o.cover && o.delay <= 0 && o.rest <= state.time && o.hp > 40 && !state.short[o.side] && (state.tick + o.id) % 5 === 0) {
        for (const e of state.units) {
          if (e.side === o.side || !flying(e) || !state.visible[o.side][e.id] || dist(home.u, home.v, e.u, e.v) > type.radius * 0.6) continue;
          if (state.units.filter(x => x.side === o.side && x.chase === e.id).length >= 2) continue;
          if (airOrder(state, o, e.u, e.v, e).ok) { o.auto = true; state.events.push({ t: 'scramble', side: o.side, id: o.id }); break; }
        }
      }
      return;
    }
    const pace = type.speed * DT;
    let t = o.chase ? byId.get(o.chase) : null;
    if (o.chase && (o.mode === 'out' || o.mode === 'station')) {
      let why = null;
      if (!t) why = 'destroyed';
      else if (!state.visible[o.side][t.id]) why = 'lost';
      else if (dist(home.u, home.v, t.u, t.v) > type.radius * 1.1) why = 'unreachable';
      if (why) {
        if (!o.auto) state.events.push({ t: 'chase_end', side: o.side, id: o.id, why });
        o.chase = null; t = null;
        if (why !== 'lost' || o.auto) o.mode = 'back';
      } else o.goal = { u: t.u, v: t.v };
    }
    if (o.mode === 'out') {
      if (t ? dist(o.u, o.v, t.u, t.v) <= type.range * 0.8 : fly(o, o.goal.u, o.goal.v, pace)) o.mode = 'station';
      else if (t) fly(o, t.u, t.v, pace);
    } else if (o.mode === 'station') {
      o.loiter -= DT;
      if (t && dist(o.u, o.v, t.u, t.v) > type.range * 0.5) fly(o, t.u, t.v, pace);
      if (o.loiter <= 0) { o.mode = 'back'; o.chase = null; }
    } else if (fly(o, home.u, home.v, pace)) { o.mode = 'ground'; o.rest = state.time + 8; o.chase = null; o.goal = null; }
  }

  /* ---------- attaque et poursuite ---------- */
  /* ce qu'une unité peut prendre en chasse (une troupe en convoi pourra tirer après avoir débarqué) */
  const canHunt = (a, b) => {
    if (isAir(a)) return !flying(b) || TYPES[a.type].airAtk >= 10;
    if (isAir(b)) return false;
    return a.type === 'sub' ? b.atSea : a.type === 'cru' || a.type === 'car' ? true : !b.atSea;
  };
  const inStrike = (state, a, b) => !!state.visible[a.side][b.id] && canTarget(a, b) && dist(a.u, a.v, b.u, b.v) <= TYPES[a.type].range * 0.85;
  /* point à rejoindre : la cible elle-même, ou pour un croiseur la case de mer d'où ses canons portent */
  function chaseGoal(a, b) {
    if (!TYPES[a.type].naval || isSea(terrainAt(b.u, b.v))) return { u: b.u, v: b.v };
    const reach = TYPES[a.type].range * 0.8, row = rowOf(b.v), col = colOf(b.u);
    const rx = Math.ceil(reach / (CELL * KX[row])), ry = Math.ceil(reach / (CELL * KY[row]));
    let best = null, bd = 1e9;
    for (let dy = -ry; dy <= ry; dy++) for (let dx = -rx; dx <= rx; dx++) {
      const y = row + dy; if (y < 0 || y >= H) continue;
      const c = y * W + ((col + dx + W) % W);
      if (!isSea(grid[c])) continue;
      const p = center(c);
      if (dist(p.u, p.v, b.u, b.v) > reach) continue;
      const d = dist(a.u, a.v, p.u, p.v);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  function startChase(state, a, b, leader) {
    if (!canHunt(a, b)) return fail(isAir(a) ? 'Seuls les chasseurs peuvent intercepter des avions.' : isAir(b) ? 'Impossible d’atteindre des avions : envoyez les vôtres.' :
      a.type === 'sub' ? 'Un sous-marin ne peut attaquer que des cibles en mer.' : 'Les troupes ne peuvent pas attaquer une cible en mer.');
    if (isAir(a)) return airOrder(state, a, b.u, b.v, b);
    if (inStrike(state, a, b)) { a.path = []; a.dest = null; }
    else {
      const goal = chaseGoal(a, b);
      if (!goal) return fail('Cible hors de portée des canons.');
      const res = setDestination(state, a, goal.u, goal.v, leader);
      if (!res.ok) return res;
    }
    a.chase = b.id; a.aim = { u: b.u, v: b.v }; a.repath = 1;
    return { ok: true };
  }
  function endChase(state, o, why) {
    o.chase = null; o.aim = null;
    state.events.push({ t: 'chase_end', side: o.side, id: o.id, why });
  }
  function stepChase(state, o, byId) {
    if (!o.chase) return;
    const b = byId.get(o.chase);
    if (!b) { o.path = []; o.dest = null; endChase(state, o, 'destroyed'); return; }
    o.repath = Math.max(0, o.repath - DT);
    if (!state.visible[o.side][b.id]) {     // cible perdue : on va jusqu'à sa dernière position connue
      if (!o.path.length) endChase(state, o, 'lost');
      return;
    }
    if (!canHunt(o, b)) { endChase(state, o, 'sea'); return; }
    if (inStrike(state, o, b)) { o.path = []; o.dest = null; return; }
    const d = dist(o.u, o.v, b.u, b.v);
    const moved = !o.aim || dist(o.aim.u, o.aim.v, b.u, b.v) > Math.max(0.35, d * 0.08);
    if ((o.path.length && !moved) || o.repath > 0 || state.budget <= 0) return;
    state.budget--;
    o.repath = Math.max(0.8, d / 10); o.aim = { u: b.u, v: b.v };
    const goal = chaseGoal(o, b);
    if (!goal || !setDestination(state, o, goal.u, goal.v).ok) { o.path = []; o.dest = null; endChase(state, o, 'unreachable'); }
  }
  function setDestination(state, unit, u, v, leader) {
    const naval = !!TYPES[unit.type].naval;
    v = Math.min(HV - 0.01, Math.max(0, v)); u = wrapU(u);
    let t = terrainAt(u, v);
    if (naval && !isSea(t)) {
      const ci = CITIES.findIndex(c => c.p && dist(c.u, c.v, u, v) < 0.7);
      if (ci < 0) return fail('Les navires doivent rester en mer.');
      ({ u, v } = dockPoint(CITIES[ci])); t = terrainAt(u, v);
    }
    if (!naval && !isLand(t)) {
      const ci = CITIES.findIndex(c => dist(c.u, c.v, u, v) < 0.5);
      if (ci < 0) return fail('Les troupes doivent terminer leur route sur la terre ferme.');
      u = CITIES[ci].u; v = CITIES[ci].v;
    }
    let path = null;
    if (leader && leader.unit.type === unit.type && leader.atSea === unit.atSea && dist(unit.u, unit.v, leader.u, leader.v) < 3) {
      /* un groupe réutilise le trajet de son chef de file au lieu de tout recalculer */
      const join = findPath(state, unit, cellOf(leader.u, leader.v));
      if (join) {
        path = join.concat(leader.path.map(p => ({ ...p })));
        const last = path[path.length - 1];
        if (last && (last.m === 1) !== isSea(terrainAt(u, v))) { u = last.u; v = last.v; }
      }
    }
    if (!path) path = findPath(state, unit, cellOf(u, v));
    if (path === null) return fail(naval ? 'Destination inaccessible par la mer.' : 'Destination inaccessible : il faut un port allié pour embarquer.');
    if (path.length) { const last = path[path.length - 1]; last.u = u; last.v = v; }
    else path.push({ u, v, m: unit.atSea ? 1 : 0 });
    unit.path = path; unit.dest = { u, v };
    return { ok: true };
  }
  function exec(state, cmd) {
    if (state.winner) return fail('La guerre est terminée.');
    const sc = scenarioOf(state), side = cmd.side;
    const own = id => state.units.find(o => o.id === id && o.side === side);
    if (cmd.type === 'move') {
      let n = 0, k = 0, error = null, leader = null;
      for (const id of cmd.ids) {
        const unit = own(id);
        if (!unit) continue;
        if (isAir(unit)) {
          const res = airOrder(state, unit, cmd.u, cmd.v, null);
          if (res.ok) { n++; unit.task = null; } else error = res;
          continue;
        }
        let u = cmd.u, v = cmd.v;
        if (k) {  // les groupes se déploient autour du point visé
          const a = k * 2.4, r = 0.28 + 0.1 * k;
          const du = cmd.u + Math.cos(a) * r, dv = cmd.v + Math.sin(a) * r;
          const t = terrainAt(du, dv);
          if (TYPES[unit.type].naval ? isSea(t) : isLand(t)) { u = du; v = dv; }
        }
        const origin = { unit, u: unit.u, v: unit.v, atSea: unit.atSea };
        let res = setDestination(state, unit, u, v, leader);
        if (!res.ok && k) res = setDestination(state, unit, cmd.u, cmd.v, leader);
        if (res.ok) { n++; k++; unit.task = null; unit.chase = null; if (!leader) leader = { ...origin, path: unit.path.map(p => ({ ...p })) }; }
        else error = res;
      }
      return n ? { ok: true, count: n } : (error || fail('Aucune unité à déplacer.'));
    }
    if (cmd.type === 'attack') {
      const b = state.units.find(o => o.id === cmd.target && o.side !== side);
      if (!b || !state.visible[side][b.id]) return fail('Cette cible n’est pas repérée.');
      let n = 0, error = null, leader = null;
      for (const id of cmd.ids) {
        const unit = own(id);
        if (!unit) continue;
        const origin = { unit, u: unit.u, v: unit.v, atSea: unit.atSea };
        const res = startChase(state, unit, b, leader);
        if (res.ok) { n++; unit.task = null; if (!leader && unit.path.length) leader = { ...origin, path: unit.path.map(p => ({ ...p })) }; }
        else error = res;
      }
      return n ? { ok: true, count: n } : (error || fail('Aucune unité pour attaquer.'));
    }
    if (cmd.type === 'stop') {
      for (const o of state.units) if (o.side === side && cmd.ids.includes(o.id)) {
        o.path = []; o.dest = null; o.chase = null;
        if (flying(o)) o.mode = 'back';
      }
      return { ok: true };
    }
    if (cmd.type === 'cover') {
      const list = state.units.filter(o => o.side === side && o.type === 'fig' && cmd.ids.includes(o.id));
      if (!list.length) return fail('Seuls les chasseurs assurent la couverture aérienne.');
      const on = list.some(o => !o.cover);
      for (const o of list) o.cover = on;
      return { ok: true, on };
    }
    if (cmd.type === 'buy') {
      if (cmd.unit === 'missile' || cmd.unit === 'sat') {
        const stock = cmd.unit === 'missile' ? state.missiles : state.sats;
        if (!(cmd.unit === 'missile' ? sc.nukes : sc.sat)) return fail('Indisponible à cette époque.');
        if (stock[side] >= (cmd.unit === 'missile' ? 9 : 4)) return fail('Stock maximal atteint.');
        const cost = SPECIALS[cmd.unit].cost;
        if (state.money[side] < cost) return fail('Trésor insuffisant.');
        state.money[side] -= cost; stock[side]++;
        return { ok: true };
      }
      const type = TYPES[cmd.unit], city = state.cities[cmd.city], c = CITIES[cmd.city];
      if (!type || !sc.units.includes(cmd.unit)) return fail('Indisponible à cette époque.');
      if (!city || city.owner !== side) return fail('L’unité doit être placée dans une ville alliée.');
      if (city.ruin > state.month) return fail(c.n + ' est en ruines.');
      if (type.naval && !c.p) return fail('Un navire doit être placé dans un port allié.');
      if (type.air && hangarUse(state, { c: cmd.city }) >= CITY_HANGAR) return fail('La base de ' + c.n + ' est pleine.');
      if (state.money[side] < type.cost) return fail('Trésor insuffisant.');
      if (city.ready > state.time) return fail(c.n + ' mobilise encore : patientez quelques secondes.');
      if (state.units.filter(o => o.side === side).length >= MAX_UNITS) return fail('Effectif maximal atteint.');
      state.money[side] -= type.cost; city.ready = state.time + 8;
      const unit = type.air ? spawnPlane(state, side, cmd.unit, { c: cmd.city }) : spawnAt(state, side, cmd.unit, cmd.city);
      unit.delay = 3;
      if (type.air) unit.rest = state.time + 3;
      return { ok: true, id: unit.id };
    }
    if (cmd.type === 'nuke') {
      if (!state.missiles[side]) return fail('Aucun missile disponible : achetez-en un.');
      let from = null, bd = 1e9;
      CITIES.forEach((c, i) => { if (state.cities[i].owner === side) { const d = dist(c.u, c.v, cmd.u, cmd.v) - (c.c ? 1000 : 0); if (d < bd) { bd = d; from = c; } } });
      if (!from) return fail('Aucune base de lancement.');
      state.missiles[side]--;
      const f = { id: state.nextId++, side, su: from.u, sv: from.v, tu: wrapU(cmd.u), tv: cmd.v, t: 0, d: dist(from.u, from.v, cmd.u, cmd.v) / 20 + 2 };
      state.flights.push(f);
      state.events.push({ t: 'launch', side, u: f.tu, v: f.tv });
      return { ok: true };
    }
    if (cmd.type === 'scan') {
      if (!state.sats[side]) return fail('Aucun satellite : achetez-en un.');
      if (state.satWait[side] > state.time) return fail('Satellites hors de position : encore ' + Math.ceil(state.satWait[side] - state.time) + ' s de jeu.');
      state.satWait[side] = state.time + 60 / state.sats[side];
      state.scans.push({ side, u: wrapU(cmd.u), v: cmd.v, until: state.time + SCAN_TIME });
      updateVision(state, true);
      return { ok: true };
    }
    if (cmd.type === 'aid') {
      const city = state.cities[cmd.city], c = CITIES[cmd.city];
      if (!sc.aid) return fail('Indisponible à cette époque.');
      if (!city || city.owner !== 0) return fail('L’aide étrangère s’adresse à une ville neutre.');
      if (!exploredAt(state, side, c.u, c.v)) return fail('Cette région est inconnue.');
      if (state.aidBlock[side] > state.month) return fail('Le monde vous boycotte après la frappe nucléaire.');
      if (city.aidReady > state.time) return fail('Un convoi d’aide est déjà en route vers ' + c.n + '.');
      if (state.money[side] < AID_COST) return fail('Trésor insuffisant.');
      state.money[side] -= AID_COST; city.aidReady = state.time + 8;
      city.infl[side] += AID_STEP; city.infl[3 - side] = Math.max(0, city.infl[3 - side] - 20);
      if (city.infl[side] >= 100) takeSite(state, 'city', cmd.city, side, true);
      return { ok: true, influence: Math.min(100, city.infl[side]) };
    }
    if (cmd.type === 'resign') {
      state.winner = 3 - side; state.reason = 'resign';
      state.events.push({ t: 'victory', side: state.winner });
      return { ok: true };
    }
    return fail('Ordre inconnu.');
  }

  /* ---------- déroulement du temps ---------- */
  function bins(state) {
    const m = new Map();
    for (const o of state.units) {
      const k = Math.floor(o.u / 4) + 90 * Math.floor(o.v / 4);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(o);
    }
    return m;
  }
  function around(m, u, v, radius, fn) {
    const ru = Math.ceil(radius / 0.25 / 4) + 1, rv = Math.ceil(radius / 0.3 / 4) + 1;
    const bx = Math.floor(u / 4), by = Math.floor(v / 4);
    for (let j = -Math.min(rv, 6); j <= Math.min(rv, 6); j++) for (let i = -Math.min(ru, 8); i <= Math.min(ru, 8); i++) {
      const l = m.get(((bx + i + 90) % 90) + 90 * (by + j));
      if (l) for (const o of l) fn(o);
    }
  }
  /* brouillard de la Terre inconnue : cases d'un degré déjà explorées */
  const FW = 360, FH = Math.ceil(HV);
  const exploredAt = (state, side, u, v) => !state.explored || !!state.explored[side][Math.min(FH - 1, Math.max(0, Math.floor(v))) * FW + (Math.floor(wrapU(u)) % FW)];
  function reveal(map, u, v, radius) {
    const k = Math.max(0.3, Math.cos(latOfV(v) * Math.PI / 180)), rx = Math.ceil(radius / k) + 1, ry = Math.ceil(radius) + 1;
    for (let dy = -ry; dy <= ry; dy++) {
      const y = Math.floor(v) + dy; if (y < 0 || y >= FH) continue;
      for (let dx = -rx; dx <= rx; dx++) if ((dx * k) ** 2 + dy * dy <= (radius + 0.7) ** 2) map[y * FW + ((Math.floor(u) + dx + FW) % FW)] = 1;
    }
  }
  function updateVision(state, silent) {
    for (const side of [1, 2]) {
      const prev = state.visible[side] || {}, next = {};
      const eyes = state.units.filter(o => o.side === side && (!isAir(o) || o.mode !== 'ground'));
      const towns = CITIES.filter((c, i) => state.cities[i].owner === side);
      const scans = state.scans.filter(s => s.side === side);
      for (const e of state.units) {
        if (e.side === side) continue;
        const sub = e.type === 'sub' && !(e.revealed > 0);
        const seen = eyes.some(o => dist(o.u, o.v, e.u, e.v) <= (sub ? SUB_DETECT : TYPES[o.type].vision)) ||
          towns.some(c => dist(c.u, c.v, e.u, e.v) <= (sub ? SUB_DETECT : CITY_VISION)) ||
          (!sub && scans.some(s => dist(s.u, s.v, e.u, e.v) <= SCAN_RADIUS));
        if (seen) {
          next[e.id] = 1;
          if (!silent && !prev[e.id] && e.type === 'sub') state.events.push({ t: 'sub', side, u: e.u, v: e.v });
        }
      }
      state.visible[side] = next;
      if (state.explored && (silent || state.tick % 9 === 0)) {
        const map = state.explored[side];
        for (const o of eyes) reveal(map, o.u, o.v, TYPES[o.type].vision);
        for (const c of towns) reveal(map, c.u, c.v, CITY_VISION);
        for (const s of scans) reveal(map, s.u, s.v, SCAN_RADIUS);
      }
    }
  }
  function regionName(u, v) {
    if (isSea(terrainAt(u, v))) {
      const id = seaId[Math.floor(rowOf(v) / 2) * (W / 2) + Math.floor(colOf(u) / 2)];
      if (id) return GEO.seaNames[id];
    }
    let best = null, bd = 1e9;
    for (const c of CITIES) { const d = dist(c.u, c.v, u, v); if (d < bd) { bd = d; best = c; } }
    if (isSea(terrainAt(u, v))) return bd < 8 ? 'les eaux de ' + best.n : 'Haute mer';
    return best.k;
  }

  function stepMovement(state, o) {
    const type = TYPES[o.type];
    if (o.delay > 0) { o.delay -= DT; return; }
    if (!o.path.length) return;
    let wp = o.path[0];
    if (!type.naval && wp.m === 1 && !o.atSea) {
      if (!canEmbark(state, cellOf(o.u, o.v), o.side)) {
        const d = o.dest; o.path = [];
        if (d) setDestination(state, o, d.u, d.v);
        return;
      }
      o.atSea = true; o.delay = 2; return;
    }
    let speed;
    if (type.naval) speed = type.speed;
    else if (wp.m === 1) speed = TRANSPORT_SPEED;
    else {
      speed = type.speed * LAND_SPEED[terrainAt(o.u, o.v)];
      if (o.hold > 0) speed *= 0.12;    // unité clouée au sol
    }
    if (type.oil && state.short[o.side]) speed *= 0.5;
    let budget = speed * DT;
    while (budget > 1e-6 && o.path.length) {
      wp = o.path[0];
      if (!type.naval && wp.m === 1 && !o.atSea) break;
      const du = wrapDx(wp.u - o.u), dv = wp.v - o.v, len = dist(o.u, o.v, wp.u, wp.v);
      if (len <= budget) {
        o.u = wrapU(wp.u); o.v = wp.v; budget -= len; o.path.shift();
        if (!type.naval && wp.m === 0 && o.atSea) { o.atSea = false; o.delay = 3; break; }
      } else {
        o.u = wrapU(o.u + du * budget / len); o.v += dv * budget / len; budget = 0;
      }
    }
    if (!o.path.length) o.dest = null;
  }

  const canTarget = (a, b) => {
    if (isAir(a)) {
      if (a.mode === 'ground') return false;
      return flying(b) ? TYPES[a.type].airAtk > 0 : a.mode === 'station';
    }
    if (isAir(b)) return false;
    if (a.atSea && !TYPES[a.type].naval) return false;
    if (a.type === 'sub') return b.atSea;
    if (a.type === 'cru' || a.type === 'car') return true;
    return !b.atSea;
  };
  function stepCombat(state, m) {
    const targets = new Map();
    for (const a of state.units) {
      if (a.delay > 0) { a.target = null; continue; }
      const range = TYPES[a.type].range, vis = state.visible[a.side];
      const valid = b => b.side !== a.side && b.hp > 0 && vis[b.id] && canTarget(a, b) && dist(a.u, a.v, b.u, b.v) <= range;
      const wanted = a.chase || a.target;
      let tgt = wanted ? state.units.find(o => o.id === wanted) : null;
      if (!tgt || !valid(tgt)) {
        tgt = null; let bd = 1e9;
        around(m, a.u, a.v, range, b => { if (valid(b)) { const d = dist(a.u, a.v, b.u, b.v) - (a.type === 'fig' && flying(b) ? 10 : 0); if (d < bd) { bd = d; tgt = b; } } });
      }
      a.target = tgt ? tgt.id : null;
      if (tgt) {
        if (!targets.has(tgt)) targets.set(tgt, []);
        targets.get(tgt).push(a);
      }
    }
    const damage = new Map();
    for (const o of state.units) o.flanked = false;
    for (const [b, list] of targets) {
      const angles = list.map(a => Math.atan2(a.v - b.v, wrapDx(a.u - b.u)));
      list.forEach((a, i) => {
        const planeTarget = isAir(b);
        const flank = !planeTarget && angles.some((g, j) => j !== i && Math.abs(Math.atan2(Math.sin(g - angles[i]), Math.cos(g - angles[i]))) > Math.PI / 3);
        let dps = (flying(b) ? TYPES[a.type].airAtk : TYPES[a.type].atk) * (0.5 + a.hp / 200) * (0.8 + 0.4 * rnd(state));
        if (planeTarget) { if (!flying(b)) dps *= 1.5; }
        else {
          if (a.type === 'cru' && !b.atSea) dps *= 0.4;
          if (b.atSea && !TYPES[b.type].naval) dps *= 2;
          if (!b.atSea) {
            dps *= DEFENSE[terrainAt(b.u, b.v)];
            if (CITIES.some((c, ci) => state.cities[ci].owner === b.side && dist(c.u, c.v, b.u, b.v) < 0.6)) dps *= 0.65;
            if (!b.path.length) dps *= 0.85;
          }
        }
        if (flank) { dps *= 1.6; b.flanked = true; }
        damage.set(b, (damage.get(b) || 0) + dps * DT);
        if (b.eng <= 0) state.events.push({ t: 'attack', side: b.side, id: b.id, u: b.u, v: b.v });
        a.eng = 1.2; b.eng = 1.2;
        if (a.chase !== b.id) a.hold = 1.2;
        if (b.chase !== a.id) b.hold = 1.2;
        if (a.type === 'sub') a.revealed = 4;
        a.shot -= DT;
        if (a.shot <= 0) { a.shot = 0.5 + rnd(state) * 0.5; state.events.push({ t: 'shot', u: a.u, v: a.v, tu: b.u, tv: b.v, from: a.id, to: b.id, kind: a.type }); }
      });
    }
    for (const [b, d] of damage) b.hp -= d;
  }

  /* défense antiaérienne : troupes, navires et villes tirent sur les avions qui les survolent */
  function stepFlak(state, m) {
    for (const o of state.units) {
      if (!flying(o)) continue;
      let sum = 0, gun = null;
      around(m, o.u, o.v, 1.3, p => {
        if (p.side === o.side || isAir(p) || p.delay > 0 || (p.atSea && !TYPES[p.type].naval) || !TYPES[p.type].aa) return;
        if (dist(o.u, o.v, p.u, p.v) <= 1.3) { sum += TYPES[p.type].aa; gun = p; }
      });
      CITIES.forEach((c, i) => { if (state.cities[i].owner === 3 - o.side && dist(c.u, c.v, o.u, o.v) < 1.5) { sum += c.c ? 3 : 2; gun = gun || c; } });
      if (!sum) continue;
      o.hp -= Math.min(12, sum) * DT * (0.7 + 0.6 * rnd(state));
      if ((state.tick + o.id) % 7 === 0) state.events.push({ t: 'shot', u: gun.u, v: gun.v, tu: o.u, tv: o.v, from: gun.id || 0, to: o.id, kind: 'flak' });
    }
  }
  const ownSite = (state, o, reach) =>
    CITIES.some((c, i) => state.cities[i].owner === o.side && state.cities[i].ruin <= state.month && dist(c.u, c.v, o.u, o.v) < reach) ||
    state.wells.some((w, i) => w.owner === o.side && w.ruin <= state.month && dist(WELLS[i].u, WELLS[i].v, o.u, o.v) < reach);
  function stepUpkeep(state, o) {
    o.eng = Math.max(0, o.eng - DT); o.hold = Math.max(0, o.hold - DT); o.revealed = Math.max(0, o.revealed - DT);
    o.healing = false;
    if (isAir(o)) { if (o.mode === 'ground') repair(o, REPAIR_RATE); return; }
    if (!o.atSea) {
      const t = terrainAt(o.u, o.v);
      if (ownSite(state, o, REPAIR_RADIUS)) repair(o, REPAIR_RATE);
      else if (ATTRITION[t]) o.hp -= ATTRITION[t] * DT;
    } else if (TYPES[o.type].naval) {
      if (CITIES.some((c, i) => c.p && state.cities[i].owner === o.side && dist((c.dx + 0.5) * CELL, (c.dy + 0.5) * CELL, o.u, o.v) < 1.1)) repair(o, PORT_REPAIR_RATE);
    }
  }
  /* la réparation commence d'elle-même, dès que l'unité n'est plus sous le feu */
  function repair(o, rate) {
    if (o.hp >= 100 || o.eng > 0 || o.hp <= 0) return;
    o.hp = Math.min(100, o.hp + rate * DT); o.healing = true;
  }
  function separate(state, m) {
    for (const o of state.units) {
      if (o.path.length || isAir(o)) continue;
      around(m, o.u, o.v, 0.4, p => {
        if (p === o || isAir(p) || p.side !== o.side || p.path.length || p.atSea !== o.atSea) return;
        const d = dist(o.u, o.v, p.u, p.v);
        if (d >= 0.38) return;
        let du = wrapDx(o.u - p.u), dv = o.v - p.v;
        if (!du && !dv) { du = Math.cos(o.id * 2.4); dv = Math.sin(o.id * 2.4); }
        const l = Math.hypot(du, dv), nu = o.u + du / l * 0.25 * DT, nv = o.v + dv / l * 0.25 * DT, t = terrainAt(nu, nv);
        if (o.atSea ? isSea(t) : isLand(t)) { o.u = wrapU(nu); o.v = nv; }
      });
    }
  }
  function checkVictory(state) {
    if (state.winner) return;
    for (const loser of [1, 2]) {
      const caps = CITIES.map((c, i) => [c, i]).filter(([c]) => c.c && c.s === loser);
      if (caps.length && caps.every(([, i]) => state.cities[i].owner === 3 - loser)) {
        state.winner = 3 - loser; state.reason = 'capitals';
        state.events.push({ t: 'victory', side: state.winner });
        return;
      }
    }
  }

  /* ---------- prise des villes et des puits ---------- */
  const sitePos = (kind, i) => (kind === 'city' ? CITIES[i] : WELLS[i]);
  const siteState = (state, kind, i) => (kind === 'city' ? state.cities[i] : state.wells[i]);
  function takeSite(state, kind, i, side, aid) {
    const site = siteState(state, kind, i), old = site.owner, p = sitePos(kind, i);
    site.owner = side; site.lock = state.time + 3;
    if (kind === 'city') {
      site.ready = state.time + 6; site.infl = [0, 0, 0];
      /* les avions surpris au sol sont perdus */
      for (const o of state.units) if (isAir(o) && o.side !== side && o.mode === 'ground' && o.base.c === i) o.hp = 0;
    } else updateShortage(state, side);
    state.events.push({ t: 'capture', kind, side, old, i, u: p.u, v: p.v, aid: !!aid });
    if (kind === 'city') checkVictory(state);
  }
  /* une ville ou un puits ennemi sans défenseur tombe dès qu'une troupe passe à proximité ;
     un site neutre n'est occupé que par une troupe qui s'y arrête (pas d'invasion par mégarde) */
  function stepSite(state, m, kind, i) {
    const p = sitePos(kind, i), site = siteState(state, kind, i);
    if (state.time < site.lock) return;
    const att = [null, null, null], best = [0, 9, 9];
    let defended = false;
    around(m, p.u, p.v, CAPTURE_RADIUS, o => {
      if (o.atSea || o.hp <= 0 || !isLandUnit(o)) return;
      const d = dist(p.u, p.v, o.u, o.v);
      if (d > CAPTURE_RADIUS) return;
      if (o.side === site.owner) defended = true;
      else if ((site.owner !== 0 || (!o.path.length && !o.chase)) && d < best[o.side]) { att[o.side] = o; best[o.side] = d; }
    });
    if (defended || !!att[1] === !!att[2]) return;
    const o = att[1] || att[2];
    if (site.owner === 0) o.hp = Math.max(1, o.hp - MILITIA_LOSS);     // la milice locale résiste
    takeSite(state, kind, i, o.side);
  }
  function stepSites(state, m) {
    CITIES.forEach((c, i) => stepSite(state, m, 'city', i));
    state.wells.forEach((w, i) => stepSite(state, m, 'well', i));
  }
  /* avertissement : un ennemi repéré approche d'une ville sans défenseur */
  function stepThreats(state) {
    CITIES.forEach((c, i) => {
      const city = state.cities[i], side = city.owner;
      if (!side || city.warn > state.time) return;
      let near = false;
      for (const o of state.units) {
        if (!isLandUnit(o)) continue;
        const d = dist(c.u, c.v, o.u, o.v);
        if (o.side === side) { if (d <= CAPTURE_RADIUS) return; }
        else if (d < 2.5 && !o.atSea && state.visible[side][o.id]) near = true;
      }
      if (near) { city.warn = state.time + 30; state.events.push({ t: 'threat', side, i }); }
    });
  }

  /* ---------- frappes nucléaires ---------- */
  function impact(state, f) {
    for (const o of state.units) {
      const d = dist(o.u, o.v, f.tu, f.tv);
      if (d < NUKE_RADIUS) o.hp -= 160 * (1 - 0.5 * d / NUKE_RADIUS);
    }
    const hit = [];
    CITIES.forEach((c, i) => {
      if (dist(c.u, c.v, f.tu, f.tv) >= NUKE_RADIUS) return;
      const city = state.cities[i];
      city.ruin = state.month + RUIN_MONTHS; city.infl = [0, 0, 0]; hit.push(c.n);
      for (const o of state.units) if (isAir(o) && o.mode === 'ground' && o.base.c === i) o.hp = 0;
    });
    state.wells.forEach((w, i) => { if (dist(WELLS[i].u, WELLS[i].v, f.tu, f.tv) < NUKE_RADIUS) { w.ruin = state.month + RUIN_MONTHS; hit.push(WELLS[i].n); } });
    /* l'opinion mondiale se détourne de l'agresseur */
    state.aidBlock[f.side] = state.month + 8;
    for (const c of state.cities) c.infl[f.side] = 0;
    state.events.push({ t: 'impact', side: f.side, u: f.tu, v: f.tv, hit });
  }

  /* ---------- économie ---------- */
  function income(state, side) {
    const boost = (scenarioOf(state).boost || {})[side] || 1;     // économie de guerre propre à certains camps
    return Math.round(boost * CITIES.reduce((s, c, i) => s + (state.cities[i].owner === side && state.cities[i].ruin <= state.month ? c.i : 0), 0));
  }
  function oilBalance(state, side) {
    let prod = OIL_BASE, use = 0;
    state.wells.forEach((w, i) => { if (w.owner === side && w.ruin <= state.month) prod += WELLS[i].q; });
    for (const o of state.units) if (o.side === side) use += TYPES[o.type].oil;
    return { prod, use };
  }
  function updateShortage(state, side) {
    if (!side || !state.wells.length || !state.short[side]) return;
    const b = oilBalance(state, side);
    if (b.prod >= b.use) state.short[side] = false;
  }
  function stepMonth(state) {
    state.month++;
    for (const side of [1, 2]) {
      const key = state.levels ? state.levels[side] : side !== state.human ? state.level : null;
      state.money[side] += Math.round(income(state, side) * (key ? AI.LEVELS[key].income : 1));
      if (!state.wells.length) continue;
      const b = oilBalance(state, side), was = state.short[side];
      state.oil[side] = Math.max(0, Math.min(300, state.oil[side] + b.prod - b.use));
      state.short[side] = state.oil[side] <= 0 && b.use > b.prod;
      if (state.short[side] && !was) state.events.push({ t: 'oil', side });
    }
    state.events.push({ t: 'income' });
  }

  function step(state) {
    if (state.winner) return;
    state.tick++; state.time += DT;
    state.budget = 2;      // trajets de poursuite recalculés au maximum à chaque pas
    const byId = new Map(state.units.map(o => [o.id, o]));
    for (const o of state.units) {
      if (isAir(o)) stepAir(state, o, byId);
      else { stepChase(state, o, byId); stepMovement(state, o); }
    }
    if (state.flights.length) {
      for (const f of state.flights) { f.t += DT; if (f.t >= f.d) impact(state, f); }
      state.flights = state.flights.filter(f => f.t < f.d);
    }
    if (state.scans.length) state.scans = state.scans.filter(s => s.until > state.time);
    if (state.tick % 3 === 0) updateVision(state);
    let m = bins(state);
    stepCombat(state, m);
    stepFlak(state, m);
    for (const o of state.units) stepUpkeep(state, o);
    const bury = () => {
      const dead = state.units.filter(o => o.hp <= 0);
      if (!dead.length) return;
      for (const o of dead) state.events.push({ t: 'death', side: o.side, id: o.id, type: o.type, atSea: o.atSea, u: o.u, v: o.v });
      state.units = state.units.filter(o => o.hp > 0);
      m = bins(state);
    };
    bury();
    separate(state, m);
    stepSites(state, m);
    bury();
    if (state.tick % 10 === 0) stepThreats(state);
    if (state.time >= state.nextIncome) { state.nextIncome += MONTH; stepMonth(state); }
    if (state.winner) return;
    if (state.levels) { AI.step(state, 1); AI.step(state, 2); }
    else AI.step(state, 3 - state.human);
  }

  return { W, H, CELL, WU, HV, FW, FH, grid, CITIES, WELLS, applyScenario, scenarioOf, newGame, exec, step, dist, wrapU, wrapDx, cellOf, terrainAt, isSea, isLand,
    compAt, regionName, income, oilBalance, canHunt, rnd, latOfV, vOfLat, cityIndex, dockPoint, findPath, b64, canEmbark, updateVision,
    isAir, flying, isLandUnit, basePos, hangarUse, hangarCap, findBase, exploredAt };
})();
