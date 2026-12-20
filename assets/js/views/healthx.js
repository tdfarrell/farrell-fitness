// Health detail screens: blood pressure, one lab marker over time, and the doctor visit summary (printable).
import { h, icon, fmt0, fmt1, todayISO, shortDate, relDay, toast } from '../ui.js';
import { get, post } from '../api.js';
import { state, loadSummary, wUnit, toDisplayW, trendKgOn, imperial } from '../store.js';
import { pageHead, loading } from '../components.js';
import { chart } from '../charts.js';
import { addDays } from '../tdee.js';
import { mean, weekStart } from '../stats.js';

export async function render(root, params) {
  if (params[0] === 'bp') return renderBP(root);
  if (params[0] === 'lab') return renderLab(root, decodeURIComponent(params[1] || ''));
  if (params[0] === 'doctor') return renderDoctor(root);
}

/* ---------- blood pressure ---------- */

/** ACC/AHA category for one reading. */
export function bpCategory(sys, dia) {
  if (sys >= 140 || dia >= 90) return { key: 'stage2', label: 'Stage 2', cls: 'bad' };
  if (sys >= 130 || dia >= 80) return { key: 'stage1', label: 'Stage 1', cls: 'warn' };
  if (sys >= 120) return { key: 'elevated', label: 'Elevated', cls: '' };
  return { key: 'normal', label: 'Normal', cls: 'ok' };
}

/** Weekly averages (Monday weeks) of blood pressure readings. */
export function bpWeekly(readings) {
  const by = new Map();
  for (const r of readings) {
    const w = weekStart(r.date);
    if (!by.has(w)) by.set(w, []);
    by.get(w).push(r);
  }
  return [...by.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([week, rs]) => ({ week, sys: mean(rs.map(r => r.value)), dia: mean(rs.map(r => r.value2)), n: rs.length }));
}

