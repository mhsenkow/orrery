/** Ambient biome bed + positional event cues + planetary hum.
 *  Next backlog sound items — weight per act, planet soundscape, silence. */

import { W } from './world.js';
import { BIOMES } from './sim/ecology.js';
import { NBR } from './sphere.js';
import { cellSun, tidePhase } from './sim/present.js';
import { computeSoundscapeMix } from './sim/audioHealth.js';

let ctx = null;
let master = null;
let humOsc = null;
let humGain = null;
let chorusOsc = null;
let chorusGain = null;
let stressOsc = null;
let stressGain = null;
let bedGain = null;
let bedFilter = null;
let windGain = null;
let oceanGain = null;
let impactPanner = null;
let bedNoise = null;
let graphReady = false;
let sourcesRunning = false;
let unlockBound = false;
let muted = false;
let masterGainValue = 0.22;
let lastKind = '';
let lastEraKey = '';

export function audioMute(on) {
  muted = on == null ? !muted : !!on;
  if (master) master.gain.setTargetAtTime(muted ? 0 : masterGainValue, ctx?.currentTime || 0, 0.08);
  return muted;
}
export function audioMuted() { return muted; }

function unlockAudio() {
  if (!ctx || !graphReady) return;
  if (ctx.state === 'suspended') void ctx.resume();
  if (sourcesRunning) return;
  try {
    humOsc?.start();
    chorusOsc?.start();
    stressOsc?.start();
    bedNoise?.start();
    sourcesRunning = true;
  } catch {
    sourcesRunning = true;
  }
}

function bindAudioUnlock() {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const once = () => unlockAudio();
  window.addEventListener('pointerdown', once, { passive: true, once: true });
  window.addEventListener('keydown', once, { passive: true, once: true });
}

export function audioInit() {
  if (graphReady) {
    unlockAudio();
    return;
  }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : masterGainValue;
    master.connect(ctx.destination);

    // Spatial bus for impacts — planet sits ahead of the listener
    impactPanner = ctx.createPanner();
    impactPanner.panningModel = 'HRTF';
    impactPanner.distanceModel = 'inverse';
    impactPanner.refDistance = 0.8;
    impactPanner.maxDistance = 12;
    impactPanner.rolloffFactor = 1.1;
    if (impactPanner.positionX) {
      impactPanner.positionX.value = 0;
      impactPanner.positionY.value = 0.1;
      impactPanner.positionZ.value = -0.55;
    } else {
      impactPanner.setPosition?.(0, 0.1, -0.55);
    }
    impactPanner.connect(master);

    humOsc = ctx.createOscillator();
    humGain = ctx.createGain();
    humOsc.type = 'sine';
    humOsc.frequency.value = 55;
    humGain.gain.value = 0.04;
    humOsc.connect(humGain);
    humGain.connect(master);

    chorusOsc = ctx.createOscillator();
    chorusGain = ctx.createGain();
    chorusOsc.type = 'triangle';
    chorusOsc.frequency.value = 165;
    chorusGain.gain.value = 0;
    chorusOsc.connect(chorusGain);
    chorusGain.connect(master);

    stressOsc = ctx.createOscillator();
    stressGain = ctx.createGain();
    stressOsc.type = 'sawtooth';
    stressOsc.frequency.value = 38;
    const stressLP = ctx.createBiquadFilter();
    stressLP.type = 'lowpass';
    stressLP.frequency.value = 140;
    stressGain.gain.value = 0;
    stressOsc.connect(stressLP);
    stressLP.connect(stressGain);
    stressGain.connect(master);

    bedGain = ctx.createGain();
    bedGain.gain.value = 0.0;
    bedGain.connect(master);

    windGain = ctx.createGain();
    windGain.gain.value = 0;
    windGain.connect(master);

    oceanGain = ctx.createGain();
    oceanGain.gain.value = 0;
    oceanGain.connect(master);

    // Soft noise bed (deterministic)
    const bufSize = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let ns = 0xA11D0; const nr = () => { ns = (ns + 0x6d2b79f5) | 0; let t = Math.imul(ns ^ (ns >>> 15), 1 | ns); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = 0; i < bufSize; i++) data[i] = (nr() * 2 - 1) * 0.15;
    bedNoise = ctx.createBufferSource();
    bedNoise.buffer = buf;
    bedNoise.loop = true;
    bedFilter = ctx.createBiquadFilter();
    bedFilter.type = 'lowpass';
    bedFilter.frequency.value = 800;
    bedNoise.connect(bedFilter);
    bedFilter.connect(bedGain);

    // Wind / ocean branches from same noise
    const windF = ctx.createBiquadFilter();
    windF.type = 'bandpass';
    windF.frequency.value = 1200;
    windF.Q.value = 0.7;
    bedNoise.connect(windF);
    windF.connect(windGain);

    const oceanF = ctx.createBiquadFilter();
    oceanF.type = 'lowpass';
    oceanF.frequency.value = 280;
    bedNoise.connect(oceanF);
    oceanF.connect(oceanGain);

    graphReady = true;
    bindAudioUnlock();
  } catch (e) {
    console.warn('[orrery] audio unavailable', e);
  }
}

