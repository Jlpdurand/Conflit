/* =====================================================================
   CONFLIT — adversaire contrôlé par l'ordinateur.
   Il ne voit que ce que ses unités, ses villes et ses satellites
   détectent, et agit par les mêmes ordres que le joueur. Seul son revenu
   change avec le niveau (indiqué dans l'écran de préparation).
   ===================================================================== */
'use strict';

const AI = (() => {
  /* smart : 0 tactique simple, 1 concentre ses forces, 2 manœuvre et use de toutes ses armes, 3 sans répit */
  const LEVELS = {
    recrue:     { name: 'Recrue',     think: 7,   income: 0.7,  orders: 3,  guard: 1, buys: 1, delay: 40, smart: 0, air: 0.2,  nameLong: 'Prudent et lent. Idéal pour apprendre. Revenus −30 %.' },
    lieutenant: { name: 'Lieutenant', think: 4,   income: 1,    orders: 5,  guard: 1, buys: 3, delay: 12, smart: 0, air: 0.55, nameLong: 'Défend ses villes et attaque sans relâche. Revenus normaux.' },
    colonel:    { name: 'Colonel',    think: 3,   income: 1.15, orders: 8,  guard: 1, buys: 4, delay: 6,  smart: 1, air: 0.85, nameLong: 'Attaque en nombre, fonce sur vos villes sans défense. Revenus +15 %.' },
    general:    { name: 'Général',    think: 2.5, income: 1.35, orders: 11, guard: 2, buys: 5, delay: 3,  smart: 2, air: 1,    nameLong: 'Prend de flanc, replie ses blessés, emploie missiles et satellites. Revenus +35 %.' },
    marechal:   { name: 'Maréchal',   think: 2,   income: 1.6,  orders: 15, guard: 2, buys: 6, delay: 0,  smart: 3, air: 1,    nameLong: 'Offensive dès la première seconde, sans répit. Revenus +60 %.' }
  };

  const memory = (state, side) => state.ai[side] || (state.ai[side] = { want: null, queue: [], saving: false, nukeAt: 30 });
  const levelOf = (state, side) => LEVELS[state.levels ? state.levels[side] : state.level];
  const rnd = state => Sim.rnd(state);
  const dist = (a, b) => Sim.dist(a.u, a.v, b.u, b.v);
  const sameLand = (a, b) => Sim.compAt(a.u, a.v) === Sim.compAt(b.u, b.v);

  /* tout ce que ce camp peut convoiter (villes et puits déjà découverts) */
  function sites(state, side) {
    const out = [];
    Sim.CITIES.forEach((c, i) => {
      if (state.cities[i].owner === side || !Sim.exploredAt(state, side, c.u, c.v)) return;
      out.push({ key: 'c' + i, kind: 'city', i, u: c.u, v: c.v, owner: state.cities[i].owner,
        capital: c.c && c.s === 3 - side, value: c.i });
    });
    state.wells.forEach((w, i) => {
      const p = Sim.WELLS[i];
      if (w.owner === side || !Sim.exploredAt(state, side, p.u, p.v)) return;
      out.push({ key: 'w' + i, kind: 'well', i, u: p.u, v: p.v, owner: w.owner, capital: false, value: state.short[side] ? p.q : p.q / 2 });
    });
    return out;
  }

  /* ---------- recrutement ---------- */
  const WEIGHT = { inf: 0.46, cav: 0.2, tank: 0.34, cru: 0.07, sub: 0.05, car: 0.025, fig: 0.1, bom: 0.07, drn: 0.06 };
  function chooseType(state, side, mine, foes, lv) {
    const count = f => mine.filter(f).length;
    const ships = count(o => TYPES[o.type].naval), planes = count(Sim.isAir), carriers = count(o => o.type === 'car');
    const foePlanes = foes.filter(Sim.isAir).length, fighters = count(o => o.type === 'fig');
    const list = Sim.scenarioOf(state).units.map(t => {
      let w = WEIGHT[t];
      if (TYPES[t].naval && ships >= 14) w = 0;
      if (t === 'car' && carriers >= 4) w = 0;
      if (TYPES[t].air) { w *= lv.air; if (planes >= 18) w = 0; }
      if (lv.smart && t === 'fig' && foePlanes > fighters) w *= 3;
      if (lv.smart && (TYPES[t].naval || TYPES[t].air) && count(Sim.isLandUnit) < 10) w *= 0.3;   // d'abord des troupes
      if (state.wells.length && TYPES[t].oil) w *= state.short[side] ? 0.1 : state.oil[side] < 40 ? 0.5 : 1;
      return [t, w];
    });
    let r = rnd(state) * list.reduce((s, x) => s + x[1], 0);
    for (const [t, w] of list) if ((r -= w) <= 0) return t;
    return 'inf';
  }
  function buy(state, side, lv, mine, foes, goals) {
    const mem = memory(state, side);
    /* urgence : une ville menacée et vide reçoit un défenseur */
    if (lv.smart) Sim.CITIES.forEach((c, i) => {
      if (state.cities[i].owner !== side) return;
      if (!foes.some(f => Sim.isLandUnit(f) && dist(f, c) < 3.5)) return;
      if (mine.some(o => Sim.isLandUnit(o) && dist(o, c) < CAPTURE_RADIUS)) return;
      const t = Sim.scenarioOf(state).units.includes('tank') && state.money[side] >= TYPES.tank.cost && !state.short[side] ? 'tank' : 'inf';
      if (state.money[side] >= TYPES[t].cost) Sim.exec(state, { type: 'buy', side, unit: t, city: i });
    });
    if (mem.saving) return;
    for (let k = 0; k < lv.buys; k++) {
      if (!mem.want) mem.want = chooseType(state, side, mine, foes, lv);
      const type = TYPES[mem.want];
      if (state.money[side] < type.cost) return;
      let best = -1, bs = 1e9;
      Sim.CITIES.forEach((c, i) => {
        const city = state.cities[i];
        if (city.owner !== side || city.ready > state.time || city.ruin > state.month || (type.naval && !c.p)) return;
        if (type.air && Sim.hangarUse(state, { c: i }) >= CITY_HANGAR) return;
        let s = rnd(state) * 7;
        if (!type.naval) {
          let near = 60;
          for (const f of foes) if (!f.atSea) near = Math.min(near, dist(c, f));
          for (const g of goals) near = Math.min(near, sameLand(c, g) || type.air ? dist(c, g) : dist(c, g) + 25);
          if (type.air) near = Math.abs(near - 6);        // près du front, sans être sur la ligne
          s += near;
        } else s += rnd(state) * 20;
        if (s < bs) { bs = s; best = i; }
      });
      if (best >= 0) Sim.exec(state, { type: 'buy', side, unit: mem.want, city: best });
      mem.want = null;
      if (best < 0) return;
    }
  }

  /* ---------- armes spéciales et diplomatie ---------- */
  function specials(state, side, lv, mine, foes, goals) {
    if (!lv.smart) return;
    const sc = Sim.scenarioOf(state), mem = memory(state, side);
    if (sc.nukes) {
      if (lv.smart >= 2 && !state.missiles[side] && state.time > 40 && !mem.saving && rnd(state) < 0.015 * lv.smart) mem.saving = true;
      if (mem.saving && state.money[side] >= SPECIALS.missile.cost) { Sim.exec(state, { type: 'buy', side, unit: 'missile' }); mem.saving = false; }
      if (state.missiles[side] && state.time > mem.nukeAt) {
        let best = null, bv = lv.smart === 1 ? 280 : 190;
        const own = mine.concat(Sim.CITIES.filter((c, i) => state.cities[i].owner === side));
        const points = foes.filter(f => !Sim.flying(f)).concat(goals.filter(g => g.capital));
        for (const p of points) {
          if (own.some(o => dist(o, p) < NUKE_RADIUS + 0.3)) continue;
          let v = 0;
          for (const f of foes) if (dist(f, p) < NUKE_RADIUS) v += TYPES[f.type].cost * f.hp / 100;
          Sim.CITIES.forEach((c, i) => { if (state.cities[i].owner === 3 - side && state.cities[i].ruin <= state.month && dist(c, p) < NUKE_RADIUS) v += c.i * 14; });
          if (v > bv) { bv = v; best = p; }
        }
        if (best && Sim.exec(state, { type: 'nuke', side, u: best.u, v: best.v }).ok) mem.nukeAt = state.time + 45 - 8 * lv.smart;
      }
    }
    if (sc.sat && lv.smart >= 2) {
      if (!state.sats[side] && state.money[side] > SPECIALS.sat.cost + 120) Sim.exec(state, { type: 'buy', side, unit: 'sat' });
      if (state.sats[side] && state.satWait[side] <= state.time) {
        const spots = goals.length ? goals : Sim.CITIES.filter((c, i) => state.cities[i].owner === 3 - side && Sim.exploredAt(state, side, c.u, c.v));
        const p = spots.length ? spots[Math.floor(rnd(state) * spots.length)] : { u: rnd(state) * Sim.WU, v: 40 + rnd(state) * 110 };
        Sim.exec(state, { type: 'scan', side, u: p.u, v: p.v });
      }
    }
    if (sc.aid && state.money[side] > 90 && rnd(state) < 0.25 * lv.smart) {
      let best = -1, bs = -1e9;
      Sim.CITIES.forEach((c, i) => {
        const city = state.cities[i];
        if (city.owner !== 0 || city.aidReady > state.time || !Sim.exploredAt(state, side, c.u, c.v)) return;
        const s = c.i * 4 + city.infl[side] / 5;
        if (s > bs) { bs = s; best = i; }
      });
      if (best >= 0) Sim.exec(state, { type: 'aid', side, city: best });
    }
  }

  /* ---------- aviation ---------- */
  function airForce(state, side, lv, mine, foes, wanted) {
    if (state.short[side]) return;
    for (const o of mine) {
      if (!Sim.isAir(o) || o.mode !== 'ground' || o.rest > state.time || o.delay > 0 || o.hp < 70 || o.wait > state.time) continue;
      if (rnd(state) > lv.air) continue;
      const type = TYPES[o.type], home = Sim.basePos(state, o);
      if (!home) continue;
      let best = null, bv = 0;
      for (const f of foes) {
        const d = dist(home, f);
        if (d > type.radius * 0.98) continue;
        if (Sim.flying(f) && o.type !== 'fig') continue;
        let aa = 0;
        if (lv.smart >= 2) { for (const g of foes) if (!Sim.isAir(g) && dist(f, g) < 1.3) aa += TYPES[g.type].aa; }
        if (aa > 9) continue;
        let v = TYPES[f.type].cost * (1.6 - f.hp / 100);
        if (Sim.isAir(f)) v *= o.type === 'fig' ? 3 : 2;
        else if (f.atSea) v *= o.type === 'bom' ? 1.8 : 1.2;
        else if (o.type === 'fig') v *= 0.35;
        v /= 1 + d / 20 + aa / 6;
        if (v > bv) { bv = v; best = f; }
      }
      if (best && (o.type !== 'fig' || Sim.isAir(best) || rnd(state) < 0.3)) {
        Sim.exec(state, { type: 'attack', side, ids: [o.id], target: best.id });
        o.wait = state.time + 4;
        continue;
      }
      if (state.explored && o.type !== 'fig' && rnd(state) < 0.4) {       // reconnaissance
        const a = rnd(state) * 6.283, r = type.radius * (0.5 + 0.45 * rnd(state));
        Sim.exec(state, { type: 'move', side, ids: [o.id], u: home.u + Math.cos(a) * r, v: Math.min(Sim.HV - 5, Math.max(5, home.v + Math.sin(a) * r)) });
        o.wait = state.time + 12;
        continue;
      }
      /* rien à portée : se rapprocher du front */
      if (!lv.smart || !wanted.length || rnd(state) > 0.4) continue;
      let front = null, fd = 1e9;
      for (const g of wanted) if (g.owner === 3 - side) { const d = dist(home, g); if (d < fd) { fd = d; front = g; } }
      if (!front || fd < type.radius * 0.8) continue;
      let to = null, td = fd - 4;
      const consider = p => { const d = dist(p, front); if (d < td && dist(o, p) < type.radius * 1.5) { td = d; to = p; } };
      Sim.CITIES.forEach((c, i) => { if (state.cities[i].owner === side && Sim.hangarUse(state, { c: i }) < CITY_HANGAR) consider(c); });
      for (const x of mine) if (x.type === 'car' && Sim.hangarUse(state, { s: x.id }) < TYPES.car.hangar) consider(x);
      if (to) { Sim.exec(state, { type: 'move', side, ids: [o.id], u: to.u, v: to.v }); o.wait = state.time + 10; }
    }
  }

  /* ---------- réflexion ---------- */
  function think(state, side) {
    const lv = levelOf(state, side), mem = memory(state, side);
    const mine = state.units.filter(o => o.side === side);
    const foes = state.units.filter(o => o.side !== side && state.visible[side][o.id]);
    const wanted = sites(state, side);
    const goals = wanted.filter(g => g.capital);
    specials(state, side, lv, mine, foes, goals);
    buy(state, side, lv, mine, foes, goals);
    airForce(state, side, lv, mine, foes, wanted);

    let orders = 0;
    const queue = mem.queue;
    /* les ordres sont émis un par un, à chaque pas, pour étaler le calcul des trajets */
    const send = (unit, u, v, task, target) => {
      if (orders >= lv.orders) return false;
      orders++;
      queue.push({ id: unit.id, u, v, task, target });
      unit.wait = state.time + 2;
      return true;
    };
    const land = mine.filter(Sim.isLandUnit);
    const idleNow = o => !o.atSea && o.eng <= 0 && !o.path.length && !o.chase && o.wait <= state.time;
    const marching = o => !o.atSea && o.eng <= 0 && !o.chase && o.wait <= state.time && (!o.path.length || (o.task && o.task[0] === 'a'));
    const busy = new Set();

    /* garnisons : les capitales, puis (niveaux forts) les villes proches du danger */
    Sim.CITIES.forEach((c, i) => {
      if (state.cities[i].owner !== side) return;
      const exposed = lv.smart && foes.some(f => Sim.isLandUnit(f) && dist(f, c) < 8);
      /* tant qu'aucun danger n'est en vue, un niveau fort n'immobilise pas ses rares troupes */
      const quiet = lv.smart && !foes.some(f => Sim.isLandUnit(f) && dist(f, c) < 15);
      const n = c.c ? (!quiet ? lv.guard : land.length > 12 ? 1 : 0) : exposed ? 1 : 0;
      if (!n) return;
      const here = land.filter(o => !o.atSea && dist(o, c) < CAPTURE_RADIUS);
      here.slice(0, n).forEach(o => busy.add(o.id));
      if (here.length < n && c.c) {
        const x = land.filter(o => idleNow(o) && !busy.has(o.id) && sameLand(o, c) && dist(o, c) < 14).sort((a, b) => dist(a, c) - dist(b, c))[0];
        if (x && send(x, c.u, c.v, 'd' + i)) busy.add(x.id);
      }
    });

    /* blessés : repli vers la ville la plus proche pour réparer */
    for (const o of land) {
      if (o.atSea || o.wait > state.time) continue;
      const hurt = lv.smart >= 2 ? (o.hp < 40 || (o.hp < 65 && o.eng <= 0 && !o.path.length)) : o.hp < 45 && o.eng <= 0 && !o.path.length;
      if (!hurt) continue;
      let home = null, bd = lv.smart ? 12 : 25;
      Sim.CITIES.forEach((c, i) => { if (state.cities[i].owner === side && sameLand(o, c)) { const d = dist(o, c); if (d < bd) { bd = d; home = c; } } });
      if (!home) continue;
      busy.add(o.id);
      if (bd > 0.6 && !(o.task === 'r' && o.path.length)) send(o, home.u, home.v, 'r');
    }

    /* défense des villes menacées */
    const threatened = [];
    Sim.CITIES.forEach((c, i) => {
      if (state.cities[i].owner !== side) return;
      const n = foes.filter(f => Sim.isLandUnit(f) && !f.atSea && dist(f, c) < 4).length;
      if (n) threatened.push({ c, i, n, pri: (c.c ? 100 : 0) + c.i });
    });
    threatened.sort((a, b) => b.pri - a.pri);
    for (const th of threatened) {
      let have = land.filter(o => o.task === 'd' + th.i || dist(o, th.c) < 1.5).length;
      const cand = land.filter(o => idleNow(o) && !busy.has(o.id) && sameLand(o, th.c))
        .map(o => ({ o, d: dist(o, th.c) })).filter(x => x.d >= 1.5 && x.d < 18).sort((a, b) => a.d - b.d);
      for (const x of cand) {
        if (have > th.n) break;
        if (send(x.o, th.c.u, th.c.v, 'd' + th.i)) { have++; busy.add(x.o.id); }
      }
    }

    const attacking = state.time >= lv.delay;
    if (attacking && lv.smart) {
      /* villes et puits sans défenseur visible : le plus proche y court */
      const open = wanted.filter(g => !foes.some(f => Sim.isLandUnit(f) && dist(f, g) < 1.4));
      open.sort((a, b) => (b.owner > 0) - (a.owner > 0) || b.value - a.value);
      for (const g of open) {
        if (orders >= lv.orders) break;
        if (land.some(o => o.task === 'g' + g.key && o.path.length)) continue;
        let best = null, bt = g.owner ? 12 : 8;
        for (const o of land) {
          if (busy.has(o.id) || !marching(o) || o.hp < 40 || !sameLand(o, g)) continue;
          const t = dist(o, g) / TYPES[o.type].speed;
          if (t < bt) { bt = t; best = o; }
        }
        if (best && send(best, g.u, g.v, 'g' + g.key)) busy.add(best.id);
      }
      /* troupes ennemies : attaque à plusieurs quand le rapport de forces est bon */
      const force = o => TYPES[o.type].atk * o.hp;
      const preys = foes.filter(f => Sim.isLandUnit(f) && !f.atSea)
        .sort((a, b) => a.hp - b.hp);
      for (const f of preys) {
        if (orders >= lv.orders) break;
        const reach = lv.smart >= 2 ? 5 : 3.5;
        const team = land.filter(o => !busy.has(o.id) && marching(o) && o.hp > 45 && sameLand(o, f) && dist(o, f) < reach)
          .sort((a, b) => dist(a, f) - dist(b, f)).slice(0, 4);
        if (!team.length) continue;
        let us = team.reduce((s, o) => s + force(o), 0), them = 0;
        for (const o of land) if (o.chase === f.id) us += force(o);
        for (const g of foes) if (Sim.isLandUnit(g) && dist(g, f) < 2) them += force(g);
        if (us < them * (lv.smart >= 2 ? 1.15 : 0.85)) continue;
        for (const o of team) if (send(o, f.u, f.v, 'h', f.id)) busy.add(o.id);
      }
    }

    /* offensive */
    if (attacking) {
      const load = {};
      for (const o of land) if (o.task && o.task[0] === 'a' && (o.path.length || o.eng > 0)) load[o.task] = (load[o.task] || 0) + 1;
      const idle = land.filter(o => idleNow(o) && !busy.has(o.id));
      const continents = new Set(wanted.map(g => Sim.compAt(g.u, g.v)));
      const start = idle.length ? Math.floor(rnd(state) * idle.length) : 0;
      for (let k = 0; k < idle.length && orders < lv.orders; k++) {
        const o = idle[(start + k) % idle.length];
        if (!lv.smart) {
          const near = foes.find(f => Sim.isLandUnit(f) && !f.atSea && sameLand(f, o) && dist(o, f) < 3.5);
          if (near) { send(o, near.u, near.v, 'h'); continue; }
        }
        let best = null, bs = 1e9;
        for (const g of wanted) {
          const d = dist(o, g), same = sameLand(o, g), n = load['a' + g.key] || 0, local = continents.has(Sim.compAt(o.u, o.v));
          let s = d + rnd(state) * 3;
          if (!lv.smart) s += n * 2.5;
          else {
            const guard = foes.filter(f => Sim.isLandUnit(f) && dist(f, g) < 2).length;
            const need = g.owner || guard ? 2 + guard : 1;
            s += n < need ? -Math.min(n, 3) * 2 : (n - need) * 4;     // on se regroupe, sans s'entasser
            s += guard * (lv.smart >= 2 ? 1.2 : 0.5) - g.value * 0.8;
          }
          if (!same) s += !local ? 0 : idle.length >= 5 ? 22 : 80;     // plus rien à prendre ici : on embarque
          if (g.owner === 0) s += d < 10 ? 5 : 30;
          else if (g.capital) s -= lv.smart ? 8 : 5;
          if (s < bs) { bs = s; best = g; }
        }
        if (best && bs < (!continents.has(Sim.compAt(o.u, o.v)) ? 400 : lv.smart >= 2 ? 130 : 90)) {
          if (send(o, best.u, best.v, 'a' + best.key)) load['a' + best.key] = (load['a' + best.key] || 0) + 1;
        } else if (state.explored) {
          /* Terre inconnue : partir à la découverte */
          for (let tries = 0; tries < 12; tries++) {
            const a = rnd(state) * 6.283, r = 6 + rnd(state) * (tries > 5 ? 45 : 18);
            const u = o.u + Math.cos(a) * r, v = Math.min(Sim.HV - 20, Math.max(15, o.v + Math.sin(a) * r));
            if (Sim.isLand(Sim.terrainAt(u, v)) && !Sim.exploredAt(state, side, u, v)) { send(o, Sim.wrapU(u), v, 'x'); break; }
          }
        }
      }
    }
    navy(state, side, lv, mine, foes, wanted, send, () => orders);
  }

  function navy(state, side, lv, mine, foes, wanted, send, used) {
    let extra = lv.smart + 2;
    const order = (o, u, v, target) => {
      if (extra <= 0) return;
      extra--;
      memory(state, side).queue.push({ id: o.id, u, v, task: 'n', target });
      o.wait = state.time + 3;
    };
    for (const o of mine) {
      if (!TYPES[o.type].naval || o.path.length || o.chase || o.eng > 0 || o.wait > state.time) continue;
      if (o.hp < (lv.smart ? 55 : 40)) {
        let home = null, bd = 1e9;
        Sim.CITIES.forEach((c, i) => { if (c.p && state.cities[i].owner === side) { const d = dist(o, c); if (d < bd) { bd = d; home = c; } } });
        if (home && bd > 1.2) { const p = Sim.dockPoint(home); order(o, p.u, p.v); }
        continue;
      }
      if (o.type !== 'car') {
        let prey = null, pd = 30;
        for (const f of foes) if (!Sim.isAir(f) && Sim.canHunt(o, f) && f.atSea) { const d = dist(o, f); if (d < pd) { pd = d; prey = f; } }
        if (!prey && lv.smart && o.type === 'cru') for (const f of foes) if (Sim.isLandUnit(f)) { const d = dist(o, f); if (d < 10 && d < pd) { pd = d; prey = f; } }
        if (prey && rnd(state) < 0.75) { order(o, prey.u, prey.v, lv.smart ? prey.id : undefined); continue; }
      }
      if (state.time < lv.delay || rnd(state) > (lv.smart ? 0.22 : 0.12)) continue;
      const ports = wanted.filter(g => g.kind === 'city' && Sim.CITIES[g.i].p && g.owner !== 0 && dist(o, g) < 40)
        .concat(Sim.CITIES.filter((c, i) => c.p && state.cities[i].owner === side && dist(o, c) < 25));
      if (ports.length) {
        const g = ports[Math.floor(rnd(state) * ports.length)], c = g.kind ? Sim.CITIES[g.i] : g;
        const p = Sim.dockPoint(c), spread = o.type === 'car' ? 6 : 2;
        order(o, p.u + (rnd(state) - 0.5) * spread, p.v + (rnd(state) - 0.5) * spread);
      } else if (state.explored) {
        for (let tries = 0; tries < 10; tries++) {
          const u = o.u + (rnd(state) - 0.5) * 40, v = Math.min(Sim.HV - 25, Math.max(20, o.v + (rnd(state) - 0.5) * 30));
          if (Sim.isSea(Sim.terrainAt(u, v)) && !Sim.exploredAt(state, side, u, v)) { order(o, Sim.wrapU(u), v); break; }
        }
      }
    }
  }

  function step(state, side) {
    const every = Math.round(levelOf(state, side).think / DT);
    if (state.tick % every === 5 + (side - 1) * 2) think(state, side);
    const mem = memory(state, side);
    if (mem.queue.length && state.tick % 2 === side - 1) {
      const o = mem.queue.shift(), unit = state.units.find(x => x.id === o.id);
      if (!unit) return;
      let res = null;
      if (o.target !== undefined && o.target !== null) res = Sim.exec(state, { type: 'attack', side, ids: [o.id], target: o.target });
      if (!res || !res.ok) res = Sim.exec(state, { type: 'move', side, ids: [o.id], u: o.u, v: o.v });
      if (res.ok) { unit.task = o.task; unit.wait = 0; }
      else unit.wait = state.time + 30;
    }
  }
  return { LEVELS, step };
})();