let bpSpan = 90;
const sgn = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`;
/** About n evenly spaced labels, always the last, never two crowded together. */
export function spaced(labels, n) {
  const k = Math.max(1, Math.ceil(labels.length / n));
  const out = labels.filter((_, i) => i % k === 0 && labels.length - 1 - i >= k / 2);
  return labels.length ? [...out, labels[labels.length - 1]] : out;
}
async function renderBP(root) {
  root.replaceChildren(loading());
  const [{ measurements }, hd] = await Promise.all([get('measurements', { kind: 'bp' }), get('health').catch(() => ({ items: [] }))]);
  const all = measurements.filter(m => m.value2 != null);
  const today = todayISO();
  const from = addDays(today, -bpSpan + 1);
  const inSpan = all.filter(m => m.date >= from);
  const latest = all[all.length - 1];
  const last30 = all.filter(m => m.date >= addDays(today, -29));
  const prev30 = all.filter(m => m.date < addDays(today, -29) && m.date >= addDays(today, -59));
  const avg = (rs) => (rs.length ? [Math.round(mean(rs.map(r => r.value))), Math.round(mean(rs.map(r => r.value2)))] : null);
  const a30 = avg(last30), p30 = avg(prev30);
  const weeks = bpWeekly(inSpan);
  const cats = { normal: 0, elevated: 0, stage1: 0, stage2: 0 };
  last30.forEach(r => { cats[bpCategory(r.value, r.value2).key]++; });
  const refresh = () => renderBP(root);

  const sysIn = h('input', { class: 'input', inputmode: 'numeric', 'aria-label': 'Systolic', placeholder: '120' });
  const diaIn = h('input', { class: 'input', inputmode: 'numeric', 'aria-label': 'Diastolic', placeholder: '80' });
  const dateIn = h('input', { class: 'input', type: 'date', value: today, max: today, 'aria-label': 'Date' });
  const addForm = h('form', { class: 'stack', style: { gap: '10px' }, onsubmit: async (e) => {
    e.preventDefault();
    const s = parseFloat(sysIn.value), d = parseFloat(diaIn.value);
    if (!(s > 0 && d > 0)) { toast('Enter both numbers', 'error'); return; }
    try { await post('measurements/save', { date: dateIn.value, kind: 'bp', value: s, value2: d }); toast('Reading saved'); refresh(); }
    catch (err) { toast(err.message, 'error'); }
  } },
    h('div', { class: 'grid-3' }, h('label', { class: 'field' }, 'Systolic', sysIn), h('label', { class: 'field' }, 'Diastolic', diaIn), h('label', { class: 'field' }, 'Date', dateIn)),
    h('button', { class: 'btn primary', type: 'submit' }, 'Save reading'));

  const cat = latest ? bpCategory(latest.value, latest.value2) : null;
  const maxCat = Math.max(1, ...Object.values(cats));
  root.replaceChildren(
    pageHead('Health', 'Blood pressure'),
    h('div', { class: 'stack' },
      h('div', { class: 'row' },
        h('section', { class: 'card grow-2', 'aria-label': 'Latest' },
          h('div', { class: 'card-head' }, h('h2', null, 'Latest'), cat ? h('span', { class: 'tag ' + cat.cls }, cat.label) : null),
          latest ? h('span', { class: 'num', style: { fontSize: '46px' } }, `${fmt0(latest.value)}/${fmt0(latest.value2)}`, h('span', { class: 'unit' }, ' mmHg')) : h('p', { class: 'note' }, 'No readings yet. Add one below.'),
          latest ? h('span', { class: 'small muted' }, relDay(latest.date)) : null,
          a30 ? h('div', { class: 'grid-2', style: { borderTop: '1px solid var(--rule)', paddingTop: '12px' } },
            h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, `${a30[0]}/${a30[1]}`), h('span', { class: 'label' }, `30-day average, ${last30.length} readings`)),
            p30 ? h('div', { class: 'stat' }, h('span', { class: 'num', style: { fontSize: '24px' } }, `${sgn(a30[0] - p30[0])}/${sgn(a30[1] - p30[1])}`),
              h('span', { class: 'label' }, 'vs the 30 days before')) : null) : null),
        h('section', { class: 'card grow-3', 'aria-label': 'Weekly averages' },
          h('div', { class: 'card-head' }, h('h2', null, 'Weekly averages'),
            h('div', { class: 'segmented', role: 'tablist', 'aria-label': 'Range' }, [[30, '30 days'], [90, '90 days'], [365, '1 year']].map(([d, l]) =>
              h('button', { role: 'tab', 'aria-selected': String(bpSpan === d), onclick: () => { bpSpan = d; refresh(); } }, l)))),
          weeks.length > 1 ? chart({ n: weeks.length, w: 640, h: 220, yMin: 60, yMax: Math.max(150, ...weeks.map(w => w.sys + 5)),
            lines: [{ values: weeks.map(w => w.sys), color: 'var(--primary)', endDot: true }, { values: weeks.map(w => w.dia), color: 'var(--kcal)', endDot: true },
              { values: weeks.map(() => 120), color: 'var(--dot)', width: 1, dash: '4 4' }, { values: weeks.map(() => 80), color: 'var(--dot)', width: 1, dash: '4 4' }],
            xLabels: spaced(weeks.map((w, i) => ({ i, text: shortDate(w.week).split(', ').slice(1).join(', ') })), 5),
            yFormat: fmt0, label: `Weekly average blood pressure: ${weeks.map(w => `${fmt0(w.sys)}/${fmt0(w.dia)}`).join(', ')}` })
            : h('p', { class: 'note' }, 'Readings from two or more weeks draw a chart here.'),
          h('div', { class: 'legend' }, h('span', null, h('i', { style: { background: 'var(--primary)' } }), 'Systolic'), h('span', null, h('i', { style: { background: 'var(--kcal)' } }), 'Diastolic'),
            h('span', null, h('i', { style: { background: 'var(--dot)' } }), '120 and 80')))),
      h('div', { class: 'row' },
        h('section', { class: 'card grow-2', 'aria-label': 'Readings by category' },
          h('h2', null, 'Readings by category'), h('p', { class: 'small muted' }, 'Last 30 days, ACC/AHA categories'),
          [['normal', 'Normal', 'Under 120 and under 80', 'var(--green)'], ['elevated', 'Elevated', '120–129 and under 80', 'var(--dot)'], ['stage1', 'Stage 1', '130–139 or 80–89', 'var(--kcal)'], ['stage2', 'Stage 2', '140+ or 90+', 'var(--red)']].map(([k, l, r, c]) =>
            h('div', { class: 'bp-cat' }, h('span', { style: { fontWeight: 600 } }, l, h('span', { class: 'tiny muted', style: { display: 'block', fontWeight: 400 } }, r)),
              h('span', { class: 'meter', role: 'img', 'aria-label': `${l}: ${cats[k]} readings` }, h('span', { style: { width: `${(cats[k] / maxCat) * 100}%`, background: c } })),
              h('span', { class: 'num', style: { fontSize: '20px', textAlign: 'right' } }, String(cats[k]))))),
        h('section', { class: 'card grow-3', 'aria-label': 'Add a reading' }, h('h2', null, 'Add a reading'), addForm)),
      h('section', { class: 'card', 'aria-label': 'Recent readings' },
        h('h2', null, 'Recent readings'),
        all.length ? h('div', { class: 'list' }, [...all].reverse().slice(0, 20).map(r => {
          const c = bpCategory(r.value, r.value2);
          return h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, `${fmt0(r.value)}/${fmt0(r.value2)} mmHg`), h('span', { class: 'small muted' }, relDay(r.date))),
            h('span', { class: 'tag ' + c.cls }, c.label));
        })) : h('p', { class: 'note' }, 'No readings yet.'))));
}

/* ---------- one lab marker over time ---------- */

async function renderLab(root, marker) {
  root.replaceChildren(loading());
  const { labs } = await get('labs');
  const markers = [...new Set(labs.map(l => l.marker))].sort();
  if (!marker || !markers.includes(marker)) marker = markers[0] || '';
  const rows = labs.filter(l => l.marker === marker).sort((a, b) => (a.date < b.date ? -1 : 1));
  const last = rows[rows.length - 1];
  const first = rows[0];
  const lo = rows.map(r => r.ref_low).find(v => v != null) ?? null;
  const hi = rows.map(r => r.ref_high).find(v => v != null) ?? null;
  const status = (r) => (r.ref_low != null && r.value < r.ref_low ? 'Low' : r.ref_high != null && r.value > r.ref_high ? 'High' : 'In range');
  // Med changes from your meds list (start dates), shown as notes beside the chart.
  const chips = h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Marker' }, markers.map(m => h('a', { class: 'chip', href: `#/health/lab/${encodeURIComponent(m)}`, 'aria-pressed': String(m === marker) }, m)));
  const others = markers.filter(m => m !== marker).map(m => {
    const rs = labs.filter(l => l.marker === m).sort((a, b) => (a.date < b.date ? -1 : 1));
    const v = rs[rs.length - 1];
    return h('a', { class: 'list-row linkish', href: `#/health/lab/${encodeURIComponent(m)}` },
      h('div', { class: 'main' }, h('span', { class: 'title' }, m), h('span', { class: 'tiny', style: { fontWeight: 600, color: status(v) === 'In range' ? 'var(--green)' : 'var(--warn-ink)' } }, status(v))),
      rs.length > 1 ? sparkline(rs.map(r => r.value)) : null,
      h('span', { class: 'num', style: { fontSize: '20px' } }, fmtLab(v.value), h('span', { class: 'tiny muted' }, ` ${v.unit || ''}`)));
  });
  root.replaceChildren(
    pageHead('Health · Labs', 'Lab trends', [h('a', { class: 'btn sm ghost', href: '#/health/labs' }, 'All results')]),
    !rows.length ? h('section', { class: 'card' }, h('p', { class: 'note' }, 'Add lab results to see each marker over time.'), h('a', { class: 'btn', href: '#/health/labs' }, 'Add results')) :
    h('div', { class: 'stack' }, chips,
      h('div', { class: 'row' },
        h('section', { class: 'card grow-3', 'aria-label': `${marker} trend` },
          h('div', { class: 'card-head' }, h('h2', null, marker), h('span', { class: 'tag ' + (status(last) === 'In range' ? 'ok' : 'warn') }, status(last) === 'In range' ? 'In range' : status(last) === 'High' ? 'Above range' : 'Below range')),
          h('span', { class: 'small muted' }, lo != null || hi != null ? `Reference: ${lo != null && hi != null ? `${fmtLab(lo)}–${fmtLab(hi)}` : lo != null ? `${fmtLab(lo)} or more` : `under ${fmtLab(hi)}`} ${last.unit || ''}` : 'No reference range entered'),
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' } }, h('span', { class: 'num', style: { fontSize: '44px' } }, fmtLab(last.value), h('span', { class: 'unit' }, ` ${last.unit || ''}`)),
            rows.length > 1 ? h('span', { class: 'small', style: { fontWeight: 600 } }, `${last.value >= first.value ? 'up' : 'down'} ${fmtLab(Math.abs(last.value - first.value))} since ${shortDate(first.date).split(', ').slice(1).join(', ')}`) : null),
          rows.length > 1 ? chart({ n: rows.length, w: 640, h: 220, lines: [{ values: rows.map(r => r.value), color: 'var(--primary)', endDot: true }, ...(lo != null ? [{ values: rows.map(() => lo), color: 'var(--green)', width: 1, dash: '4 4' }] : []),
              ...(hi != null ? [{ values: rows.map(() => hi), color: 'var(--green)', width: 1, dash: '4 4' }] : [])], dots: [{ values: rows.map(r => r.value), color: 'var(--primary)' }],
            xLabels: rows.map((r, i) => ({ i, text: new Date(r.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) })), yFormat: fmtLab, label: `${marker} by panel: ${rows.map(r => r.value).join(', ')}` })
            : h('p', { class: 'note' }, 'A second panel with this marker draws a trend here.'),
          h('p', { class: 'small muted' }, 'Dashed lines mark the reference range.')),
        h('section', { class: 'card grow-2', 'aria-label': 'Every panel' },
          h('h2', null, 'Every panel'),
          h('div', { class: 'list' }, [...rows].reverse().map((r, i, a) => {
            const prev = a[i + 1];
            return h('div', { class: 'list-row' }, h('div', { class: 'main' }, h('span', { class: 'title' }, shortDate(r.date)), r.note ? h('span', { class: 'small muted' }, r.note) : null),
              h('span', { class: 'num', style: { fontSize: '20px' } }, fmtLab(r.value)),
              prev ? h('span', { class: 'small', style: { fontWeight: 600, minWidth: '48px', textAlign: 'right' } }, `${r.value - prev.value >= 0 ? '+' : '−'}${fmtLab(Math.abs(r.value - prev.value))}`) : h('span', { class: 'small muted', style: { minWidth: '48px', textAlign: 'right' } }, 'first'));
          })))),
      others.length ? h('section', { class: 'card', 'aria-label': 'All markers' }, h('h2', null, 'All markers'), h('div', { class: 'list' }, others)) : null));
}

