// The clock for round and interval timers: boxing rounds, intervals and Tabata, EMOM minutes, AMRAP
// time caps and for-time stopwatches. A timer is a list of phases (work, rest, or a count-in) kept as
// timestamps, so it stays right in the background, on a locked phone and across reloads.

export const LEAD = 5; // seconds to get ready before the first round

/** Rounds of work with rest between: boxing (3:00 and 1:00), intervals, Tabata (20 s and 10 s × 8). */
export function roundPhases({ rounds, work, rest = 0, lead = LEAD }) {
  const out = lead ? [{ kind: 'lead', secs: lead }] : [];
  for (let r = 1; r <= rounds; r++) {
    out.push({ kind: 'work', secs: work, round: r });
    if (r < rounds && rest) out.push({ kind: 'rest', secs: rest, round: r });
  }
  return out;
}
/** Every minute on the minute: one work phase per minute (or every `every` seconds). */
export function emomPhases({ minutes, every = 60, lead = LEAD }) {
  const n = Math.max(1, Math.round((minutes * 60) / every));
  return [...(lead ? [{ kind: 'lead', secs: lead }] : []), ...Array.from({ length: n }, (_, i) => ({ kind: 'work', secs: every, round: i + 1 }))];
}
/** As many rounds as possible in a time cap. */
export const amrapPhases = ({ cap, lead = LEAD }) => [...(lead ? [{ kind: 'lead', secs: lead }] : []), { kind: 'work', secs: cap, round: 1 }];
/** For time: a stopwatch that runs until you stop it (or a cap). */
export const forTimePhases = ({ cap = null, lead = LEAD }) => [...(lead ? [{ kind: 'lead', secs: lead }] : []), { kind: 'work', secs: cap, round: 1 }];

/**
 * A circuit on the clock, one move at a time: each move gets its own work time (`works`, in order), with
 * `moveRest` to switch between moves and `rest` between rounds. The last phase is open-ended, for the
 * last move's count.
 */
export function stationPhases({ rounds, works, moveRest = 0, rest = 0, lead = LEAD }) {
  const out = lead ? [{ kind: 'lead', secs: lead, round: 1, move: 0 }] : [];
  for (let r = 1; r <= rounds; r++) works.forEach((secs, i) => {
    out.push({ kind: 'work', secs, round: r, move: i });
    const endOfRound = i === works.length - 1;
    const gap = endOfRound ? (r < rounds ? rest : 0) : moveRest;
    if (gap) out.push({ kind: 'rest', secs: gap, round: r, move: i, between: endOfRound ? 'rounds' : 'moves' });
  });
  out.push({ kind: 'log', secs: null, round: rounds, move: works.length - 1 });
  return out;
}

export function newTimer({ now, phases }) {
  return { phases: phases.map(p => ({ ...p })), started: now, pausedMs: 0, pauseAt: null, idx: 0, idxStart: now, idxPaused: 0, done: false, count: 0 };
}

const active = (t, now) => now - t.idxStart - t.idxPaused - (t.pauseAt ? now - t.pauseAt : 0);

/** Where the timer is: phase index, the phase, seconds into it and left (null when open-ended). */
export function timerNow(t, now) {
  const p = t.phases[t.idx];
  if (!p || t.done) return { idx: t.phases.length, phase: null, into: 0, left: 0, done: true, total: totalElapsed(t, now) };
  const into = active(t, now) / 1000;
  return { idx: t.idx, phase: p, into, left: p.secs == null ? null : Math.max(0, p.secs - into), done: false, total: totalElapsed(t, now) };
}
export function totalElapsed(t, now) { return (now - t.started - t.pausedMs - (t.pauseAt ? now - t.pauseAt : 0)) / 1000; }

/** Moves through finished phases. Returns events: {type: 'phase', idx, kind} on each change, then {type: 'done'}. */
export function advanceTimer(t, now) {
  const ev = [];
  if (t.pauseAt || t.done) return ev;
  for (let guard = 0; guard < 1000; guard++) {
    const p = t.phases[t.idx];
    if (!p) { t.done = true; ev.push({ type: 'done' }); break; }
    if (p.secs == null) break;
    const into = active(t, now);
    if (into < p.secs * 1000) break;
    // Start the next phase exactly where this one ended, so the clock never drifts.
    t.idxStart = t.idxStart + t.idxPaused + p.secs * 1000;
    t.idxPaused = 0;
    t.idx++;
    if (t.idx >= t.phases.length) { t.done = true; ev.push({ type: 'done' }); break; }
    ev.push({ type: 'phase', idx: t.idx, kind: t.phases[t.idx].kind });
  }
  return ev;
}
export function pauseTimer(t, now) { if (!t.pauseAt && !t.done) t.pauseAt = now; }
export function resumeTimer(t, now) { if (t.pauseAt) { const d = now - t.pauseAt; t.pausedMs += d; t.idxPaused += d; t.pauseAt = null; } }
/** Adds seconds to the current phase (+30 s). */
export function extendTimer(t, by = 30) { const p = t.phases[t.idx]; if (p && p.secs != null) p.secs += by; }
/** Ends the current phase now: skip a rest or the count-in, or stop an open-ended phase. */
export function skipPhase(t, now) {
  const p = t.phases[t.idx];
  if (!p) return [];
  p.secs = Math.max(0, active(t, now) / 1000);
  return advanceTimer(t, now);
}
/** Rounds of work finished (or started, for the one under way). */
export function workDone(t, now) {
  const st = timerNow(t, now);
  const done = t.phases.slice(0, st.idx).filter(p => p.kind === 'work').length;
  return { finished: done, current: st.phase?.kind === 'work' ? st.phase.round : null, total: t.phases.filter(p => p.kind === 'work').length };
}
/** The last work phase finished: whose reps to ask for. Null before the first one ends. */
export function lastWork(t, now) {
  return t.phases.slice(0, timerNow(t, now).idx).filter(p => p.kind === 'work').pop() || null;
}
/** Seconds of work actually done (for logging). */
export function workSeconds(t, now) {
  const st = timerNow(t, now);
  let s = 0;
  t.phases.forEach((p, i) => { if (p.kind !== 'work') return; if (i < st.idx) s += p.secs || 0; else if (i === st.idx) s += st.into; });
  return Math.round(s);
}