/** Slowly shift the bed filter by geologic age / ICS era. */
export function playEraDrone(ageYr) {
  if (!graphReady || !ctx || !bedFilter) return;
  const age = ageYr ?? W.ageYr ?? W.year ?? 0;
  const ics = W.ics;
  const eraKey = ics ? `${ics.eon}|${ics.era}|${ics.period}` : '';
  // Age fraction 0 → formation, 1 → present
  const t = Math.max(0, Math.min(1, age / 4.567e9));
  // Archean darker; Phanerozoic brighter; ICS period nudges within band
  let freq = 320 + t * 1400;
  if (ics?.eon === 'Archean') freq *= 0.85;
  else if (ics?.eon === 'Proterozoic') freq *= 0.95;
  else if (ics?.eon === 'Phanerozoic') freq *= 1.08;
  if (eraKey && eraKey !== lastEraKey) {
    lastEraKey = eraKey;
    bedFilter.frequency.setTargetAtTime(freq, ctx.currentTime, 3.5);
  } else {
    bedFilter.frequency.setTargetAtTime(freq, ctx.currentTime, 8);
  }
}

export function audioUpdate(focusCell = -1) {
  if (!graphReady || !ctx) return;
  if (!sourcesRunning) return;
  if (ctx.state === 'suspended') void ctx.resume();
  if (muted) {
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    return;
  }

  const mix = computeSoundscapeMix(W, focusCell);
  humOsc.frequency.setTargetAtTime(mix.humHz, ctx.currentTime, 0.5);
  humGain.gain.setTargetAtTime(mix.humGain, ctx.currentTime, 0.5);
  if (chorusOsc && chorusGain) {
    chorusOsc.frequency.setTargetAtTime(mix.chorusHz, ctx.currentTime, 0.7);
    chorusGain.gain.setTargetAtTime(mix.chorusGain, ctx.currentTime, 0.7);
  }
  if (stressGain) stressGain.gain.setTargetAtTime(mix.stressGain, ctx.currentTime, 0.8);
  bedGain.gain.setTargetAtTime(mix.bedGain, ctx.currentTime, 0.8);
  if (bedFilter && mix.bedHz) bedFilter.frequency.setTargetAtTime(mix.bedHz, ctx.currentTime, 1.2);
  windGain.gain.setTargetAtTime(mix.windGain, ctx.currentTime, 0.6);
  oceanGain.gain.setTargetAtTime(mix.oceanGain, ctx.currentTime, 0.8);

  playEraDrone(W.ageYr ?? W.year);
}

function destFor(kind) {
  if ((kind === 'impact' || kind === 'buster') && impactPanner) return impactPanner;
  return master;
}

function tone(type, freq, dur, gain, ramp = 'exp', out = master) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  o.connect(g);
  g.connect(out || master);
  const t0 = ctx.currentTime;
  g.gain.value = Math.max(0.001, gain);
  if (ramp === 'exp') g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  else { g.gain.linearRampToValueAtTime(gain, t0 + 0.05); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur); }
  o.start(t0);
  o.stop(t0 + dur + 0.05);
  return { o, g, t0 };
}

export function playEvent(kind, strength = 0.5) {
  if (!graphReady || !ctx) return;
  unlockAudio();
  if (!sourcesRunning) return;
  lastKind = kind;
  const t0 = ctx.currentTime;
  const s = Math.max(0.15, Math.min(1.5, strength));
  const bus = destFor(kind);

  if (kind === 'impact' || kind === 'buster') {
    // Mass: low saw + sub thump — spatialized at planet
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.value = 42;
    sub.connect(sg); sg.connect(bus);
    sg.gain.value = 0.35 * s;
    sg.gain.exponentialRampToValueAtTime(0.001, t0 + 1.6);
    sub.start(t0); sub.stop(t0 + 1.7);
    tone('sawtooth', 80, 1.2, 0.22 * s, 'exp', bus);
  } else if (kind === 'eruption' || kind === 'quake') {
    tone('triangle', 55 + s * 40, 0.7, 0.18 * s);
    tone('sawtooth', 90, 0.4, 0.08 * s);
  } else if (kind === 'sculpt' || kind === 'raise' || kind === 'lower') {
    tone('triangle', 110 + s * 30, 0.35, 0.07 * s);
  } else if (kind === 'seed' || kind === 'life' || kind === 'first') {
    const freqs = [392, 494, 587];
    freqs.forEach((f, i) => {
      const o2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      o2.type = 'sine';
      o2.frequency.value = f * (0.98 + s * 0.04);
      o2.connect(g2);
      g2.connect(master);
      const t = t0 + i * 0.07;
      g2.gain.value = 0.001;
      g2.gain.linearRampToValueAtTime(0.07 * s, t + 0.05);
      g2.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
      o2.start(t);
      o2.stop(t + 1.15);
    });
  } else if (kind === 'quiet' || kind === 'refuge' || kind === 'observe') {
    tone('sine', 523, 0.9, 0.035 * s, 'lin');
  } else if (kind === 'ceremony' || kind === 'commit') {
    tone('sine', 65, 1.4, 0.12 * s);
    tone('triangle', 196, 1.0, 0.05 * s);
  } else {
    tone('sine', 220, 0.25, 0.05 * s);
  }
}