const fmtLab = (v) => (v == null ? '-' : Math.abs(v) >= 100 ? fmt0(v) : String(Math.round(v * 100) / 100));

function sparkline(vals) {
  const lo = Math.min(...vals), hi = Math.max(...vals), n = vals.length;
  const pts = vals.map((v, i) => `${4 + i * (72 / Math.max(1, n - 1))},${26 - ((v - lo) / ((hi - lo) || 1)) * 20}`).join(' ');
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', '80'); s.setAttribute('height', '32'); s.setAttribute('viewBox', '0 0 80 32'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></polyline>`;
  s.style.color = 'var(--primary)'; s.style.flex = 'none';
  return s;
}

/* ---------- doctor visit summary ---------- */

const SECTIONS = [['meds', 'Medications and schedules'], ['bp', 'Blood pressure'], ['weight', 'Weight trend'], ['labs', 'Lab results'], ['glucose', 'Blood sugar'],
  ['training', 'Training and activity'], ['sleep', 'Sleep and recovery']];

async function renderDoctor(root) {
  root.replaceChildren(loading());
  await loadSummary();
  let months = 6;
  let on = { meds: true, bp: true, weight: true, labs: true, glucose: true, training: false, sleep: false };
  try { Object.assign(on, JSON.parse(localStorage.getItem('ff_doc') || '{}')); } catch {}
  const qs = h('textarea', { class: 'input', rows: 4, 'aria-label': 'Questions for my doctor', placeholder: 'Anything you want to ask, printed at the end' });
  try { qs.value = localStorage.getItem('ff_doc_q') || ''; } catch {}
  const periodRow = h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Period' });
  const drawPeriod = () => periodRow.replaceChildren(...[[3, '3 months'], [6, '6 months'], [12, '12 months']].map(([m, l]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(months === m), onclick: () => { months = m; drawPeriod(); } }, l)));
  drawPeriod();
  root.replaceChildren(
    pageHead('Health', 'Doctor visit summary'),
    h('div', { class: 'stack', style: { maxWidth: '640px' } },
      h('section', { class: 'card', 'aria-label': 'Period' }, h('h2', null, 'Period'), periodRow),
      h('section', { class: 'card', 'aria-label': 'Include' }, h('h2', null, 'Include'),
        SECTIONS.map(([k, l]) => h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: !!on[k], onchange: (e) => { on[k] = e.target.checked; } }), h('span', { style: { fontWeight: 600 } }, l)))),
      h('section', { class: 'card', 'aria-label': 'Questions' }, h('h2', null, 'Questions for my doctor'), qs),
      h('button', { class: 'btn primary', onclick: async () => {
        try { localStorage.setItem('ff_doc', JSON.stringify(on)); localStorage.setItem('ff_doc_q', qs.value); } catch {}
        await openPrintable({ months, on, questions: qs.value.trim() });
      } }, icon('report', 18), 'Make the summary'),
      h('p', { class: 'note small' }, 'Opens a print-ready page. Choose Save as PDF in the print dialog to keep a copy. Nothing is sent anywhere.')));
}

