// @provenance look
/** Layered Ecological Health-Readout Soundscape Mixer (Wave 3 #6).
 *  Pure, deterministic 6-layer mix calculator translating live planetary telemetry
 *  (biosphere health, diversity, storms, oceans, volcanism, geologic eon) into
 *  target Web Audio gains and harmonic intervals. */

import { clamp } from '../math.js';
import { BIOMES } from './ecology.js';
import { NBR } from '../sphere.js';
import { cellSun, tidePhase } from './present.js';

/** Compute 6-layer soundscape mix targets for the current planetary state & focus cell. */
export function computeSoundscapeMix(W, focusCell = -1) {
  const airless = !!W?.rule?.airless;
  const snowball = W?.state === 'snowball' || (W?.iceFrac || 0) > 0.7;
  const silence = airless ? 0.02 : snowball ? 0.35 : 1;

  const hasCell = focusCell >= 0 && W?.h && focusCell < W.h.length;
  const sun = hasCell ? cellSun(focusCell) : 0.2;
  const night = Math.max(0, -sun);
  const nightK = 1 - night * 0.52;
  const dawn = Math.max(0, 1 - Math.abs(sun - 0.08) * 6);

  const biome = (hasCell && W.biome) ? BIOMES[W.biome[focusCell]] : null;
  let bedMul = 1, windMul = 1, oceanMul = 1, bedHz = 820;
  if (biome === 'tropRainforest' || biome === 'tempRainforest') { bedMul = 1.55; bedHz = 1800; }
  else if (biome === 'desert' || biome === 'savanna') { bedMul = 0.55; windMul = 1.6; bedHz = 900; }
  else if (biome === 'tundra' || biome === 'ice' || biome === 'boreal') { bedMul = 0.45; bedHz = 420; }
  else if (biome === 'reef' || biome === 'upwelling' || biome === 'gyre') { oceanMul = 1.7; bedMul = 0.7; }
  else if (biome === 'vent' || biome === 'deep') { bedMul = 0.35; bedHz = 280; }

  let coastK = 0;
  if (hasCell) {
    if (W.h[focusCell] < W.seaLevel) coastK = 1;
    else {
      for (let k = 0; k < 4; k++) {
        const n = NBR[focusCell * 4 + k];
        if (n >= 0 && W.h[n] < W.seaLevel) { coastK = 1; break; }
      }
    }
  }

  const health = clamp(W?.health ?? 0.5, 0, 1);
  const meanLife = clamp(W?.meanLife ?? 0, 0, 1);
  const meanTemp = clamp(W?.meanTemp ?? 0.5, 0, 1.5);
  const stormCount = W?.storms?.length || 0;
  const iceFrac = clamp(W?.iceFrac ?? 0, 0, 1);
  const landFrac = clamp(W?.landFrac ?? 0.3, 0, 1);

  // Layer 1: Planetary hum (fundamental pitch rises gently with health + warmth)
  const humHz = 42 + health * 38 + meanTemp * 18;
  const humGain = (0.02 + health * 0.055) * silence * nightK;

  // Layer 2: Harmonic biosphere chorus (major fifth when thriving, softens on barren worlds)
  const chorusGain = clamp(meanLife * 0.095 * (0.45 + health * 0.75) * silence * nightK * (1 + dawn * 0.4), 0, 0.12);
  const chorusRatio = health >= 0.45 ? 1.5 : 1.414; // perfect 5th when healthy, tritone tension when stressed
  const chorusHz = humHz * 2 * chorusRatio;

  // Layer 3: Biome canopy / insect / biosphere bed
  const bedGain = (0.02 + meanLife * 0.1 + (W?.gases?.dust || 0) * 0.05) * silence * bedMul * nightK * (1 + dawn * 0.55);

  // Layer 4: Atmospheric wind + storm intensification
  const windGain = Math.min(0.16, (0.02 + (W?.meanWind || W?.gases?.dust || 0) * 0.14 + stormCount * 0.015)) * silence * windMul;

  // Layer 5: Hydrologic ocean + coast + river bed
  const tide = hasCell ? tidePhase(focusCell) : 0.5;
  const river = hasCell ? Math.min(0.06, Math.log1p(W.flow?.[focusCell] || 0) * 0.018) : 0;
  const seaState = hasCell ? (W.waveHt?.[focusCell] || 0) : 0;
  const oceanGain = Math.min(0.18, (
    (1 - landFrac) * 0.06 + coastK * (0.035 + tide * 0.05 + seaState * 0.08) + river
  ) * (1 - iceFrac * 0.7)) * silence * oceanMul;

  // Layer 6: Ecological stress & tectonic/volcanic rumble
  const volcanic = hasCell && W.lava ? clamp(W.lava[focusCell] || 0, 0, 1) : clamp((W?.volcanic || 0) * 0.25, 0, 1);
  const stressLevel = clamp((0.45 - health) / 0.45, 0, 1);
  const stressGain = clamp((stressLevel * 0.055 + volcanic * 0.045) * (airless ? 0.15 : 1), 0, 0.09);

  return {
    silence,
    humHz: +humHz.toFixed(2),
    humGain: +humGain.toFixed(4),
    chorusHz: +chorusHz.toFixed(2),
    chorusGain: +chorusGain.toFixed(4),
    chorusInterval: health >= 0.45 ? 'fifth' : 'tritone',
    bedGain: +bedGain.toFixed(4),
    bedHz,
    windGain: +windGain.toFixed(4),
    oceanGain: +oceanGain.toFixed(4),
    stressGain: +stressGain.toFixed(4),
    health,
  };
}
