// Full-screen round and interval timer: boxing rounds, intervals and Tabata, EMOM, AMRAP and for time.
// Beeps the last 3 seconds of each phase, rings the bell on each change, keeps the screen on, and sends
// a notification to a locked phone when the next phase starts.
import { h, icon, svgRing } from '../ui.js';
import { fmtHold } from '../hold.js';
import { newTimer, timerNow, advanceTimer, pauseTimer, resumeTimer, extendTimer, skipPhase, workDone, workSeconds, lastWork } from '../rounds.js';
import { ring, playTone, alarmSettings, unlockAudio, scheduleRestPush, cancelRestPush } from '../restalarm.js';

const C = 2 * Math.PI * 110;
let open = null;

/**
 * Opens the timer. `kind` is rounds, intervals, emom, amrap or fortime. `saved` continues a timer
 * (its state object). `onChange(state)` is called to persist it; `onFinish(result)` when it ends or you end it.
 * Result: {rounds, work_s, total_s, count} (count is AMRAP rounds tapped).
 * `kind` stations runs a circuit one move at a time; `logMove(round, move)` returns the field for the count of the
 * move that just finished, which stays up while the next one runs.
 * With `single`, it's one exercise done in timed sets, so rounds read as sets.
 * `entry(round, close)`, for circuits, returns a panel for entering the round just finished; it shows during
 * the rest after each round, in place of the ring, until it's closed or the next round starts.
 * `moves(round, phase)` lists what to do in a round as [{name, detail}]; it stays on screen while the timer runs, and
 * shows the coming round's during the count-in and rests.
 */