/** Dark-war cue bus — `darkAudioCue` looks for `window.__orreryAudio.cue`. */
function playDarkCue(kind, cue) {
  if (!graphReady || !ctx || muted) return;
  unlockAudio();
  if (!sourcesRunning) return;
  const s = Math.max(0.12, Math.min(1.4, cue?.peak || 0.5));
  const delayMs = Math.max(0, cue?.delayMs || 0);
  const pitch = cue?.pitch || 1;
  const run = () => {
    if (!graphReady || !ctx) return;
    const t0 = ctx.currentTime;
    if (kind === 'launch') {
      tone('sawtooth', 180 * pitch, 0.35, 0.09 * s, 'exp');
      tone('sine', 90 * pitch, 0.55, 0.12 * s, 'exp');
    } else if (kind === 'detonate') {
      const sub = ctx.createOscillator();
      const sg = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.value = 36 * pitch;
      sub.connect(sg); sg.connect(impactPanner || master);
      sg.gain.value = 0.42 * s;
      sg.gain.exponentialRampToValueAtTime(0.001, t0 + 2.2);
      sub.start(t0); sub.stop(t0 + 2.3);
      tone('sawtooth', 55 * pitch, 1.4, 0.28 * s, 'exp', impactPanner || master);
      tone('triangle', 140 * pitch, 0.6, 0.1 * s);
    } else if (kind === 'interceptSnap') {
      tone('square', 880 * pitch, 0.08, 0.11 * s);
      tone('sine', 1320 * pitch, 0.12, 0.06 * s);
    } else if (kind === 'siren') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = 420;
      o.frequency.linearRampToValueAtTime(680, t0 + 0.7);
      o.frequency.linearRampToValueAtTime(420, t0 + 1.4);
      o.connect(g); g.connect(master);
      g.gain.value = 0.001;
      g.gain.linearRampToValueAtTime(0.07 * s, t0 + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.6);
      o.start(t0); o.stop(t0 + 1.65);
    } else if (kind === 'empSilence') {
      if (bedGain) bedGain.gain.setTargetAtTime(0.002, t0, 0.05);
      if (humGain) humGain.gain.setTargetAtTime(0.004, t0, 0.05);
      if (windGain) windGain.gain.setTargetAtTime(0.001, t0, 0.08);
      tone('sine', 48, 0.9, 0.08 * s);
    } else if (kind === 'geiger') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.value = 1800;
      o.connect(g); g.connect(master);
      g.gain.value = 0.001;
      g.gain.linearRampToValueAtTime(0.018 * s, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.025);
      o.start(t0); o.stop(t0 + 0.03);
    } else if (kind === 'droneBuzz') {
      tone('sawtooth', 140 * pitch, 0.35, 0.03 * s);
    } else if (kind === 'fireRoar') {
      tone('sawtooth', 70, 0.5, 0.045 * s);
    } else if (kind === 'sonar') {
      tone('sine', 780, 0.12, 0.035 * s);
    } else if (kind === 'artillery') {
      tone('triangle', 60, 0.28, 0.05 * s);
    } else if (kind === 'doomsdayTick') {
      tone('sine', 880, 0.05, 0.025 * s);
    } else if (kind === 'playerAct') {
      tone('sine', 330, 0.2, 0.05 * s);
    } else if (kind === 'crowd') {
      tone('triangle', 200, 0.5, 0.04 * s);
    }
  };
  if (delayMs < 20) run();
  else setTimeout(run, delayMs);
}

export function audioLastKind() { return lastKind; }

/** Install the bus darkAudio.js expects. Call after audioInit. */
export function installDarkAudioBus() {
  if (typeof window === 'undefined') return;
  window.__orreryAudio = {
    cue(kind, payload) { playDarkCue(kind, payload); },
  };
}
