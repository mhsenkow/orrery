/** Guided tour, lesson progression, Door ceremony, and scenario runner.
 *  Extracted from vr/main.js (#18). */

import { mergeRunRule } from './sim/ruleMode.js';
import { ruleForEra } from './sim/timePanel.js';
import { W, RULESETS } from './world.js';
import { skipReveal, LESSONS, loadLessonProgress, lessonById, setCurrentLesson, completeLesson, lessonDone, nextIncompleteLesson, lessonChipLabel, huntMatches, markDoorSeen, resetLessonProgress } from './sim/teach.js';
import { setTool } from './tools.js';
import { SCENARIOS, startScenario, evaluateScenario, CAMPAIGN } from './sim/god/scenario.js';
import { applyScalePreset } from './sim/eoref.js';
import { playEvent } from './audio.js';
import { legendKeyAt } from './sim/lifeColour.js';
import { catalogueReady } from './sim/catalogueLoad.js';
import { updateHUD } from './hud.js';

export function createCampaignController(APP) {
function doorIsOpen() {
  return document.getElementById('door')?.classList.contains('open');
}

function closeDoor() {
  document.getElementById('door')?.classList.remove('open');
}

async function catalogueBodyNamed(name) {
  await APP.fillCat();
  return APP.getCat().CATALOGUE_WORLDS.find((x) => x.b === name) || null;
}

function paintLessonChip() {
  const el = document.getElementById('lessonchip');
  if (!el) return;
  const p = loadLessonProgress();
  const next = nextIncompleteLesson(p);
  if (!p.seenDoor && !p.current && !APP.isDemoMode()) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.textContent = lessonChipLabel(p);
  el.title = next ? next.body : 'The Solar System is the tutorial. Play → Challenge has the rest.';
}

function onTourButton() {
  // Always open the door — never trap on "re-show current lesson" while the
  // matching world is loaded (that made Tour feel dead mid-crisis).
  APP.setPaused(true);
  APP.hideDockForOverlay();
  openDoor();
}

function continueTour() {
  const p = loadLessonProgress();
  const next = lessonById(p.current) || nextIncompleteLesson(p);
  if (next) {
    void startLesson(next.id);
    return;
  }
  closeDoor();
  APP.setDockTab('god');
  APP.setSuiteDesk('god', 'challenge');
  APP.showMoment('Tour', 'The Solar System is the tutorial', 'Challenges live in Play.');
}

function skipLessonAhead() {
  const p = loadLessonProgress();
  const cur = lessonById(p.current) || nextIncompleteLesson(p);
  if (!cur || lessonDone(cur.id, p)) {
    continueTour();
    return;
  }
  const nextP = completeLesson(cur.id, p);
  APP.S.lessonId = nextP.current;
  paintLessonChip();
  paintCampaignTrack();
  const nxt = lessonById(nextP.current) || nextIncompleteLesson(nextP);
  if (nxt) void startLesson(nxt.id);
  else {
    closeDoor();
    APP.showMoment('Tour', 'Tour complete', 'Challenges live in Play → Challenge.');
  }
}

function resetTour() {
  resetLessonProgress();
  APP.S.lessonId = null;
  APP.S._lessonFailNoted = false;
  paintLessonChip();
  paintCampaignTrack();
  openDoor();
  APP.showMoment('Tour', 'Start over', 'Pick a way in — Continue begins at Hold Earth.');
}

function paintCampaignTrack() {
  const track = document.getElementById('campaigntrack');
  if (!track) return;
  const p = loadLessonProgress();
  track.innerHTML = '';
  const addRow = (id, title, meta, on, done, start) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'camp-row' + (on ? ' on' : '') + (done ? ' done' : '');
    b.innerHTML = `<span class="ck">${done ? '✓' : '○'}</span><span class="ct">${title}</span><span class="cm">${meta}</span>`;
    b.addEventListener('click', start);
    track.appendChild(b);
  };
  for (const lesson of LESSONS) {
    addRow(
      lesson.id,
      lesson.title,
      lesson.kicker,
      p.current === lesson.id,
      !!p.done[lesson.id],
      () => { void startLesson(lesson.id); },
    );
  }
  for (const id of CAMPAIGN) {
    if (LESSONS.some((l) => l.scenario === id)) continue;
    const s = SCENARIOS.find((x) => x.id === id);
    if (!s) continue;
    addRow(id, s.title, 'Challenge', false, false, () => beginScenario(id, { moment: true }));
  }
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'camp-row camp-reset';
  reset.innerHTML = '<span class="ck">↺</span><span class="ct">Reset tour</span><span class="cm">Start over</span>';
  reset.title = 'Clear lesson progress and reopen the front door';
  reset.addEventListener('click', resetTour);
  track.appendChild(reset);
}