export function openRoundTimer({ title, subtitle = '', kind = 'rounds', phases, saved = null, onChange, onFinish, entry = null, moves = null, logMove = null, single = false }) {
  open?.close(false);
  unlockAudio();
  const t = saved || newTimer({ now: Date.now(), phases });
  let muted = !!t.muted, wake = null, beeped = -1, int = null;
  const persist = () => onChange?.(t);
  const awake = async (on) => { try { if (on && !wake) wake = await navigator.wakeLock?.request('screen'); else if (!on && wake) { const l = wake; wake = null; await l.release(); } } catch { wake = null; } };

  const svg = svgRing(C, 0, false), arc = svg.lastChild;
  const num = h('b'), sub = h('span'), label = h('h1'), pill = h('span', { class: 'run-side' });
  const dots = h('div', { class: 'run-segs', 'aria-hidden': 'true' });
  const nextB = h('b');
  const muteB = h('button', { class: 'icon-btn run-mute' });
  const pauseB = h('button', { class: 'btn outline-light' });
  const midB = h('button', { class: 'btn light' });
  const leftB = h('button', { class: 'btn outline-light' }, '+30 s');
  const entryBox = h('div', { class: 'run-entry', hidden: true });
  const movesBox = h('div', { class: 'run-moves', role: 'group', 'aria-label': 'Exercises', hidden: true });
  let movesKey = null;
  const logBox = h('div', { class: 'run-log', hidden: true });
  let logKey = null;
  const miniNum = h('b', { class: 'run-mini', 'aria-hidden': 'true' });
  let entryRound = null, entryClosed = null;
  const root = h('div', { class: 'stretch-run round-run', role: 'dialog', 'aria-label': `${title} timer` },
    h('div', { class: 'run-top' }, muteB, h('span', { class: 'run-title' }, h('span', { style: { fontWeight: 600 } }, title), subtitle ? h('span', { class: 'tiny' }, subtitle) : null),
      h('button', { class: 'btn sm outline-light', onclick: () => finish(true) }, 'End')),
    h('div', { class: 'run-name' }, label, pill, miniNum),
    entryBox, movesBox,
    h('div', { class: 'run-ring', role: 'timer', 'aria-live': 'off' }, svg, h('span', { class: 'run-num' }, num, sub)),
    dots, logBox,
    h('div', { class: 'run-next' }, h('span', { class: 'tiny' }, 'Next'), nextB),
    h('div', { class: 'run-ctl' }, leftB, pauseB, midB));
  document.body.append(root);
  const stations = kind === 'stations';
  root.classList.toggle('stations', stations);
  const moveName = (p) => moves?.(p.round, p)?.[0]?.name || `Round ${p.round}`;
  const moveCount = stations ? new Set(t.phases.filter((p) => p.kind === 'work').map((p) => p.move)).size : 0;
  const roundCount = Math.max(1, ...t.phases.map((p) => p.round || 1));

  const pushNext = () => {
    cancelRestPush();
    const st = timerNow(t, Date.now());
    if (t.pauseAt || st.done || st.left == null || st.left < 3) return;
    const nx = t.phases[st.idx + 1];
    scheduleRestPush(st.left - 0.4, { title: !nx || nx.kind === 'log' ? `${title} done` : stations && nx.kind === 'work' ? (single ? `${title}, set ${nx.round}` : moveName(nx)) : nx.kind === 'rest' ? `Rest ${fmtHold(nx.secs)}` : kind === 'emom' ? `Minute ${nx.round}` : `Round ${nx.round}`,
      body: `${title}. Tap to go back.` });
  };
  const sound = (fn) => { const a = alarmSettings(); if (!muted && a.sound) fn(a); if (a.vibrate) navigator.vibrate?.(150); };

  function paint() {
    const now = Date.now();
    const ev = advanceTimer(t, now);
    if (ev.length) {
      persist();
      if (ev.some(e => e.type === 'done')) { sound(() => ring(false)); finish(false); return; }
      sound(() => ring(false));
      beeped = -1; pushNext();
    }
    const st = timerNow(t, now);
    const p = st.phase;
    const wd = workDone(t, now);
    if (p.secs != null && st.left <= 3.05 && st.left > 0 && Math.ceil(st.left) !== beeped) { beeped = Math.ceil(st.left); sound((a) => playTone('beeps', a.volume)); }
    const open = p.secs == null;
    num.textContent = open ? fmtHold(Math.floor(st.into)) : fmtHold(Math.ceil(st.left));
    sub.textContent = t.pauseAt ? 'paused' : p.kind === 'lead' ? 'get ready' : p.kind === 'rest' ? (p.between === 'moves' ? 'switch' : 'rest') : open ? 'elapsed' : 'work';
    arc.setAttribute('stroke', p.kind === 'work' ? '#FF914D' : '#B8C6DC');
    arc.setAttribute('stroke-dashoffset', (C * (open ? 0 : 1 - st.left / p.secs)).toFixed(1));
    const nx = t.phases[st.idx + 1];
    label.textContent = kind === 'amrap' ? `${t.count || 0} round${t.count === 1 ? '' : 's'}` : kind === 'fortime' ? 'For time'
      : `${kind === 'emom' ? 'Minute' : 'Round'} ${p.round || 1} of ${wd.total}`;
    if (stations) label.textContent = p.kind === 'log' ? (single ? 'All sets done' : 'All moves done') : `${single ? 'Set' : 'Round'} ${nx && p.kind === 'rest' ? nx.round : p.round} of ${roundCount}`;
    pill.textContent = p.kind === 'lead' ? 'Get ready' : p.kind === 'rest' ? 'Rest' : kind === 'amrap' ? `${fmtHold(p.secs)} cap` : 'Work';
    dots.replaceChildren(...(wd.total <= 40 ? Array.from({ length: wd.total }, (_, i) => h('span', { class: i < wd.finished ? 'done' : i === wd.finished && p.kind === 'work' ? 'now' : '' })) : []));
    nextB.textContent = !nx ? (open ? 'Tap Done when you finish' : 'Last one, then done')
      : nx.kind === 'rest' ? `Rest ${fmtHold(nx.secs)}${t.phases[st.idx + 2] ? `, then ${kind === 'emom' ? 'minute' : 'round'} ${t.phases[st.idx + 2].round}` : ''}`
      : `${kind === 'emom' ? 'Minute' : 'Round'} ${nx.round}`;
    if (stations) {
      const up = t.phases.slice(st.idx + 1).find((x) => x.kind === 'work');
      const now_ = p.kind === 'work' ? p : up;
      pill.textContent = p.kind === 'log' ? 'Log the last one' : `${p.kind === 'work' ? '' : p.kind === 'lead' ? 'Get ready · ' : p.between === 'moves' ? 'Switch · ' : 'Rest · '}Move ${now_.move + 1} of ${moveCount}`;
      if (single && p.kind !== 'log') pill.textContent = p.kind === 'work' ? 'As many reps as you can' : p.kind === 'lead' ? 'Get ready' : 'Rest';
      const then = p.kind === 'work' ? up : t.phases.slice(st.idx + 1).filter((x) => x.kind === 'work')[1];
      nextB.textContent = then && single ? `${p.kind === 'work' && nx?.kind === 'rest' ? `Rest ${fmtHold(nx.secs)}, then set` : 'Set'} ${then.round}` : then ? `${moveName(then)}${then.round !== now_.round ? `, round ${then.round}` : ''}` : 'Last one, then done';
      root.classList.toggle('logging', p.kind === 'log');
      const lw = logMove ? lastWork(t, now) : null, lk = lw ? `${lw.round}:${lw.move}` : null;
      if (lk !== logKey) { logKey = lk; const el = lw ? logMove(lw.round, lw.move) : null; logBox.replaceChildren(...(el ? [el] : [])); logBox.hidden = !el; }
    }
    const nw = p.kind === 'work' ? p : t.phases.slice(st.idx + 1).find((x) => x.kind === 'work');
    const mvs = (stations && !nw ? [] : moves?.(p.kind === 'work' ? p.round || 1 : nx?.round || 1, nw)) || [];
    const key = JSON.stringify(mvs);
    if (key !== movesKey) {
      movesKey = key;
      movesBox.hidden = !mvs.length; root.classList.toggle('has-list', mvs.length > 1);
      movesBox.replaceChildren(...mvs.map((m) => h('div', { class: 'run-mv' }, h('b', null, m.name), m.detail ? h('span', null, m.detail) : null)));
    }
    // When rounds alternate exercises, say which one is coming.
    if (!stations && nx?.kind === 'work' && p.kind === 'work') { const up = moves?.(nx.round) || []; if (up.length === 1 && up[0].name !== mvs[0]?.name) nextB.textContent += `, ${up[0].name}`; }
    pauseB.textContent = t.pauseAt ? 'Resume' : 'Pause';
    midB.textContent = kind === 'amrap' && p.kind === 'work' ? '+1 round' : kind === 'fortime' && p.kind === 'work' ? 'Done' : p.kind === 'log' ? 'Finish' : p.kind === 'rest' && p.between === 'moves' ? 'Skip' : p.kind === 'rest' ? 'Skip rest' : p.kind === 'lead' ? 'Start now' : 'Next';
    // Circuits: the round's numbers during the rest after it.
    if (entry && p.kind === 'rest' && p.round && entryClosed !== p.round) {
      if (entryRound !== p.round) {
        entryRound = p.round;
        const el = entry(p.round, () => { entryClosed = p.round; entryRound = null; entryBox.hidden = true; root.classList.remove('entry-on'); paint(); });
        entryBox.replaceChildren(...(el ? [el] : []));
        entryBox.hidden = !el; root.classList.toggle('entry-on', !!el);
      }
      if (!entryBox.hidden) { label.textContent = `Rest · round ${p.round} done`; miniNum.textContent = num.textContent; }
    } else if (entryRound !== null) { entryRound = null; entryBox.hidden = true; entryBox.replaceChildren(); root.classList.remove('entry-on'); }
    muteB.replaceChildren(icon(muted ? 'muted' : 'sound', 20));
    muteB.setAttribute('aria-label', muted ? 'Bell off' : 'Bell on'); muteB.setAttribute('aria-pressed', String(!muted));
    root.querySelector('.run-ring').setAttribute('aria-label', `${num.textContent} ${sub.textContent}, ${label.textContent}`);
  }

  pauseB.onclick = () => { const now = Date.now(); if (t.pauseAt) { resumeTimer(t, now); pushNext(); } else { pauseTimer(t, now); cancelRestPush(); } persist(); paint(); };
  leftB.onclick = () => { extendTimer(t, 30); persist(); pushNext(); paint(); };
  muteB.onclick = () => { muted = !muted; t.muted = muted; persist(); paint(); };
  midB.onclick = () => {
    const now = Date.now(), st = timerNow(t, now);
    if (kind === 'amrap' && st.phase?.kind === 'work') { t.count = (t.count || 0) + 1; persist(); paint(); return; }
    const ev = skipPhase(t, now);
    persist();
    if (ev.some(e => e.type === 'done')) { finish(false); return; }
    sound(() => ring(false)); pushNext(); paint();
  };

  function result() {
    const now = Date.now();
    const wd = workDone(t, now);
    const st = timerNow(t, now);
    // A round counts once you're past half of it.
    const partial = st.phase?.kind === 'work' && st.phase.secs && st.into >= st.phase.secs / 2 ? 1 : 0;
    return { rounds: wd.finished + partial, work_s: workSeconds(t, now), total_s: Math.round(Math.min(st.total, t.phases.reduce((a, p) => a + (p.secs || 0), 0) || st.total)), count: t.count || 0, timer: t };
  }
  function finish(early) {
    const r = result();
    close(true);
    onFinish?.({ ...r, early });
  }
  function close(clear) {
    clearInterval(int); int = null; awake(false); cancelRestPush(); root.remove(); document.removeEventListener('visibilitychange', onVis);
    if (open?.root === root) open = null;
    if (clear) onChange?.(null);
  }
  const onVis = () => { if (document.visibilityState === 'visible') { wake = null; awake(true); paint(); } };
  document.addEventListener('visibilitychange', onVis);
  awake(true);
  persist();
  pushNext();
  paint();
  int = setInterval(paint, 200);
  open = { root, close };
  return open;
}
