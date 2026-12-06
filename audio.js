/* CONFLIT — bruitages synthétisés (aucun fichier son). */
'use strict';

const Sound = (() => {
  let ctx = null, muted = false, noiseBuf = null;
  const last = {};
  function ready() {
    if (muted) return null;
    if (!ctx) {
      const A = window.AudioContext || window.webkitAudioContext; if (!A) return null;
      ctx = new A();
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(freq, dur, when = 0, vol = 0.07, type = 'square', to) {
    const c = ready(); if (!c) return;
    const t = c.currentTime + when, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, freq, vol) {
    const c = ready(); if (!c) return;
    const t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(80, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(c.destination); s.start(t, Math.random() * 0.4); s.stop(t + dur);
  }
  const FX = {
    click: () => tone(660, 0.05),
    select: () => { tone(520, 0.05); tone(780, 0.06, 0.05); },
    order: () => { tone(880, 0.05); tone(1175, 0.08, 0.06); },
    error: () => { tone(1500, 0.12, 0, 0.09); tone(1100, 0.12, 0.13, 0.09); tone(1500, 0.18, 0.26, 0.09); },
    alert: () => { tone(740, 0.14); tone(988, 0.14, 0.16); tone(740, 0.14, 0.32); },
    sonar: () => { tone(1320, 0.7, 0, 0.1, 'sine', 1180); tone(1320, 0.5, 0.8, 0.04, 'sine', 1180); },
    shot: () => noise(0.09, 3500, 0.07),
    boom: () => { noise(0.6, 900, 0.22); tone(110, 0.4, 0, 0.08, 'sawtooth', 40); },
    cash: () => { tone(1047, 0.05, 0, 0.04); tone(1568, 0.1, 0.06, 0.04); },
    /* prise d'une ville : sonnerie de clairon, réservée à cet événement */
    conquest: () => {
      [[523, 0, 0.11], [523, 0.13, 0.11], [523, 0.26, 0.11], [698, 0.39, 0.3], [880, 0.72, 0.16], [1047, 0.9, 0.6]].forEach(([f, t, d]) => {
        tone(f, d, t, 0.09, 'square'); tone(f / 2, d, t, 0.1, 'triangle');
      });
      tone(131, 0.7, 0.9, 0.12, 'triangle');
    },
    win: () => [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, i * 0.17, 0.08)),
    lose: () => [440, 392, 330, 262, 196].forEach((f, i) => tone(f, 0.32, i * 0.25, 0.08)),
    key: () => tone(180 + Math.random() * 60, 0.03, 0, 0.05),
    jet: () => { noise(0.5, 1800, 0.09); tone(220, 0.5, 0, 0.03, 'sawtooth', 660); },
    siren: () => { for (let i = 0; i < 4; i++) tone(330, 0.55, i * 0.6, 0.09, 'sawtooth', 880); },
    launch: () => { noise(1.4, 2400, 0.14); tone(80, 1.3, 0, 0.1, 'sawtooth', 700); },
    nuke: () => { noise(2.6, 700, 0.4); tone(90, 2.2, 0, 0.16, 'sawtooth', 25); tone(55, 2.4, 0.1, 0.18, 'triangle', 30); },
    scan: () => { for (let i = 0; i < 5; i++) tone(1200 + i * 260, 0.06, i * 0.07, 0.05, 'sine'); }
  };
  const GAP = { shot: 140, boom: 250, alert: 2500, sonar: 6000, key: 30, jet: 900, siren: 3000, nuke: 900 };
  function play(name) {
    const now = performance.now();
    if (GAP[name] && now - (last[name] || -1e9) < GAP[name]) return;
    last[name] = now;
    FX[name] && FX[name]();
  }
  return { play, toggle: () => (muted = !muted), get muted() { return muted; } };
})();