async function openPrintable({ months, on, questions }) {
  const today = todayISO();
  const from = addDays(today, -Math.round(months * 30.4));
  const [hd, labsR, bpR, gl, waist] = await Promise.all([get('health'), get('labs'), get('measurements', { kind: 'bp' }), get('glucose', { from }).catch(() => ({ readings: [] })),
    get('measurements', { kind: 'waist' }).catch(() => ({ measurements: [] }))]);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const md = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const name = state.user?.display_name || state.user?.username || '';
  const parts = [];
  if (on.meds) {
    const items = hd.items.filter(i => i.active);
    parts.push(`<section><h2>Medications and supplements</h2>${items.length ? `<table><thead><tr><th>Name</th><th>Dose</th><th>Schedule</th><th>Supply</th></tr></thead><tbody>${items.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(i.dose)}</td><td>${esc(schedText(i))}</td><td>${i.supply_days != null ? `${i.supply_days} days left` : ''}</td></tr>`).join('')}</tbody></table>` : '<p>None recorded.</p>'}</section>`);
  }
  if (on.bp) {
    const rs = bpR.measurements.filter(m => m.date >= from && m.value2 != null);
    const w = bpWeekly(rs);
    const a = rs.length ? `${Math.round(mean(rs.map(r => r.value)))}/${Math.round(mean(rs.map(r => r.value2)))}` : null;
    const last30 = rs.filter(r => r.date >= addDays(today, -29));
    parts.push(`<section><h2>Blood pressure</h2>${rs.length ? `<p>${rs.length} readings. Average <b>${a}</b> over the period${last30.length ? `; <b>${Math.round(mean(last30.map(r => r.value)))}/${Math.round(mean(last30.map(r => r.value2)))}</b> in the last 30 days` : ''}.</p>${w.length > 1 ? svgLines([w.map(x => x.sys), w.map(x => x.dia)], ['#00275B', '#E06A1F'], 'Weekly average blood pressure') + '<p class="muted">Weekly averages. Dark line systolic, orange diastolic.</p>' : ''}` : '<p>No readings in this period.</p>'}</section>`);
  }
  if (on.weight) {
    const ser = (state.model?.series || []).filter(x => x.date >= from && x.trend != null);
    const wv = waist.measurements.filter(m => m.date >= from);
    parts.push(`<section><h2>Weight</h2>${ser.length > 1 ? `<p>Trend weight <b>${fmt1(toDisplayW(ser[ser.length - 1].trend))} ${wUnit()}</b>, ${ser[ser.length - 1].trend <= ser[0].trend ? 'down' : 'up'} ${fmt1(Math.abs(toDisplayW(ser[ser.length - 1].trend - ser[0].trend)))} ${wUnit()} since ${md(ser[0].date)}.${wv.length > 1 ? ` Waist ${fmt1(imperial() ? wv[wv.length - 1].value / 2.54 : wv[wv.length - 1].value)} ${imperial() ? 'in' : 'cm'}.` : ''}</p>${svgLines([thin(ser.map(x => toDisplayW(x.trend)), 60)], ['#00275B'], 'Trend weight')}` : '<p>Not enough weigh-ins in this period.</p>'}</section>`);
  }
  if (on.labs) {
    const panels = [...new Set(labsR.labs.map(l => l.date))].sort().reverse().slice(0, 3);
    const markers = [...new Set(labsR.labs.filter(l => panels.includes(l.date)).map(l => l.marker))];
    const val = (m, d) => labsR.labs.find(l => l.marker === m && l.date === d);
    parts.push(`<section><h2>Lab results</h2>${panels.length ? `<table><thead><tr><th>Marker</th>${panels.map(d => `<th class="r">${md(d)}</th>`).join('')}<th class="r">Reference</th></tr></thead><tbody>${markers.map(m => {
      const ref = labsR.labs.find(l => l.marker === m && (l.ref_low != null || l.ref_high != null));
      const r = ref ? (ref.ref_low != null && ref.ref_high != null ? `${ref.ref_low}–${ref.ref_high}` : ref.ref_low != null ? `≥ ${ref.ref_low}` : `< ${ref.ref_high}`) + ` ${esc(ref.unit || '')}` : '';
      return `<tr><td>${esc(m)}</td>${panels.map(d => { const v = val(m, d); const out = v && ((v.ref_low != null && v.value < v.ref_low) || (v.ref_high != null && v.value > v.ref_high)); return `<td class="r">${v ? (out ? `<b>${v.value}</b> *` : v.value) : ''}</td>`; }).join('')}<td class="r">${r}</td></tr>`;
    }).join('')}</tbody></table><p class="muted">* outside the reference range</p>` : '<p>No lab results.</p>'}</section>`);
  }
  if (on.glucose) {
    const rs = gl.readings || [];
    const fasting = rs.filter(r => r.context === 'fasting');
    parts.push(`<section><h2>Blood sugar</h2>${rs.length ? `<p>${rs.length} readings.${fasting.length ? ` Fasting average ${Math.round(mean(fasting.map(r => r.mg_dl)))} mg/dL (range ${Math.min(...fasting.map(r => r.mg_dl))}–${Math.max(...fasting.map(r => r.mg_dl))}).` : ''} Overall ${Math.min(...rs.map(r => r.mg_dl))}–${Math.max(...rs.map(r => r.mg_dl))} mg/dL.</p>` : '<p>No readings in this period.</p>'}</section>`);
  }
  if (on.training || on.sleep) {
    const days = (state.summary?.days || []).filter(d => d.date >= from);
    const weeks = Math.max(1, days.length / 7);
    const lifts = (state.summary?.lift_days || []).filter(d => d >= from && d <= today).length;
    const steps = mean(days.map(d => d.ah?.steps ?? null));
    if (on.training) parts.push(`<section><h2>Training and activity</h2><p>About ${fmt1(lifts / weeks)} strength sessions a week.${steps ? ` Average ${fmt0(steps)} steps a day.` : ''}</p></section>`);
    if (on.sleep) {
      const sl = mean(days.map(d => d.whoop?.sleep_hours ?? null)), rec = mean(days.map(d => d.whoop?.recovery ?? null)), rhr = mean(days.map(d => d.whoop?.rhr ?? null));
      parts.push(`<section><h2>Sleep and recovery</h2><p>${sl ? `Average sleep ${fmt1(sl)} hours.` : ''}${rhr ? ` Resting heart rate ${fmt0(rhr)}.` : ''}${rec ? ` WHOOP recovery ${fmt0(rec)}%.` : ''}${!sl && !rhr ? 'No data in this period.' : ''}</p></section>`);
    }
  }
  if (questions) parts.push(`<section><h2>Questions</h2><ol>${questions.split(/\n+/).filter(Boolean).map(q => `<li>${esc(q)}</li>`).join('')}</ol></section>`);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Health summary ${md(today)}</title><style>
    body{font:12pt/1.4 Barlow,system-ui,sans-serif;color:#16202B;margin:0;padding:36px 44px}h1{font:700 26pt/1 'Barlow Condensed',sans-serif;margin:0}
    header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #16202B;padding-bottom:8px;margin-bottom:14px}
    h2{font-size:14pt;color:#00275B;border-bottom:2px solid #00275B;padding-bottom:3px;margin:16px 0 8px}table{width:100%;border-collapse:collapse}
    th,td{text-align:left;padding:5px 6px;border-bottom:1px solid #D3DAE2;font-size:11pt}th{font-size:10pt;color:#4E5B69;border-bottom:1.5px solid #16202B}.r{text-align:right}
    .muted{color:#4E5B69;font-size:10pt}section{break-inside:avoid}svg{width:100%;max-width:520px;height:auto}footer{margin-top:20px;font-size:10pt;color:#4E5B69;border-top:1px solid #D3DAE2;padding-top:6px}
    .bar{position:sticky;top:0;background:#E9EDF1;padding:10px;margin:-36px -44px 20px;display:flex;gap:8px}.bar button{font:600 12pt Barlow,sans-serif;padding:8px 14px;border-radius:8px;border:0;background:#00275B;color:#fff}
    @media print{.bar{display:none}body{padding:0}}</style></head><body>
    <div class="bar"><button onclick="print()">Print or save as PDF</button></div>
    <header><div><h1>Health summary${name ? ` for ${esc(name)}` : ''}</h1><div class="muted">${md(from)} to ${md(today)} · prepared ${md(today)}</div></div><div class="muted">Self-recorded at home</div></header>
    ${parts.join('')}<footer>Readings were taken at home and entered by the patient in Farrell Fitness.</footer></body></html>`;
  const win = window.open('', '_blank');
  if (!win) { toast('Allow pop-ups to open the summary', 'error'); return; }
  win.document.open(); win.document.write(html); win.document.close();
}

function thin(vals, n) { if (vals.length <= n) return vals; const step = vals.length / n; return Array.from({ length: n }, (_, i) => vals[Math.floor(i * step)]).concat([vals[vals.length - 1]]); }

function svgLines(series, colors, label) {
  const all = series.flat().filter(v => v != null);
  const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.1 || 1;
  const W = 520, H = 150, L = 40;
  const n = Math.max(...series.map(s => s.length));
  const X = (i) => L + i * ((W - L - 8) / Math.max(1, n - 1));
  const Y = (v) => 10 + ((hi + pad - v) / (hi - lo + 2 * pad)) * (H - 24);
  const ticks = [lo, (lo + hi) / 2, hi];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${ticks.map(t => `<line x1="${L}" x2="${W}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" stroke="#E3E8EE"/><text x="${L - 6}" y="${(Y(t) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#4E5B69">${Math.round(t)}</text>`).join('')}${series.map((s, k) => `<polyline points="${s.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}" fill="none" stroke="${colors[k]}" stroke-width="2.5" stroke-linejoin="round"/>`).join('')}</svg>`;
}

function schedText(i) {
  const f = i.frequency;
  if (f === 'daily') return `Daily, ${i.time_of_day || 'morning'}`;
  if (f === 'twice') return 'Twice a day';
  if (f === 'thrice') return 'Three times a day';
  if (f === 'weekly') return 'Weekly';
  if (f === 'interval') return 'Every few days';
  if (f === 'prn') return 'As needed';
  return f;
}
