// Round and interval timer clock: node tests/rounds.test.mjs
import assert from 'node:assert/strict';
import { roundPhases, emomPhases, amrapPhases, forTimePhases, newTimer, timerNow, advanceTimer, pauseTimer, resumeTimer, extendTimer, skipPhase, workDone, workSeconds } from '../assets/js/rounds.js';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('boxing rounds: 6 × 3:00 with 1:00 rest and a 5 s count-in', () => {
  const p = roundPhases({ rounds: 6, work: 180, rest: 60 });
  assert.equal(p.length, 1 + 6 + 5);
  assert.equal(p.filter(x => x.kind === 'work').length, 6);
  assert.equal(p.reduce((a, x) => a + x.secs, 0), 5 + 6 * 180 + 5 * 60);
});

t('the clock moves through phases and reports each change', () => {
  const tm = newTimer({ now: 0, phases: roundPhases({ rounds: 2, work: 10, rest: 5, lead: 3 }) });
  assert.equal(timerNow(tm, 1000).phase.kind, 'lead');
  let ev = advanceTimer(tm, 3500);
  assert.deepEqual(ev.map(e => e.kind), ['work']);
  assert.equal(Math.round(timerNow(tm, 3500).left * 10) / 10, 9.5);
  ev = advanceTimer(tm, 13000);
  assert.equal(ev[0].kind, 'rest');
  ev = advanceTimer(tm, 40000);
  assert.deepEqual(ev.map(e => e.type), ['phase', 'done']);
  assert.ok(timerNow(tm, 40000).done);
});

t('a long background jump passes several phases at once, without drift', () => {
  const tm = newTimer({ now: 0, phases: emomPhases({ minutes: 8, lead: 0 }) });
  const ev = advanceTimer(tm, 185000);
  assert.equal(ev.length, 3);
  assert.equal(timerNow(tm, 185000).phase.round, 4);
  assert.equal(Math.round(timerNow(tm, 185000).into), 5);
});

t('pause holds the clock; +30 s and skip change the current phase', () => {
  const tm = newTimer({ now: 0, phases: roundPhases({ rounds: 2, work: 60, rest: 30, lead: 0 }) });
  pauseTimer(tm, 10000);
  assert.equal(advanceTimer(tm, 500000).length, 0);
  resumeTimer(tm, 20000);
  assert.equal(Math.round(timerNow(tm, 20000).into), 10);
  extendTimer(tm, 30);
  assert.equal(Math.round(timerNow(tm, 20000).left), 80);
  const ev = skipPhase(tm, 21000);
  assert.equal(ev[0].kind, 'rest');
  assert.equal(workDone(tm, 21000).finished, 1);
  assert.equal(workSeconds(tm, 21000), 11);
});

t('for time is open-ended until stopped', () => {
  const tm = newTimer({ now: 0, phases: forTimePhases({ lead: 0 }) });
  assert.equal(advanceTimer(tm, 999999).length, 0);
  assert.equal(timerNow(tm, 125000).left, null);
  const ev = skipPhase(tm, 125000);
  assert.equal(ev[0].type, 'done');
  assert.equal(workSeconds(tm, 125000), 125);
});

t('AMRAP: one capped phase', () => {
  const p = amrapPhases({ cap: 720, lead: 0 });
  assert.equal(p.length, 1); assert.equal(p[0].secs, 720);
});

console.log(`${n} round timer checks passed`);