function finishLesson(id, foundKey = null) {
  const lesson = lessonById(id);
  if (!lesson || lessonDone(id)) return;
  const nextP = completeLesson(id);
  APP.S.lessonId = nextP.current;
  const nxt = lessonById(nextP.current) || nextIncompleteLesson(nextP);
  const found = foundKey
    ? `Found ${foundKey}.`
    : (lesson.winHint || '');
  const sub = nxt
    ? `${found ? `${found} ` : ''}Next: ${nxt.title}`
    : (found || 'The Solar System was the tutorial.');
  APP.showMoment('Lesson', lesson.title, sub);
  playEvent('quiet', 0.7);
  paintLessonChip();
  paintCampaignTrack();
}

function beginScenario(id, opts = {}) {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) return null;
  const baseRule = RULESETS.find((r) => r.id === s.ruleId) || W.rule;
  const rule = s.epochId
    ? ruleForEra(baseRule, s.epochId)
    : mergeRunRule(baseRule, {
      deepTime: !!s.deepTime,
      startAgeGa: s.startAgeGa,
      landscape: s.landscape,
    });
  // A scenario that pins its own tick length needs that carried through on both
  // paths, or the clock it was designed around is not the clock it gets.
  if (s.fixedDtYr) rule.fixedDtYr = s.fixedDtYr;
  APP.runGenerate(W.seed ^ 0x51, rule);
  startScenario(id);
  APP.S._lessonStartedAt = performance.now();
  if (opts.moment !== false) APP.showMoment('Scenario', s.title, s.objective);
  updateHUD();
  return s;
}

async function startLesson(id) {
  const lesson = lessonById(id);
  if (!lesson) return;
  closeDoor();
  APP.closeLandPicker();
  skipReveal();
  document.getElementById('reveal')?.setAttribute('hidden', '');
  setCurrentLesson(id);
  APP.S.lessonId = id;
  APP.S._lessonStartedAt = performance.now();
  APP.S._lessonFailNoted = false;
  if (lesson.catalogue) {
    const item = await catalogueBodyNamed(lesson.catalogue);
    if (item) await APP.loadCatalogueItem(item);
    applyScalePreset(APP.S, 'hold');
    APP.S.localExpanded = true;
    APP.applyLocalLayout();
    APP.setPaused(true);
    APP._taughtAlive = true;
    APP.showMoment(lesson.kicker || 'Tour', lesson.title, lesson.body);
  } else if (lesson.scenario) {
    beginScenario(lesson.scenario, { moment: false });
    APP._taughtAlive = true;
    APP.setPaused(lesson.id === 'crisis');
    if (lesson.id === 'crisis') {
      APP.setDockTab('tools');
      APP.setSuiteDesk('tools', 'strike');
    }
    APP.showMoment(lesson.kicker || 'Lesson', lesson.title, lesson.body);
  } else {
    APP.beginHoldEarthLesson();
  }
  paintLessonChip();
  paintCampaignTrack();
}

