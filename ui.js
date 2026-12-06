/* =====================================================================
   CONFLIT — interface : menus, panneaux, souris, clavier, boucle de jeu.
   L'interface lit l'état et envoie des ordres ; elle ne le modifie pas.
   ===================================================================== */
'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const { WU, HV, CELL, CITIES, WELLS } = Sim;
  const view = $('map'), vctx = view.getContext('2d');
  const base = Sprites.makeCanvas(10, 10), bctx = base.getContext('2d');
  const mini = $('mini'), mctx = mini.getContext('2d');
  const card = $('card'), cctx = card.getContext('2d');

  let state = null, running = false, paused = true, speed = 1;
  let selected = new Set(), pickedCity = null, pickedWell = null, placing = null, aim = null, hover = null;
  let showDest = false, showControl = false, reliefOnly = false;
  const cam = { u: 190, v: 70, z: 14 };
  let baseCam = null, baseDirty = true, lastBase = 0;
  let effects = [], message = null, alertUntil = 0, acc = 0, prevT = 0, panelT = 0;
  const alertSeen = {};
  const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

  /* ---------- caméra ---------- */
  const minZ = () => Math.max(view.width / WU, view.height / (HV - 6));
  function clampCam() {
    cam.z = Math.min(70, Math.max(minZ(), cam.z));
    cam.u = Sim.wrapU(cam.u);
    const half = view.height / 2 / cam.z;
    cam.v = half * 2 >= HV ? HV / 2 : Math.min(HV - half, Math.max(half, cam.v));
  }
  function resize() {
    const r = view.parentElement.getBoundingClientRect();
    view.width = Math.max(300, Math.floor(r.width)); view.height = Math.max(200, Math.floor(r.height));
    base.width = view.width + 400; base.height = view.height + 300;
    baseDirty = true; clampCam();
  }
  const toScreen = (u, v) => ({ x: view.width / 2 + Sim.wrapDx(u - cam.u) * cam.z, y: view.height / 2 + (v - cam.v) * cam.z });
  const toWorld = (x, y) => ({ u: Sim.wrapU(cam.u + (x - view.width / 2) / cam.z), v: cam.v + (y - view.height / 2) / cam.z });
  function centerOn(u, v, z) { cam.u = u; cam.v = v; if (z) cam.z = z; clampCam(); }
  function zoomAt(f, x = view.width / 2, y = view.height / 2) {
    const w = toWorld(x, y);
    cam.z *= f; cam.z = Math.min(70, Math.max(minZ(), cam.z));
    cam.u = w.u - (x - view.width / 2) / cam.z; cam.v = w.v - (y - view.height / 2) / cam.z;
    clampCam();
  }

  /* ---------- messages ---------- */
  function say(text, kind = '', dur = 3.5) { message = { text, kind, until: performance.now() + dur * 1000 }; refreshStatus(); }
  function alarm(text, key, u, v, sound = 'alert') {
    const now = performance.now();
    if (now - (alertSeen[key] || -1e9) < 14000 || now < alertUntil) return;
    alertSeen[key] = now; alertUntil = now + 1200;
    say(text, 'alert', 5); Sound.play(sound);
    lastAlert = { u, v };
  }
  let lastAlert = null;
  function refreshStatus() {
    const el = $('status');
    let text = 'Quartier général', kind = '';
    if (message && performance.now() < message.until) ({ text, kind } = message);
    else if (placing) text = TYPES[placing].naval ? 'Placement : cliquez sur un port allié' : 'Placement : cliquez sur une ville alliée';
    else if (aim) {
      if (aim.k === 'nuke') { text = aim.at ? 'Cliquez à nouveau sur la cible pour lancer le missile' : 'Missile nucléaire : désignez la cible (Échap pour annuler)'; kind = 'alert'; }
      else text = aim.k === 'scan' ? 'Satellite : cliquez sur la région à observer' : 'Aide étrangère (' + AID_COST + ') : cliquez sur une ville neutre – Échap pour finir';
    } else if (selected.size) text = orderHint();
    else if (paused) text = 'Pause – vous pouvez donner des ordres (Espace pour reprendre)';
    if (el.textContent !== text) el.textContent = text;
    el.className = kind;
  }

  /* ce qui se passera si l'on clique ici avec la sélection en cours */
  function orderHint() {
    const planes = state.units.filter(o => selected.has(o.id)).every(Sim.isAir);
    if (hover) {
      const foe = enemyAt(hover.x, hover.y);
      if (foe) return 'Cliquez pour attaquer : ' + nameOf(foe);
      const site = siteAt(hover.x, hover.y);
      if (site) {
        const name = siteName(site);
        if (site.owner === state.human) return planes && site.kind === 'city' ? 'Cliquez pour baser les avions à ' + name : 'Cliquez pour rejoindre ' + name;
        if (planes) return 'Cliquez pour frapper la région de ' + name;
        return site.owner ? 'Cliquez pour prendre ' + name : 'Cliquez pour occuper ' + name + ' (neutre : il faut s’y arrêter)';
      }
    }
    return planes ? 'Avions : choisissez un objectif dans le cercle, ou une base alliée' : 'Choisissez la destination ou un ennemi à attaquer';
  }

  /* ---------- bandeau de victoire (prise d'une ville) ---------- */
  let banners = [], bannerUntil = 0;
  function announce(text) { banners.push(text); }
  function stepBanner(now) {
    const el = $('banner');
    if (now < bannerUntil) return;
    if (banners.length) { el.classList.add('hidden'); void el.offsetWidth; el.textContent = banners.shift(); el.classList.remove('hidden'); bannerUntil = now + (banners.length ? 2200 : 4500); }
    else el.classList.add('hidden');
  }
  function clearBanner() { banners = []; bannerUntil = 0; $('banner').classList.add('hidden'); }

  /* ---------- partie ---------- */
  const setup = { scenario: '1914', side: 1, level: 'lieutenant', money: 60 };
  const sc = () => Sim.scenarioOf(state);
  function start() {
    state = Sim.newGame({ seed: (Date.now() & 0x7fffffff) || 1, side: setup.side, level: setup.level, aiMoney: setup.money, scenario: setup.scenario });
    running = true; paused = true; speed = 1; previous = new Map(); selected.clear(); pickedCity = pickedWell = null; placing = null; aim = null; effects = [];
    showDest = false; showControl = false; reliefOnly = false; acc = 0; lastAlert = null; fogAt = -1e9; baseDirty = true; clearBanner();
    for (const k in alertSeen) delete alertSeen[k];
    closeOverlays(); $('game').classList.remove('idle'); resize();
    /* vue de départ : la capitale la mieux entourée */
    const me = state.human, strength = c => state.units.filter(o => o.side === me && Sim.dist(o.u, o.v, c.u, c.v) < 12).length;
    const home = CITIES.filter(c => c.c && c.s === me).sort((a, b) => strength(b) - strength(a))[0];
    centerOn(home.u + (setup.scenario === '1914' ? (me === 1 ? 6 : 8) : 0), home.v + 4, Math.max(minZ(), view.width / (state.explored ? 32 : 62)));
    const foes = CITIES.filter(c => c.c && c.s === 3 - me).map(c => c.n);
    say(state.explored ? 'Explorez le monde, trouvez les capitales ennemies et prenez-les' : 'Objectif : prendre ' + foes.join(', '), 'ok', 9);
    buttons();
  }

  const siteName = s => (s.kind === 'city' ? CITIES[s.i].n : 'le puits de ' + WELLS[s.i].n);
  function handleEvents() {
    const me = state.human;
    for (const e of state.events) {
      if (e.t === 'shot') {
        const seen = state.units.some(o => o.id === e.from && o.side === me) || state.visible[me][e.from] || state.visible[me][e.to] || state.units.some(o => o.id === e.to && o.side === me);
        if (!seen) continue;
        effects.push({ k: e.kind === 'flak' ? 'flak' : 'shot', u: e.u, v: e.v, tu: e.tu, tv: e.tv, t: 0, d: e.kind === 'flak' ? 0.4 : 0.25 });
        if (onScreen(e.u, e.v)) Sound.play('shot');
      } else if (e.t === 'death') {
        selected.delete(e.id);
        if (e.side !== me && !state.visible[me][e.id]) continue;
        effects.push({ k: 'boom', u: e.u, v: e.v, t: 0, d: 0.8 });
        if (e.side === me) {
          const r = Sim.regionName(e.u, e.v), t = TYPES[e.type];
          alarm((t.air ? 'Escadrille perdue : ' : t.naval ? 'Navire perdu : ' : 'Unité perdue : ') + r, 'd' + r, e.u, e.v, 'boom'); Sound.play('boom');
        } else if (onScreen(e.u, e.v)) Sound.play('boom');
      } else if (e.t === 'attack' && e.side === me) {
        const r = Sim.regionName(e.u, e.v);
        alarm('Nos forces sont engagées : ' + r, 'a' + r, e.u, e.v);
      } else if (e.t === 'sub' && e.side === me) {
        const r = Sim.regionName(e.u, e.v);
        alarm('Sous-marin ennemi repéré : ' + r, 's' + r, e.u, e.v, 'sonar');
      } else if (e.t === 'threat' && e.side === me) {
        const c = CITIES[e.i];
        alarm(c.n + ' est menacée et sans défenseur !', 'g' + e.i, c.u, c.v);
      } else if (e.t === 'capture') {
        const well = e.kind === 'well', name = well ? 'le puits de ' + WELLS[e.i].n : CITIES[e.i].n;
        const known = e.side === me || e.old === me || Sim.exploredAt(state, me, e.u, e.v);
        if (known) effects.push({ k: 'ring', side: e.side, u: e.u, v: e.v, t: 0, d: e.side === me || e.old === me ? 4 : 2 });
        if (e.side === me) {
          const text = e.aid ? name + ' rallie notre camp' : 'Nos forces ont pris ' + name;
          announce(text); say(text + (well ? ' (+' + WELLS[e.i].q + ' de pétrole)' : ' (+' + CITIES[e.i].i + ' par mois)'), 'ok', 5); Sound.play('conquest');
          lastAlert = { u: e.u, v: e.v };
        } else if (e.old === me) { say('Nous avons perdu ' + name, 'alert', 6); Sound.play('alert'); lastAlert = { u: e.u, v: e.v }; }
        else if (known && !well && CITIES[e.i].c) say(name + ' a changé de camp', 'alert', 4);
      } else if (e.t === 'chase_end' && e.side === me) {
        const why = { destroyed: 'Cible détruite', lost: 'Cible perdue de vue : poursuite terminée', sea: 'La cible a pris la mer : poursuite abandonnée', unreachable: 'Cible hors d’atteinte' }[e.why];
        say(why, e.why === 'destroyed' ? 'ok' : '', 4);
      } else if (e.t === 'scramble' && e.side === me) { say('Nos chasseurs décollent pour intercepter', 'ok', 3); Sound.play('jet'); }
      else if (e.t === 'launch') {
        if (e.side === me) { say('Missile lancé', 'alert', 4); Sound.play('launch'); }
        else {
          const r = Sim.regionName(e.u, e.v), text = 'Alerte ! Missile nucléaire ennemi vers : ' + r;
          announce(text); say(text, 'alert', 6); Sound.play('siren'); lastAlert = { u: e.u, v: e.v };
        }
      } else if (e.t === 'impact') {
        effects.push({ k: 'nuke', u: e.u, v: e.v, t: 0, d: 3.2 }); Sound.play('nuke');
        say('Frappe nucléaire' + (e.hit.length ? ' : ' + e.hit.join(', ') + ' en ruines' : ' : ' + Sim.regionName(e.u, e.v)), 'alert', 7);
        lastAlert = { u: e.u, v: e.v };
      } else if (e.t === 'oil' && e.side === me) { announce('Pénurie de pétrole !'); say('Pénurie de pétrole : avions cloués au sol, véhicules ralentis. Prenez des puits.', 'alert', 8); Sound.play('error'); }
      else if (e.t === 'income') Sound.play('cash');
      else if (e.t === 'victory') endGame(e.side === me);
    }
    state.events.length = 0;
  }
  const onScreen = (u, v) => { const p = toScreen(u, v); return p.x > 0 && p.y > 0 && p.x < view.width && p.y < view.height; };

  function endGame(won) {
    running = false; clearBanner(); aim = null;
    Sound.play(won ? 'win' : 'lose');
    $('end-title').textContent = won ? 'Victoire !' : 'Défaite';
    $('end-text').textContent = state.reason === 'resign' ? 'Vous avez déposé les armes.' :
      won ? 'Toutes les capitales ennemies sont entre vos mains.' : 'L’ennemi occupe toutes vos capitales.';
    $('end-stats').textContent = sc().title + ' – ' + AI.LEVELS[state.level].name + ' – durée : ' + state.month + ' mois – villes contrôlées : ' + state.cities.filter(c => c.owner === state.human).length;
    show('end');
  }

  /* ---------- sélection et ordres ---------- */
  const unitSize = () => (cam.z < 15 ? { w: 7, h: 7, k: 0 } : cam.z < 38 ? { w: 20, h: 16, k: 1 } : { w: 40, h: 32, k: 2 });
  const citySize = () => Math.round(Math.min(18, Math.max(5, cam.z * 0.4)));
  const visibleToMe = o => o.side === state.human || state.visible[state.human][o.id];
  /* position affichée : interpolée, pour que les unités glissent même à la vitesse la plus lente */
  let previous = new Map();
  function unitScreen(o) {
    if (Sim.isAir(o) && o.mode === 'ground') return parked(o);
    const p = previous.get(o.id);
    if (!p) return toScreen(o.u, o.v);
    const k = Math.min(1, acc / DT);
    return toScreen(p.u + Sim.wrapDx(o.u - p.u) * k, p.v + (o.v - p.v) * k);
  }
  /* les avions au sol sont rangés en ligne au-dessus de leur base, pour rester cliquables */
  function parked(o) {
    const home = Sim.basePos(state, o);
    if (!home) return toScreen(o.u, o.v);
    const at = o.base.c !== undefined ? toScreen(home.u, home.v) : unitScreen(home), s = unitSize();
    const row = state.units.filter(x => Sim.isAir(x) && x.mode === 'ground' && x.base.c === o.base.c && x.base.s === o.base.s);
    const i = row.indexOf(o);
    return { x: at.x + (i - (row.length - 1) / 2) * (s.w + 2), y: at.y - Math.max(s.h + citySize() / 2 + (s.k ? 13 : 5), 16) };
  }
  function unitAt(x, y) {
    if (reliefOnly) return null;
    const s = unitSize(), tol = Math.max(7, s.w / 2 + 1);
    let best = null, bd = 1e9;
    const favoured = o => (o.side === state.human) !== (selected.size > 0);
    for (const o of state.units) {
      if (!visibleToMe(o)) continue;
      const p = unitScreen(o), dx = Math.abs(p.x - x), dy = Math.abs(p.y - y);
      if (dx <= tol && dy <= Math.max(7, s.h / 2 + 3)) { const d = dx + dy - (favoured(o) ? 2 : 0); if (d <= bd) { bd = d; best = o; } }
    }
    return best;
  }
  function cityAt(x, y) {
    let best = -1, bd = Math.max(9, cam.z * 0.35);
    CITIES.forEach((c, i) => { const p = toScreen(c.u, c.v), d = Math.hypot(p.x - x, p.y - y); if (d < bd && known(c)) { bd = d; best = i; } });
    return best;
  }
  const known = p => !state || Sim.exploredAt(state, state.human, p.u, p.v);
  function wellAt(x, y) {
    let best = -1, bd = Math.max(9, cam.z * 0.35);
    state.wells.forEach((w, i) => { const q = WELLS[i], p = toScreen(q.u, q.v), d = Math.hypot(p.x - x, p.y - y); if (d < bd && known(q)) { bd = d; best = i; } });
    return best;
  }
  /* la ville ou le puits sous le pointeur */
  function siteAt(x, y) {
    const ci = cityAt(x, y);
    if (ci >= 0) return { kind: 'city', i: ci, u: CITIES[ci].u, v: CITIES[ci].v, owner: state.cities[ci].owner };
    const wi = wellAt(x, y);
    if (wi >= 0) return { kind: 'well', i: wi, u: WELLS[wi].u, v: WELLS[wi].v, owner: state.wells[wi].owner };
    return null;
  }
  function order(u, v, label) {
    const res = Sim.exec(state, { type: 'move', side: state.human, ids: [...selected], u, v });
    if (res.ok) {
      effects.push({ k: 'mark', u, v, t: 0, d: 0.7 }); Sound.play(state.units.some(o => selected.has(o.id) && Sim.isAir(o)) ? 'jet' : 'order');
      say(res.count < selected.size ? 'Ordre transmis à ' + res.count + ' unité(s) sur ' + selected.size : label || 'Ordre transmis', 'ok', 3); selected.clear();
    } else { Sound.play('error'); say(res.msg, 'alert', 4); }
  }
  const nameOf = o => (Sprites.kindOf(o) === 'trans' ? 'convoi' : TYPES[o.type].name.toLowerCase());
  const ENEMY = { inf: 'ennemie', cav: 'ennemie', tank: 'ennemis', fig: 'ennemis', bom: 'ennemis', drn: 'ennemis' };
  const foeName = o => nameOf(o) + ' ' + (ENEMY[Sprites.kindOf(o)] || 'ennemi');
  /* l'ennemi visé sous le pointeur ; une ville plus proche du pointeur garde la priorité */
  function enemyAt(x, y) {
    const o = unitAt(x, y);
    if (!o || o.side === state.human) return null;
    const site = siteAt(x, y);
    if (site) {
      const c = toScreen(site.u, site.v), p = unitScreen(o);
      if (Math.hypot(c.x - x, c.y - y) + 2 < Math.hypot(p.x - x, p.y - y)) return null;
    }
    return o;
  }
  function attack(target) {
    const res = Sim.exec(state, { type: 'attack', side: state.human, ids: [...selected], target: target.id });
    if (res.ok) { effects.push({ k: 'mark', attack: true, u: target.u, v: target.v, t: 0, d: 0.9 }); Sound.play(state.units.some(o => selected.has(o.id) && Sim.isAir(o)) ? 'jet' : 'order'); say('À l’attaque ! Cible : ' + foeName(target), 'ok', 3); selected.clear(); }
    else { Sound.play('error'); say(res.msg, 'alert', 4); }
  }
  /* un ordre donné à la sélection : attaquer l'ennemi visé, sinon se rendre au point */
  function command(x, y) {
    const foe = enemyAt(x, y);
    if (foe) return attack(foe);
    const site = siteAt(x, y), w = toWorld(x, y);
    if (!site) return order(w.u, w.v);
    const planes = state.units.filter(o => selected.has(o.id)).every(Sim.isAir);
    order(site.u, site.v, planes ? null : site.owner === state.human ? 'En route vers ' + siteName(site) : 'Objectif désigné : ' + siteName(site));
  }
  /* missile, satellite, aide : la cible se désigne sur la carte */
  function aimClick(x, y) {
    const me = state.human, w = toWorld(x, y), site = siteAt(x, y), p = site || w;
    let res;
    if (aim.k === 'nuke') {
      const at = aim.at && toScreen(aim.at.u, aim.at.v);
      if (!at || Math.hypot(at.x - x, at.y - y) > Math.max(14, NUKE_RADIUS * cam.z)) { aim.at = { u: p.u, v: p.v }; Sound.play('error'); return; }
      res = Sim.exec(state, { type: 'nuke', side: me, u: aim.at.u, v: aim.at.v });
      if (res.ok) aim = null;
    } else if (aim.k === 'scan') {
      res = Sim.exec(state, { type: 'scan', side: me, u: p.u, v: p.v });
      if (res.ok) { aim = null; fogAt = -1e9; say('Satellite en position', 'ok', 3); Sound.play('scan'); }
    } else {
      const ci = cityAt(x, y);
      res = ci < 0 ? { ok: false, msg: 'Cliquez sur une ville neutre.' } : Sim.exec(state, { type: 'aid', side: me, city: ci });
      if (res.ok && state.cities[ci].owner !== me) { say('Aide envoyée à ' + CITIES[ci].n + ' : influence ' + res.influence + ' %', 'ok', 4); Sound.play('cash'); }
    }
    if (!res.ok) { say(res.msg, 'alert', 4); Sound.play('error'); }
    handleEvents(); buttons();
  }
  function leftClick(x, y, shift) {
    if (aim) return aimClick(x, y);
    if (placing) {
      const ci = cityAt(x, y);
      const res = ci < 0 ? { ok: false, msg: 'L’unité doit être placée dans une ville alliée.' } : Sim.exec(state, { type: 'buy', side: state.human, unit: placing, city: ci });
      if (res.ok) { say(TYPES[placing].name + ' : en cours de mobilisation à ' + CITIES[ci].n, 'ok'); Sound.play('order'); if (!shift) placing = null; }
      else { say(res.msg, 'alert'); Sound.play('error'); }
      buttons(); return;
    }
    const o = unitAt(x, y), site = siteAt(x, y);
    if (o && o.side === state.human) {
      if (selected.size && !shift && !selected.has(o.id)) {
        const chosen = state.units.filter(u => selected.has(u.id));
        /* clic au cœur d'une ville occupée par les nôtres : c'est la ville qu'on vise */
        const c = site && toScreen(site.u, site.v);
        if (site && !Sim.isAir(o) && Sim.dist(o.u, o.v, site.u, site.v) < 0.45 && Math.hypot(c.x - x, c.y - y) <= citySize() / 2 + 2) { command(x, y); buttons(); return; }
        if (o.type === 'car' && chosen.every(Sim.isAir)) { order(o.u, o.v, 'Les avions rejoignent le porte-avions'); buttons(); return; }
      }
      if (shift) { if (selected.has(o.id)) selected.delete(o.id); else selected.add(o.id); }
      else if (selected.size === 1 && selected.has(o.id)) selected.clear();
      else { selected.clear(); selected.add(o.id); }
      pickedCity = pickedWell = null; message = null; Sound.play('select');
    } else if (selected.size) command(x, y);
    else {
      pickedCity = site && site.kind === 'city' ? site.i : null;
      pickedWell = site && site.kind === 'well' ? site.i : null;
      if (site) Sound.play('click');
    }
    buttons();
  }

  /* ---------- souris, trackpad, clavier ---------- */
  let drag = null;
  const pos = e => { const r = view.getBoundingClientRect(); return { x: (e.clientX - r.left) * view.width / r.width, y: (e.clientY - r.top) * view.height / r.height }; };
  view.addEventListener('pointerdown', e => {
    const p = pos(e);
    drag = { x: p.x, y: p.y, u: cam.u, v: cam.v, moved: false, button: e.button, box: e.shiftKey && e.button === 0, cx: p.x, cy: p.y };
    view.setPointerCapture(e.pointerId);
  });
  view.addEventListener('pointermove', e => {
    const p = pos(e); hover = p;
    if (!drag) return;
    drag.cx = p.x; drag.cy = p.y;
    if (Math.hypot(p.x - drag.x, p.y - drag.y) > 6) drag.moved = true;
    if (drag.moved && !drag.box) { cam.u = drag.u - (p.x - drag.x) / cam.z; cam.v = drag.v - (p.y - drag.y) / cam.z; clampCam(); }
  });
  view.addEventListener('pointerup', e => {
    if (!drag || !state) { drag = null; return; }
    const d = drag, p = pos(e); drag = null;
    if (overlayOpen()) return;
    if (d.button === 2 || (d.button === 0 && e.ctrlKey)) {
      if (!d.moved) {
        if (placing || aim) { placing = null; aim = null; }
        else if (selected.size) command(p.x, p.y);
        buttons();
      }
    } else if (d.button === 0) {
      if (d.box && d.moved) {
        const x0 = Math.min(d.x, p.x), x1 = Math.max(d.x, p.x), y0 = Math.min(d.y, p.y), y1 = Math.max(d.y, p.y);
        for (const o of state.units) { if (o.side !== state.human) continue; const s = unitScreen(o); if (s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) selected.add(o.id); }
        if (selected.size) Sound.play('select');
        buttons();
      } else if (!d.moved) leftClick(p.x, p.y, e.shiftKey);
    }
  });
  view.addEventListener('pointerleave', () => (hover = null));
  view.addEventListener('contextmenu', e => e.preventDefault());
  view.addEventListener('wheel', e => {
    e.preventDefault();
    const p = pos(e);
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) { cam.u += e.deltaX / cam.z; clampCam(); return; }
    const delta = e.deltaY * (e.deltaMode === 1 ? 24 : 1);
    zoomAt(Math.exp(-Math.max(-120, Math.min(120, delta)) * (e.ctrlKey ? 0.012 : 0.0022)), p.x, p.y);
  }, { passive: false });
  let gestureZ = 1;   // pincement sur Safari
  view.addEventListener('gesturestart', e => { e.preventDefault(); gestureZ = cam.z; });
  view.addEventListener('gesturechange', e => { e.preventDefault(); const p = pos(e); zoomAt(gestureZ * e.scale / cam.z, p.x, p.y); });

  $('status').addEventListener('click', () => { if (lastAlert && $('status').className === 'alert') centerOn(lastAlert.u, lastAlert.v, Math.max(cam.z, 24)); });

  const miniGo = e => {
    const r = mini.getBoundingClientRect();
    centerOn((e.clientX - r.left) / r.width * WU, (e.clientY - r.top) / r.height * HV);
  };
  mini.addEventListener('pointerdown', e => { miniGo(e); mini.setPointerCapture(e.pointerId); });
  mini.addEventListener('pointermove', e => { if (e.buttons) miniGo(e); });

  function togglePause() { paused = !paused; message = null; Sound.play('click'); buttons(); }
  function setSpeed(s) { speed = s; paused = false; message = null; Sound.play('click'); buttons(); }
  function toggleAim(k) {
    const f = sc(), me = state.human;
    if (!(k === 'nuke' ? f.nukes : k === 'scan' ? f.sat : f.aid)) return;
    if (aim && aim.k === k) aim = null;
    else if (k === 'nuke' && !state.missiles[me]) { say('Aucun missile : achetez-en un (touche A)', 'alert'); Sound.play('error'); return; }
    else if (k === 'scan' && !state.sats[me]) { say('Aucun satellite : achetez-en un (touche A)', 'alert'); Sound.play('error'); return; }
    else if (k === 'scan' && state.satWait[me] > state.time) { say('Satellites hors de position : encore ' + Math.ceil(state.satWait[me] - state.time) + ' s de jeu', 'alert'); Sound.play('error'); return; }
    else aim = { k };
    selected.clear(); placing = null; message = null; Sound.play('click'); buttons();
  }
  const actions = {
    pause: togglePause,
    speed: () => setSpeed(speed % 4 + 1),
    buy: () => { if (visible('shop')) closeOverlays(); else { aim = null; fillShop(); show('shop'); } Sound.play('click'); },
    nuke: () => toggleAim('nuke'),
    scan: () => toggleAim('scan'),
    aid: () => toggleAim('aid'),
    cover: () => {
      const res = Sim.exec(state, { type: 'cover', side: state.human, ids: [...selected] });
      say(res.ok ? (res.on ? 'Couverture aérienne : les chasseurs intercepteront seuls' : 'Couverture aérienne levée') : res.msg, res.ok ? 'ok' : 'alert', 4);
      Sound.play(res.ok ? 'order' : 'error'); buttons();
    },
    stop: () => { if (selected.size) { Sim.exec(state, { type: 'stop', side: state.human, ids: [...selected] }); say('Halte !', 'ok', 1.5); Sound.play('order'); selected.clear(); buttons(); } },
    dest: () => { showDest = !showDest; Sound.play('click'); buttons(); },
    control: () => { showControl = !showControl; Sound.play('click'); buttons(); },
    relief: () => { reliefOnly = !reliefOnly; selected.clear(); Sound.play('click'); buttons(); },
    sound: () => { Sound.toggle(); Sound.play('click'); buttons(); },
    menu: () => { show('pause-menu'); Sound.play('click'); }
  };
  function buttons() {
    $('b-pause').innerHTML = paused ? '▶ Reprendre' : '❚ Pause';
    $('b-pause').classList.toggle('on', paused);
    $('b-speed').textContent = 'Vitesse ' + speed + ' / 4';
    $('b-dest').classList.toggle('on', showDest);
    $('b-control').classList.toggle('on', showControl);
    $('b-relief').classList.toggle('on', reliefOnly);
    $('b-sound').textContent = Sound.muted ? 'Son : non' : 'Son : oui';
    $('b-stop').disabled = !selected.size;
    if (state) featureButtons();
    view.style.cursor = selected.size || placing || aim ? 'crosshair' : 'default';
    refreshStatus();
  }
  function featureButtons() {
    const f = sc(), me = state.human;
    const set = (id, shown, label, key, active) => {
      const b = $(id); b.classList.toggle('hidden', !shown); b.classList.toggle('on', !!active);
      const html = label + ' <small>touche ' + key + '</small>'; if (b.innerHTML !== html) b.innerHTML = html;
    };
    set('b-cover', f.air, 'Couverture', 'V', false);
    $('b-cover').disabled = !state.units.some(o => selected.has(o.id) && o.type === 'fig');
    set('b-nuke', f.nukes, 'Missile ×' + state.missiles[me], 'N', aim && aim.k === 'nuke');
    set('b-scan', f.sat, 'Satellite ×' + state.sats[me], 'T', aim && aim.k === 'scan');
    set('b-aid', f.aid, 'Aide', 'E', aim && aim.k === 'aid');
  }
  for (const b of document.querySelectorAll('[data-action]')) b.addEventListener('click', () => { actions[b.dataset.action](); b.blur(); });

  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (visible('title')) { endTitle(); return; }
    if (!state || $('game').classList.contains('hidden')) return;
    if (e.key === 'Escape') {
      if (overlayOpen()) { if (!visible('end') && !visible('main-menu') && !visible('setup')) closeOverlays(); }
      else if (placing || aim) { placing = null; aim = null; }
      else if (selected.size || pickedCity !== null || pickedWell !== null) { selected.clear(); pickedCity = pickedWell = null; }
      else actions.menu();
      buttons(); return;
    }
    if (overlayOpen()) { if (e.key.toLowerCase() === 'b' && visible('shop')) closeOverlays(); return; }
    const k = e.key.toLowerCase(), step = 60 / cam.z;
    if (e.code === 'Space') { e.preventDefault(); togglePause(); }
    else if (e.code === 'Digit1' || e.code === 'Numpad1') setSpeed(1);
    else if (e.code === 'Digit2' || e.code === 'Numpad2') setSpeed(2);
    else if (e.code === 'Digit3' || e.code === 'Numpad3') setSpeed(3);
    else if (e.code === 'Digit4' || e.code === 'Numpad4') setSpeed(4);
    else if (k === 'a') actions.buy();
    else if (k === 'n') actions.nuke();
    else if (k === 't') actions.scan();
    else if (k === 'e') actions.aid();
    else if (k === 'v') actions.cover();
    else if (k === 's') actions.stop();
    else if (k === 'd') actions.dest();
    else if (k === 'c') actions.control();
    else if (k === 'r') actions.relief();
    else if (k === 'm') actions.sound();
    else if (k === 'g' && lastAlert) centerOn(lastAlert.u, lastAlert.v, Math.max(cam.z, 24));
    else if (k === '+' || k === '=') zoomAt(1.3);
    else if (k === '-') zoomAt(1 / 1.3);
    else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      if (e.key === 'ArrowLeft') cam.u -= step; if (e.key === 'ArrowRight') cam.u += step;
      if (e.key === 'ArrowUp') cam.v -= step; if (e.key === 'ArrowDown') cam.v += step;
      clampCam();
    }
  });

  /* ---------- brouillard (Terre inconnue) ---------- */
  const fog = Sprites.makeCanvas(Sim.FW, Sim.FH);
  let fogAt = -1e9;
  function updateFog(now) {
    if (now - fogAt < 500) return;
    fogAt = now;
    const ctx = fog.getContext('2d'), img = ctx.createImageData(Sim.FW, Sim.FH), seen = state.explored[state.human];
    for (let k = 0; k < seen.length; k++) img.data[k * 4 + 3] = seen[k] ? 0 : 255;
    ctx.putImageData(img, 0, 0);
  }
  /* cercle géographique : élargi sur la carte aux hautes latitudes */
  function ring(ctx, p, v, radius, color, dash = [4, 4], width = 1.5) {
    const ry = radius * cam.z, rx = ry / Math.max(0.3, Math.cos(Sim.latOfV(v) * Math.PI / 180));
    ctx.setLineDash(dash); ctx.beginPath(); ctx.ellipse(p.x, p.y, rx, ry, 0, 0, 7);
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = width + 2; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); ctx.setLineDash([]);
  }
  function brackets(ctx, p, r, color) {
    for (const [col, w] of [['#000', 4], [color, 2]]) {
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ctx.moveTo(p.x + sx * r, p.y + sy * (r - 6)); ctx.lineTo(p.x + sx * r, p.y + sy * r); ctx.lineTo(p.x + sx * (r - 6), p.y + sy * r); }
      ctx.stroke();
    }
  }
  const inView = (p, m = 80) => p.x > -m && p.y > -m && p.x < view.width + m && p.y < view.height + m;
  const allSites = () => CITIES.map((c, i) => ({ kind: 'city', i, u: c.u, v: c.v, owner: state.cities[i].owner }))
    .concat(state.wells.map((w, i) => ({ kind: 'well', i, u: WELLS[i].u, v: WELLS[i].v, owner: w.owner })));

  /* ---------- dessin de la carte ---------- */
  function drawMap(now) {
    const w = view.width, h = view.height;
    if (showControl && state && Render.updateControl(state)) baseDirty = true;
    let dx = 0, dy = 0, need = baseDirty || !baseCam || baseCam.control !== showControl;
    if (!need) {
      dx = Sim.wrapDx(baseCam.u - cam.u) * cam.z; dy = (baseCam.v - cam.v) * cam.z;
      if (baseCam.z !== cam.z) need = now - lastBase > 70;
      else need = Math.abs(dx) > 190 || Math.abs(dy) > 140;
    }
    if (need) {
      baseCam = { u: cam.u, v: cam.v, z: cam.z, control: showControl };
      Render.renderBase(bctx, baseCam, base.width, base.height);
      if (showControl && state) Render.drawControl(bctx, baseCam, base.width, base.height);
      baseDirty = false; lastBase = now; dx = dy = 0;
    }
    vctx.fillStyle = Sprites.SEA; vctx.fillRect(0, 0, w, h);
    dx = Sim.wrapDx(baseCam.u - cam.u) * cam.z; dy = (baseCam.v - cam.v) * cam.z;
    const f = cam.z / baseCam.z;
    vctx.imageSmoothingEnabled = false;
    vctx.drawImage(base, Math.round(w / 2 + dx - base.width * f / 2), Math.round(h / 2 + dy - base.height * f / 2), base.width * f, base.height * f);
    if (!state) return;
    const me = state.human, blink = Math.floor(now / 260) % 2, cs = citySize(), s = unitSize();
    if (state.explored) {
      updateFog(now); vctx.imageSmoothingEnabled = false;
      const left = cam.u - w / 2 / cam.z;
      for (let off = Math.floor(left / WU) * WU; off < left + w / cam.z; off += WU) vctx.drawImage(fog, (off - left) * cam.z, h / 2 - cam.v * cam.z, WU * cam.z, Sim.FH * cam.z);
    }
    const mineSelected = state.units.filter(o => selected.has(o.id));

    /* cercles de prise : visibles dès qu'une troupe est sélectionnée */
    if (cam.z > 9 && mineSelected.some(Sim.isLandUnit)) for (const site of allSites()) {
      if (site.owner === me || !known(site)) continue;
      const p = toScreen(site.u, site.v);
      if (inView(p)) ring(vctx, p, site.v, CAPTURE_RADIUS, site.owner ? '#ffe34d' : 'rgba(255,255,255,0.75)', [4, 4], site.owner ? 1.8 : 1);
    }
    /* rayon d'action des avions sélectionnés */
    if (!reliefOnly) for (const o of mineSelected) {
      if (!Sim.isAir(o)) continue;
      const home = Sim.basePos(state, o);
      if (home) ring(vctx, toScreen(home.u, home.v), home.v, TYPES[o.type].radius, '#ffb020', [8, 6], 2);
    }

    /* destinations */
    if (!reliefOnly) for (const o of state.units) {
      if (o.side !== me || o.chase || !(showDest || selected.has(o.id))) continue;
      let route = o.path;
      if (Sim.isAir(o)) {
        if (o.mode === 'ground' || o.mode === 'station') continue;
        const goal = o.mode === 'out' ? o.goal : Sim.basePos(state, o);
        route = goal ? [goal] : [];
      }
      if (!route.length) continue;
      const here = unitScreen(o);
      let p = toScreen(o.u, o.v), u = o.u, v = o.v;
      vctx.beginPath(); vctx.moveTo(here.x, here.y);
      for (const wp of route) { p = { x: p.x + Sim.wrapDx(wp.u - u) * cam.z, y: p.y + (wp.v - v) * cam.z }; u = wp.u; v = wp.v; vctx.lineTo(p.x, p.y); }
      vctx.setLineDash([]); vctx.strokeStyle = '#000'; vctx.lineWidth = 3; vctx.stroke();
      vctx.setLineDash([6, 4]); vctx.lineDashOffset = -now / 60; vctx.strokeStyle = selected.has(o.id) ? '#fff' : '#9db0ff'; vctx.lineWidth = 1.5; vctx.stroke();
      vctx.setLineDash([]); vctx.fillStyle = '#fff'; vctx.fillRect(p.x - 3, p.y - 3, 6, 6);
    }

    /* poursuites : cadre rouge sur les cibles, trait rouge depuis les assaillants */
    if (!reliefOnly) for (const o of state.units) {
      if (o.side !== me || !o.chase) continue;
      const t = state.units.find(x => x.id === o.chase);
      if (!t || !visibleToMe(t)) continue;
      const a = unitScreen(o), b = unitScreen(t);
      if (showDest || selected.has(o.id)) {
        vctx.beginPath(); vctx.moveTo(a.x, a.y); vctx.lineTo(b.x, b.y);
        vctx.strokeStyle = '#000'; vctx.lineWidth = 3; vctx.stroke();
        vctx.setLineDash([6, 4]); vctx.lineDashOffset = -now / 40; vctx.strokeStyle = '#ff4a3d'; vctx.lineWidth = 1.5; vctx.stroke(); vctx.setLineDash([]);
      }
      brackets(vctx, b, s.w / 2 + 6, '#ff2a1a');
    }

    /* puits de pétrole */
    state.wells.forEach((well, i) => {
      const q = WELLS[i], p = toScreen(q.u, q.v);
      if (!inView(p) || !known(q)) return;
      Sprites.drawWell(vctx, Math.round(p.x), Math.round(p.y), cs, well.owner, well.ruin > state.month);
    });
    /* villes */
    CITIES.forEach((c, i) => {
      const p = toScreen(c.u, c.v);
      if (!inView(p) || !known(c)) return;
      const city = state.cities[i];
      if (placing && city.owner === me && city.ruin <= state.month && (!TYPES[placing].naval || c.p) && (!TYPES[placing].air || Sim.hangarUse(state, { c: i }) < CITY_HANGAR)) {
        vctx.strokeStyle = blink ? '#ffe34d' : '#fff'; vctx.lineWidth = 2; vctx.strokeRect(p.x - cs / 2 - 5, p.y - cs / 2 - 5, cs + 10, cs + 10);
      }
      if (aim && aim.k === 'aid' && city.owner === 0) { vctx.strokeStyle = blink ? '#4cff5a' : '#fff'; vctx.lineWidth = 2; vctx.strokeRect(p.x - cs / 2 - 4, p.y - cs / 2 - 4, cs + 8, cs + 8); }
      Sprites.drawCity(vctx, Math.round(p.x), Math.round(p.y), cs, city.owner, c.c && (cam.z > 6), city.ruin > state.month);
      if (city.owner === 0) [1, 2].forEach(side => {
        if (!city.infl[side]) return;
        const y = p.y + cs / 2 + 1 + (side - 1) * 4;
        vctx.fillStyle = '#000'; vctx.fillRect(p.x - 11, y, 22, 4);
        vctx.fillStyle = Sprites.SIDE_LIGHT[side]; vctx.fillRect(p.x - 10, y + 1, 20 * Math.min(1, city.infl[side] / 100), 2);
      });
      if (c.p && cam.z > 20) { const d = Sim.dockPoint(c), q = toScreen(d.u, d.v); Sprites.text(vctx, '*', q.x, q.y - 7, '#bfe6ff'); }
    });
    /* objectifs désignés : cadre clignotant autour des sites que nos troupes vont prendre */
    if (!reliefOnly) for (const site of allSites()) {
      if (site.owner === me) continue;
      const p = toScreen(site.u, site.v);
      if (!inView(p) || !state.units.some(o => o.side === me && o.dest && !o.chase && Sim.dist(o.dest.u, o.dest.v, site.u, site.v) < 0.35)) continue;
      brackets(vctx, p, cs / 2 + (blink ? 9 : 7), '#ffe34d');
    }
    /* satellites en observation */
    for (const scan of state.scans) {
      if (scan.side !== me) continue;
      const p = toScreen(scan.u, scan.v);
      ring(vctx, p, scan.v, SCAN_RADIUS, '#4cff5a', [2, 6], 1.5);
      Sprites.text(vctx, 'SATELLITE', p.x, p.y - 7, '#4cff5a', 10);
    }

    /* unités : les avions en vol passent au-dessus de tout */
    const layer = o => (Sim.flying(o) ? 3 : Sim.isAir(o) ? 2 : o.side === me ? 1 : 0);
    if (!reliefOnly) for (const o of [...state.units].sort((a, b) => layer(a) - layer(b) || a.v - b.v)) {
      if (!visibleToMe(o)) continue;
      const p = unitScreen(o);
      if (!inView(p, 40)) continue;
      const x = Math.round(p.x - s.w / 2), y = Math.round(p.y - s.h / 2), sel = selected.has(o.id), air = Sim.isAir(o);
      if (Sim.flying(o)) { const d = s.k ? 5 + 4 * s.k : 4; vctx.fillStyle = 'rgba(0,0,0,0.35)'; vctx.fillRect(x + d, y + d, s.w, s.h); }
      if (sel && blink) { vctx.fillStyle = '#fff'; vctx.fillRect(x - 3, y - 3, s.w + 6, s.h + 6); }
      if (!s.k) {
        if (air) {           // un triangle : les avions se distinguent même de loin
          vctx.beginPath(); vctx.moveTo(p.x, y - 2); vctx.lineTo(x + 9, y + 8); vctx.lineTo(x - 2, y + 8); vctx.closePath();
          vctx.fillStyle = Sprites.SIDE[o.side]; vctx.strokeStyle = '#000'; vctx.lineWidth = 2; vctx.stroke(); vctx.fill();
        } else {
          vctx.fillStyle = '#000'; vctx.fillRect(x - 1, y - 1, 9, 9);
          vctx.fillStyle = Sprites.SIDE[o.side]; vctx.fillRect(x, y, 7, 7);
          vctx.fillStyle = '#fff';
          if (o.type === 'car') vctx.fillRect(x + 1, y + 2, 5, 3);
          else if (TYPES[o.type].naval || o.atSea) vctx.fillRect(x + 1, y + 3, 5, 1);
          else if (o.type === 'cav') vctx.fillRect(x + 3, y + 1, 1, 5);
          else if (o.type === 'tank') vctx.fillRect(x + 2, y + 2, 3, 3);
        }
      } else {
        vctx.imageSmoothingEnabled = false;
        vctx.drawImage(Sprites.sprite(Sprites.kindOf(o), o.side), x, y, s.w, s.h);
        vctx.fillStyle = '#000'; vctx.fillRect(x, y + s.h, s.w, 2 + s.k * 2);
        vctx.fillStyle = o.hp > 60 ? '#4cff5a' : o.hp > 30 ? '#ffd83d' : '#ff4a3d';
        vctx.fillRect(x + 1, y + s.h + 1, Math.max(1, (s.w - 2) * o.hp / 100), s.k * 2);
      }
      if (o.healing && o.side === me) {   // croix verte : réparation en cours
        const k = s.k || 1, cx = x + s.w - 1, cy = y - 1;
        if (!s.k) { vctx.fillStyle = '#4cff5a'; vctx.fillRect(x + 8, y - 3, 2, 6); vctx.fillRect(x + 6, y - 1, 6, 2); }
        else if (Math.floor(now / 500) % 3) {
          vctx.fillStyle = '#000'; vctx.fillRect(cx - 4 * k, cy - 4 * k, 8 * k, 8 * k);
          vctx.fillStyle = '#4cff5a'; vctx.fillRect(cx - k, cy - 3 * k, 2 * k, 6 * k); vctx.fillRect(cx - 3 * k, cy - k, 6 * k, 2 * k);
        }
      }
      if (o.eng > 0 && blink) { vctx.strokeStyle = o.flanked ? '#ff8a00' : '#ffe34d'; vctx.lineWidth = 2; vctx.strokeRect(x - 2, y - 2, s.w + 4, s.h + 4); }
      if (sel && !(air && o.mode === 'ground')) ring(vctx, p, o.v, TYPES[o.type].vision, 'rgba(255,255,255,0.45)', [3, 5], 1);
    }

    /* noms des villes et des puits, au-dessus des unités */
    CITIES.forEach(c => {
      if (!(cam.z >= 19 || (cam.z >= 7.5 && c.c)) || !known(c)) return;
      const p = toScreen(c.u, c.v);
      if (!inView(p)) return;
      const below = cam.z >= 38 ? 30 : cam.z >= 15 ? 17 : cs / 2 + 4;
      Sprites.text(vctx, c.n.toUpperCase(), p.x, p.y + below, c.c ? '#ffe34d' : '#fff');
    });
    if (cam.z >= 22) state.wells.forEach((well, i) => {
      const q = WELLS[i], p = toScreen(q.u, q.v);
      if (inView(p) && known(q)) Sprites.text(vctx, 'PUITS ' + q.n.toUpperCase(), p.x, p.y + (cam.z >= 38 ? 30 : 17), '#c8c0a8', 10);
    });

    /* missiles en vol */
    for (const f of state.flights) {
      const a = toScreen(f.su, f.sv), b = { x: a.x + Sim.wrapDx(f.tu - f.su) * cam.z, y: a.y + (f.tv - f.sv) * cam.z };
      const arc = k => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k - Math.sin(Math.PI * k) * Math.min(140, Math.abs(b.x - a.x) * 0.3 + 30) });
      const k = Math.min(1, (f.t + (paused ? 0 : acc)) / f.d);
      vctx.beginPath(); vctx.moveTo(a.x, a.y); for (let q = 0.04; q < k; q += 0.04) { const p = arc(q); vctx.lineTo(p.x, p.y); }
      const head = arc(k); vctx.lineTo(head.x, head.y);
      vctx.strokeStyle = '#000'; vctx.lineWidth = 4; vctx.stroke(); vctx.strokeStyle = '#eee'; vctx.lineWidth = 2; vctx.stroke();
      vctx.fillStyle = blink ? '#fff6a0' : '#ff3a20'; vctx.fillRect(head.x - 4, head.y - 4, 8, 8);
      ring(vctx, b, f.tv, NUKE_RADIUS, blink ? '#ff2a1a' : '#ffb020', [5, 4], 2);
    }
    /* visée */
    if (aim && aim.k !== 'aid') {
      const at = aim.at || (hover && toWorld(hover.x, hover.y));
      if (at) {
        const p = toScreen(at.u, at.v);
        ring(vctx, p, at.v, aim.k === 'nuke' ? NUKE_RADIUS : SCAN_RADIUS, aim.k === 'nuke' ? '#ff2a1a' : '#4cff5a', [5, 4], 2);
        brackets(vctx, p, 10, aim.k === 'nuke' ? '#ff2a1a' : '#4cff5a');
      }
    }

    for (const e of effects) Sprites.drawEffect(vctx, e, toScreen(e.u, e.v), cam.z);
    if (drag && drag.box && drag.moved) {
      vctx.strokeStyle = '#fff'; vctx.lineWidth = 1; vctx.setLineDash([4, 3]);
      vctx.strokeRect(drag.x, drag.y, drag.cx - drag.x, drag.cy - drag.y); vctx.setLineDash([]);
    }
    if (paused && running) Sprites.text(vctx, '❚ PAUSE', w / 2, 10, '#ffe34d', 20);
  }

  /* ---------- panneaux ---------- */
  function drawMini() {
    const w = mini.width, h = mini.height, kx = w / WU, ky = h / HV;
    mctx.fillStyle = Sprites.SEA; mctx.fillRect(0, 0, w, h);
    mctx.setTransform(kx, 0, 0, ky, 0, 0);
    const land = new Path2D(); for (const s of Render.landLo) if (s.x1 - s.x0 > 0.8) land.addPath(s.path);
    mctx.fillStyle = '#5e9c52'; mctx.fill(land, 'evenodd');
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    if (state.explored) { mctx.imageSmoothingEnabled = false; mctx.drawImage(fog, 0, 0, w, Sim.FH * ky); }
    CITIES.forEach((c, i) => { if (!known(c)) return; const o = state.cities[i].owner, s = c.c ? 5 : 3; mctx.fillStyle = Sprites.SIDE[o]; mctx.fillRect(c.u * kx - s / 2, c.v * ky - s / 2, s, s); });
    state.wells.forEach((well, i) => { const q = WELLS[i]; if (!known(q)) return; mctx.fillStyle = '#000'; mctx.fillRect(q.u * kx - 2, q.v * ky - 2, 5, 5); mctx.fillStyle = Sprites.SIDE[well.owner]; mctx.fillRect(q.u * kx - 1, q.v * ky - 1, 3, 3); });
    for (const o of state.units) if (visibleToMe(o)) { mctx.fillStyle = Sim.flying(o) ? '#fff' : Sprites.SIDE_LIGHT[o.side]; mctx.fillRect(o.u * kx - 1, o.v * ky - 1, 2, 2); }
    for (const f of state.flights) { const k = f.t / f.d; mctx.fillStyle = Math.floor(performance.now() / 250) % 2 ? '#fff' : '#ff2a1a'; mctx.fillRect(Sim.wrapU(f.su + Sim.wrapDx(f.tu - f.su) * k) * kx - 3, (f.sv + (f.tv - f.sv) * k) * ky - 3, 6, 6); mctx.fillRect(f.tu * kx - 1, f.tv * ky - 1, 3, 3); }
    const vw = view.width / cam.z * kx, vh = view.height / cam.z * ky;
    mctx.strokeStyle = '#fff'; mctx.lineWidth = 1;
    for (const off of [-w, 0, w]) mctx.strokeRect(Math.round(cam.u * kx - vw / 2 + off) + 0.5, Math.round(cam.v * ky - vh / 2) + 0.5, Math.round(vw), Math.round(vh));
  }
  const baseName = o => { const b = Sim.basePos(state, o); return !b ? '–' : o.base.c !== undefined ? b.n : 'porte-avions'; };
  function statusOf(o) {
    if (Sim.isAir(o)) {
      if (o.mode === 'ground') {
        if (o.healing) return '<span class="heal">Au sol, en réparation</span>';
        if (state.short[o.side]) return '<span class="warn">Cloué : sans pétrole</span>';
        return o.rest > state.time ? 'Ravitaillement' : 'Prêt à décoller';
      }
      return { out: o.chase ? 'Interception' : 'En mission', station: 'Frappe en cours', back: 'Retour à la base', ferry: 'Change de base' }[o.mode];
    }
    if (o.chase) return o.eng > 0 ? 'Attaque sa cible' : 'Poursuit sa cible';
    if (o.healing) return '<span class="heal">En réparation</span>';
    if (o.delay > 0) return o.atSea && !TYPES[o.type].naval ? 'Embarquement' : 'En préparation';
    if (o.eng > 0) return o.flanked ? 'Pris de flanc !' : (TYPES[o.type].naval || o.atSea ? 'Au combat' : 'Cloué au sol');
    if (o.atSea && !TYPES[o.type].naval) return 'En convoi maritime';
    if (TYPES[o.type].oil && state.short[o.side]) return '<span class="warn">Ralenti : sans pétrole</span>';
    if (o.path.length) return 'En mouvement';
    return 'En position';
  }
  const ruinText = site => '<span class="warn">En ruines (' + (site.ruin - state.month) + ' mois)</span>';
  function drawCard() {
    const lines = $('card-lines'), me = state.human;
    const first = state.units.find(o => selected.has(o.id));
    const over = hover && !first && pickedCity === null && pickedWell === null ? unitAt(hover.x, hover.y) : null;
    const o = first || over;
    cctx.imageSmoothingEnabled = false;
    cctx.fillStyle = '#06130b'; cctx.fillRect(0, 0, card.width, card.height);
    let html = '', ratio = null;
    if (o) {
      const t = Sim.terrainAt(o.u, o.v), kind = Sprites.kindOf(o);
      cctx.fillStyle = Sim.isAir(o) ? '#31507a' : o.atSea ? Sprites.SEA : Sprites.TCOL[t]; cctx.fillRect(0, 0, card.width, card.height);
      cctx.drawImage(Sprites.sprite(kind, o.side), 14, 8, 80, 64);
      ratio = o.hp;
      const where = Sim.isAir(o) ? (o.side === me ? 'Base : ' + baseName(o) + (o.type === 'fig' ? '<br>Couverture : ' + (o.cover ? 'oui' : 'non') : '') : Sim.regionName(o.u, o.v))
        : o.atSea ? Sim.regionName(o.u, o.v) : TERRAIN_NAMES[t];
      const wing = o.type === 'car' && o.side === me ? '<br>Avions à bord : ' + Sim.hangarUse(state, { s: o.id }) + '/' + TYPES.car.hangar : '';
      html = '<b class="s' + o.side + '">' + (kind === 'trans' ? 'Convoi' : TYPES[o.type].name) + '</b>' +
        (selected.size > 1 ? '<br>+ ' + (selected.size - 1) + ' autres unités' : '') +
        '<br>' + (o.side === me ? statusOf(o) : 'Ennemi repéré') +
        '<br>Force : ' + Math.ceil(o.hp) + ' %<br>' + where + wing;
    } else if (pickedCity !== null) {
      const c = CITIES[pickedCity], city = state.cities[pickedCity];
      cctx.fillStyle = Sprites.TCOL[1]; cctx.fillRect(0, 0, card.width, card.height);
      Sprites.drawCity(cctx, 54, 44, 36, city.owner, false, city.ruin > state.month);
      if (c.c) Sprites.text(cctx, '★', 54, 6, '#ffe34d', 20);
      html = '<b class="s' + city.owner + '">' + c.n + '</b><br>' + c.k + '<br>' + (c.c ? 'Capitale' : 'Ville') + (c.p ? ' – port' : '') +
        '<br>' + (city.ruin > state.month ? ruinText(city) : 'Revenu : ' + c.i + ' / mois') + '<br>' + sc().sides[city.owner];
      if (sc().air && city.owner === me) html += '<br>Avions basés : ' + Sim.hangarUse(state, { c: pickedCity }) + '/' + CITY_HANGAR;
      if (sc().aid && city.owner === 0 && (city.infl[1] || city.infl[2])) html += '<br>Influence : <span class="s' + me + '">' + Math.min(100, city.infl[me]) + ' %</span> / <span class="s' + (3 - me) + '">' + Math.min(100, city.infl[3 - me]) + ' %</span>';
    } else if (pickedWell !== null) {
      const q = WELLS[pickedWell], well = state.wells[pickedWell];
      cctx.fillStyle = Sprites.TCOL[3]; cctx.fillRect(0, 0, card.width, card.height);
      Sprites.drawWell(cctx, 54, 42, 50, well.owner, well.ruin > state.month);
      html = '<b class="s' + well.owner + '">Puits de ' + q.n + '</b><br>' + (well.ruin > state.month ? ruinText(well) : 'Pétrole : ' + q.q + ' / mois') + '<br>' + sc().sides[well.owner];
    } else {
      Sprites.text(cctx, sc().year ? String(sc().year) : '????', 54, 28, '#4cff5a', 30);
      html = sc().title + '<br><span class="dim">Cliquez sur une unité ou une ville.</span>';
    }
    if (ratio !== null) {
      cctx.fillStyle = '#000'; cctx.fillRect(8, 74, 92, 7);
      cctx.fillStyle = ratio > 60 ? '#4cff5a' : ratio > 30 ? '#ffd83d' : '#ff4a3d'; cctx.fillRect(9, 75, 90 * ratio / 100, 5);
    }
    if (lines.innerHTML !== html) lines.innerHTML = html;
  }
  function drawHover() {
    let html = '<span class="dim">Survolez la carte.</span>';
    if (hover) {
      const w = toWorld(hover.x, hover.y), t = Sim.terrainAt(w.u, w.v), site = siteAt(hover.x, hover.y);
      if (site) {
        if (site.kind === 'city') { const c = CITIES[site.i]; html = '<b class="s' + site.owner + '">' + c.n + '</b><br>' + c.k + ' – revenu ' + c.i; }
        else { const q = WELLS[site.i]; html = '<b class="s' + site.owner + '">Puits de ' + q.n + '</b><br>Pétrole ' + q.q + ' par mois'; }
        if (site.owner && site.owner !== state.human) {
          const guard = state.units.filter(o => o.side === site.owner && Sim.isLandUnit(o) && !o.atSea && visibleToMe(o) && Sim.dist(o.u, o.v, site.u, site.v) <= CAPTURE_RADIUS).length;
          html += '<br>' + (guard ? 'Défenseurs repérés : ' + guard : '<span class="heal">Aucun défenseur repéré</span>');
        }
      } else if (!known(w)) html = '<b>Région inconnue</b><br><span class="dim">Envoyez des éclaireurs.</span>';
      else {
        const note = t === 3 || t === 5 || t === 7 || t === 6 ? 'usure des troupes' : t === 4 ? 'lent, bonne défense' : t === 2 ? 'abri' : '';
        html = '<b>' + TERRAIN_NAMES[t] + '</b><br>' + Sim.regionName(w.u, w.v) + (note ? '<br><span class="dim">' + note + '</span>' : '');
      }
    }
    if ($('hover').innerHTML !== html) $('hover').innerHTML = html;
  }
  function drawFinance() {
    const me = state.human, f = sc(), put = (id, html) => { if ($(id).innerHTML !== html) $(id).innerHTML = html; };
    $('money').textContent = state.money[me];
    $('income').textContent = '+' + Sim.income(state, me);
    $('oil-line').classList.toggle('hidden', !f.oil);
    if (f.oil) {
      const b = Sim.oilBalance(state, me), net = b.prod - b.use;
      put('oil', (state.short[me] ? '<span class="warn">Pénurie</span> ' : state.oil[me] + ' ') + '<span class="' + (net < 0 ? 'warn' : 'heal') + '">(' + (net > 0 ? '+' : '') + net + ')</span>');
    }
    $('arsenal-line').classList.toggle('hidden', !(f.nukes || f.sat));
    put('arsenal', [f.nukes ? state.missiles[me] + ' missile(s)' : '', f.sat ? state.sats[me] + ' sat.' : ''].filter(Boolean).join(' – '));
    $('next').style.width = (100 - (state.nextIncome - state.time) / MONTH * 100) + '%';
    const n = [0, 1, 2].map(s => state.cities.filter((c, i) => c.owner === s && known(CITIES[i])).length);
    $('r1').style.flexGrow = n[1]; $('r0').style.flexGrow = n[0]; $('r2').style.flexGrow = n[2];
    put('count', '<span class="s1">Bleu ' + n[1] + '</span><span class="dim">Neutres ' + n[0] + '</span><span class="s2">Rouge ' + n[2] + '</span>');
    const caps = side => CITIES.map((c, i) => (c.c && c.s === side ? (known(c) ? '<span class="s' + state.cities[i].owner + '" title="' + c.n + '">★</span>' : '<span class="dim">?</span>') : '')).join('');
    put('caps', 'Nos capitales ' + caps(me) + '<br>Cibles ' + caps(3 - me));
    const m = f.month + state.month;
    $('date').textContent = f.year ? MONTHS[m % 12] + ' ' + (f.year + Math.floor(m / 12)) : 'Mois ' + (state.month + 1);
    featureButtons();
  }

  /* ---------- achats ---------- */
  function fillShop() {
    const me = state.human, body = $('shop-rows'), f = sc();
    body.innerHTML = '';
    document.querySelector('#shop .oilcol').classList.toggle('hidden', !f.oil);
    const row = (key, name, ours, spotted, cost, oil, label, action) => {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td></td><td>' + name + '</td><td>' + ours + '</td><td>' + spotted + '</td><td>' + cost + '</td>' + (f.oil ? '<td>' + oil + '</td>' : '') + '<td></td>';
      if (TYPES[key]) {
        const icon = document.createElement('canvas'); icon.width = 30; icon.height = 24;
        const x = icon.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(Sprites.sprite(key, me), 0, 0, 30, 24);
        tr.cells[0].appendChild(icon);
      } else tr.cells[0].textContent = key === 'missile' ? '▲' : '◆';
      const b = document.createElement('button'); b.textContent = label; b.disabled = state.money[me] < cost; b.dataset.buy = key;
      b.onclick = action; tr.cells[tr.cells.length - 1].appendChild(b); body.appendChild(tr);
    };
    for (const key of f.units) {
      const t = TYPES[key];
      row(key, t.name, state.units.filter(o => o.side === me && o.type === key).length,
        state.units.filter(o => o.side !== me && o.type === key && state.visible[me][o.id]).length, t.cost, t.oil || '–', 'Placer',
        () => { placing = key; selected.clear(); aim = null; message = null; closeOverlays(); Sound.play('select'); buttons(); });
    }
    for (const key of ['missile', 'sat']) {
      if (!(key === 'missile' ? f.nukes : f.sat)) continue;
      row(key, SPECIALS[key].name, (key === 'missile' ? state.missiles : state.sats)[me], '–', SPECIALS[key].cost, '–', 'Acheter', () => {
        const res = Sim.exec(state, { type: 'buy', side: me, unit: key });
        if (res.ok) Sound.play('cash'); else { Sound.play('error'); say(res.msg, 'alert'); }
        fillShop(); buttons();
      });
    }
    $('shop-money').textContent = state.money[me];
  }

  /* ---------- fenêtres ---------- */
  const OVERLAYS = ['title', 'main-menu', 'setup', 'help', 'shop', 'pause-menu', 'resign', 'end'];
  const visible = id => !$(id).classList.contains('hidden');
  const overlayOpen = () => OVERLAYS.some(visible);
  function closeOverlays() { OVERLAYS.forEach(id => $(id).classList.add('hidden')); }
  function show(id) { closeOverlays(); $(id).classList.remove('hidden'); }

  let helpBack = 'main-menu';
  const on = (id, fn) => $(id).addEventListener('click', e => { Sound.play('click'); fn(e); });
  on('m-new', () => show('setup'));
  on('m-help', () => { helpBack = 'main-menu'; show('help'); });
  on('help-close', () => show(helpBack));
  on('s-back', () => show('main-menu'));
  on('s-go', start);
  on('shop-close', () => { closeOverlays(); buttons(); });
  on('p-resume', () => { closeOverlays(); buttons(); });
  on('p-help', () => { helpBack = 'pause-menu'; show('help'); });
  on('p-resign', () => show('resign'));
  on('p-quit', () => toMenu());
  on('r-yes', () => { Sim.exec(state, { type: 'resign', side: state.human }); handleEvents(); });
  on('r-no', () => show('pause-menu'));
  on('e-menu', () => toMenu());
  on('e-map', () => { closeOverlays(); showControl = true; buttons(); });
  function toMenu() { clearBanner(); running = false; aim = null; state = null; baseDirty = true; show('main-menu'); $('game').classList.add('idle'); resize(); centerOn(190, 90, minZ()); }
  const three = n => String(n).padStart(3, '0');
  function showSetup() {
    const f = SCENARIOS[setup.scenario];
    $('scenario-note').textContent = f.note;
    $('level-note').textContent = AI.LEVELS[setup.level].nameLong;
    document.querySelectorAll('[data-group="side"] button').forEach(b => (b.textContent = (b.value === '1' ? 'Bleu – ' : 'Rouge – ') + f.sides[+b.value]));
    $('s-money').textContent = three(setup.money); $('s-mine').textContent = three(f.money);
  }
  for (const group of document.querySelectorAll('[data-group]')) group.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    for (const x of group.querySelectorAll('button')) x.classList.toggle('on', x === b);
    const key = group.dataset.group;
    setup[key] = key === 'side' ? +b.value : b.value;
    if (key === 'scenario') setup.money = SCENARIOS[b.value].money;
    showSetup(); Sound.play('select');
  });
  const money = d => { setup.money = Math.min(400, Math.max(0, setup.money + d)); showSetup(); };
  on('s-minus', () => money(-10)); on('s-plus', () => money(10));
  showSetup();

  function endTitle() { if (visible('title')) { show('main-menu'); Sound.play('select'); } }

  /* ---------- écran-titre ---------- */
  $('title').addEventListener('click', endTitle);

  /* ---------- boucle principale ---------- */
  function frame(now) {
    const dt = Math.min(0.1, (now - prevT) / 1000 || 0); prevT = now;
    if (visible('title')) Sprites.drawTitle(now);
    else {
      if (running && !paused && !overlayOpen()) {
        acc += dt * GAME_SPEEDS[speed];
        let n = 0;
        while (acc >= DT && n++ < 12 && running) {
          previous = new Map(state.units.map(o => [o.id, { u: o.u, v: o.v }]));
          Sim.step(state); acc -= DT; handleEvents();
        }
        if (n >= 12) acc = 0;
      }
      for (const e of effects) if (!paused || e.k === 'mark' || e.k === 'ring') e.t += dt;
      effects = effects.filter(e => e.t < e.d);
      drawMap(now);
      stepBanner(now);
      if (state && now - panelT > 120) { panelT = now; drawMini(); drawCard(); drawHover(); drawFinance(); refreshStatus(); if (visible('shop')) $('shop-money').textContent = state.money[state.human]; }
    }
    requestAnimationFrame(frame);
  }
  new ResizeObserver(() => resize()).observe($('mapbox'));
  /* accès pour les essais automatiques */
  window.CONFLIT = { get state() { return state; }, cam, centerOn, toScreen, unitScreen, get selected() { return selected; } };

  const boot = () => {
    Sprites.prepareTitle(Render.terrain, Render.landLo); resize(); centerOn(190, 90, minZ());
    $('game').classList.add('idle');
    requestAnimationFrame(frame);
  };
  if (document.fonts && document.fonts.load) document.fonts.load('15px ConflitPixel').then(boot, boot);
  else boot();
})();