function openDoor() {
  const panel = document.getElementById('door');
  const grid = document.getElementById('doorgrid');
  if (!panel || !grid) return;
  APP.closeLandPicker();
  APP.closeLocalKey();
  markDoorSeen();
  const p = loadLessonProgress();
  const next = lessonById(p.current) || nextIncompleteLesson(p);
  const sub = panel.querySelector('.lp-sub');
  if (sub) {
    sub.textContent = next
      ? `${lessonChipLabel(p)}. Pick a beat, continue, skip ahead, or reset.`
      : 'Tour complete — pick any beat again, or reset to start over.';
  }
  grid.innerHTML = '';
  for (const lesson of LESSONS) {
    const done = !!p.done[lesson.id];
    const on = p.current === lesson.id || (!p.current && next?.id === lesson.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'door-card' + (done ? ' done' : '') + (on ? ' on' : '');
    const mark = done ? '✓ ' : (on ? '→ ' : '');
    b.innerHTML = `<div class="dk">${lesson.kicker}</div><div class="dt">${mark}${lesson.title}</div><div class="db">${lesson.body}</div>`;
    b.addEventListener('click', () => { void startLesson(lesson.id); });
    grid.appendChild(b);
  }
  const cont = document.getElementById('doorcontinue');
  if (cont) {
    cont.hidden = !next;
    cont.textContent = next ? `Continue · ${next.title}` : 'Continue';
  }
  const skipBtn = document.getElementById('doorskipahead');
  if (skipBtn) skipBtn.hidden = !next;
  skipReveal();
  document.getElementById('reveal')?.setAttribute('hidden', '');
  panel.classList.add('open');
  paintLessonChip();
}

function lessonWorldReady(lesson) {
  if (!lesson) return false;
  if (lesson.catalogue) {
    if (!catalogueReady() || !APP.getCat()) return false;
    const item = APP.getCat().CATALOGUE_WORLDS.find((x) => x.b === lesson.catalogue) || null;
    return !!(item && APP.S.catalogueId === item.id);
  }
  if (lesson.scenario) return W.scenarioId === lesson.scenario;
  return true;
}

function onLessonChip() {
  const p = loadLessonProgress();
  const cur = lessonById(p.current);
  const next = (!cur || lessonDone(cur.id, p)) ? nextIncompleteLesson(p) : cur;
  if (!next) {
    APP.setDockTab('god');
    APP.setSuiteDesk('god', 'challenge');
    APP.showMoment('Tour', 'The Solar System is the tutorial', 'Challenges live in Play.');
    return;
  }
  if (p.current === next.id && !lessonDone(next.id, p) && lessonWorldReady(next)) {
    APP.showMoment(next.kicker || 'Lesson', next.title, next.body);
    return;
  }
  void startLesson(next.id);
}

function checkLessonProgress() {
  const id = APP.S.lessonId;
  if (!id || doorIsOpen()) return;
  const lesson = lessonById(id);
  if (!lesson || lessonDone(id)) return;
  if (id === 'hold-earth') {
    const step = APP.S._holdStep | 0;
    /* Any way of turning the planet counts.
     *
     * `_lessonSpun` is set on pointer-up, but only for a left-drag of more than
     * 22 px *while the inspect tool is held* — so a player who picked up a tool
     * first, or span with a right-drag, or is on a touchpad, or nudged it with
     * the keyboard, could turn the world all day and the first lesson would never
     * advance. The orientation is the honest test: has this planet been rotated
     * since the lesson opened. */
    if (APP.S._holdQ0 == null) APP.S._holdQ0 = Array.from(APP.S.q || [0, 0, 0, 1]);
    else if (!APP.S._lessonSpun) {
      const a = APP.S._holdQ0, b = APP.S.q || a;
      // |dot| of two unit quaternions: 1 is no rotation, cos(θ/2) otherwise.
      const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
      if (dot < 0.985) APP.S._lessonSpun = true;   // ~20° of turn
    }
    if (step === 0 && APP.S._lessonSpun) {
      APP.S._holdStep = 1;
      APP.showMoment('Hold Earth', 'Come closer', 'Scroll toward the globe — or press 4 for ISS height.');
    } else if (step === 1 && (APP.S.camDist < (APP.S._lessonCam0 || 2.45) - 0.22 || APP.S.camDist < 2.05)) {
      APP.S._holdStep = 2;
      APP.showMoment('Hold Earth', 'Open the map', 'With Inspect (Q), click the coast. The square is where you can stand.');
      setTool('inspect');
      APP.syncToolRail();
    } else if (step === 2 && APP.S.localPin >= 0) {
      finishLesson(id);
    }
    return;
  }
  if (lesson.hunt) {
    const hover = APP.S.localHoverKey;
    const cellKey = APP.S.localHoverCell >= 0 ? legendKeyAt(W, APP.S.localHoverCell) : null;
    const hit = [hover, cellKey].find((k) => huntMatches(k, lesson));
    if (hit) finishLesson(lesson.id, hit);
    return;
  }
  if (lesson.scenario === 'daisy-tutorial') {
    const report = evaluateScenario(W);
    if (report?.regulated && (performance.now() - (APP.S._lessonStartedAt || 0)) > 3500) {
      finishLesson(lesson.id);
    }
    return;
  }
  if (lesson.scenario === 'save-snowball') {
    const report = evaluateScenario(W);
    if (report?.failed) {
      if (!APP.S._lessonFailNoted) {
        APP.S._lessonFailNoted = true;
        APP.showMoment('Ended', report.ending?.title || 'The run ended', report.ending?.epitaph || '');
      }
      return;
    }
    if (report?.broken) finishLesson(lesson.id);
  }
}


  return { doorIsOpen, closeDoor, catalogueBodyNamed, paintLessonChip, onTourButton, continueTour, skipLessonAhead, resetTour, paintCampaignTrack, finishLesson, beginScenario, startLesson, openDoor, lessonWorldReady, onLessonChip, checkLessonProgress };
}
