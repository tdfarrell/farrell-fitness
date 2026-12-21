// Settings > Calendar sync: a private subscription link for Google, Apple or Outlook, what goes in it, and a way to
// replace the link if it was shared by mistake. The other app fetches the link on its own schedule.
import { h, icon, timeAgo, toast, confirmSheet } from '../ui.js';
import { get, post } from '../api.js';
import { pageHead, loading } from '../components.js';

const WHAT = [
  ['strength', 'Strength', null], ['cardio', 'Cardio', null], ['stretch', 'Stretching', null],
  ['past', 'Past workouts you logged', 'Shown as done, with how long they took'],
  ['blocks', 'Block weeks', 'An all-day note like "Deload week" across the week'],
];

async function copy(text, input) {
  try { await navigator.clipboard.writeText(text); toast('Link copied'); }
  catch { input.select(); toast('Press Ctrl+C or Copy to copy it'); }
}

export async function render(root) {
  root.replaceChildren(loading());
  let link = await get('calendar/link');
  const draw = () => {
    const sw = h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: link.on, 'aria-label': 'Share my training calendar',
      onchange: async (e) => {
        if (!e.target.checked && !(await confirmSheet('Turn off the link?', 'The calendar stops updating in Google and anywhere else you added it. You can make a new link later.', 'Turn off'))) { e.target.checked = true; return; }
        try { link = await post('calendar/link/save', { on: e.target.checked }); toast(link.on ? 'Link made' : 'Link turned off'); draw(); }
        catch (err) { toast(err.message, 'error'); e.target.checked = !e.target.checked; }
      } });
    const urlIn = link.on ? h('input', { class: 'input mono', readonly: true, value: link.url, 'aria-label': 'Calendar link', onfocus: (e) => e.target.select() }) : null;
    const opt = (k, title, sub) => h('label', { class: 'set-row-line' },
      h('span', { class: 'main' }, h('span', { class: 'title' }, title), sub ? h('span', { class: 'small muted' }, sub) : null),
      h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: link.options[k], 'aria-label': title, onchange: async (e) => {
        try { link = await post('calendar/link/save', { options: { [k]: e.target.checked } }); }
        catch (err) { toast(err.message, 'error'); e.target.checked = !e.target.checked; }
      } }));
    const step = (n, title, sub) => h('li', { class: 'tc-step' }, h('span', { class: 'tc-step-n', 'aria-hidden': 'true' }, n),
      h('span', { class: 'main' }, h('span', { class: 'title' }, title), h('span', { class: 'small muted' }, sub)));

    root.replaceChildren(
      pageHead('Settings', 'Calendar sync'),
      h('div', { class: 'stack', style: { maxWidth: '720px' } }, ...[
        h('section', { class: 'card', 'aria-label': 'Calendar link' },
          h('label', { class: 'set-row-line', style: { padding: 0 } },
            h('span', { class: 'main' }, h('span', { class: 'title' }, 'Share my training calendar'),
              h('span', { class: 'small muted' }, 'Makes a private link that Google, Apple or Outlook can subscribe to')), sw),
          link.on ? h('div', { class: 'row tc-link' }, urlIn, h('button', { class: 'btn', onclick: () => copy(link.url, urlIn) }, icon('copy', 18), 'Copy')) : null,
          link.on ? h('p', { class: 'small muted', style: { margin: 0 } }, link.last_used_at ? `Last checked by a calendar app ${timeAgo(link.last_used_at)}.` : 'No calendar app has checked it yet.') : null),
        link.on ? h('section', { class: 'card', 'aria-label': 'Add it to Google Calendar' }, h('h2', null, 'Add it to Google Calendar'),
          h('ol', { class: 'tc-steps' },
            step(1, 'On a computer, open calendar.google.com', 'The Google Calendar phone app can’t add a calendar from a link.'),
            step(2, 'Next to Other calendars, click + then From URL', 'In the left column, under your own calendars.'),
            step(3, 'Paste the link and click Add calendar', 'It shows on your phone too once it’s added.')),
          h('p', { class: 'small muted', style: { margin: 0 } }, 'Apple Calendar: File, New Calendar Subscription. Outlook: Add calendar, Subscribe from web.')) : null,
        link.on ? h('section', { class: 'card', 'aria-label': 'What goes in', style: { gap: 0 } }, h('h2', { style: { marginBottom: '4px' } }, 'What goes in'),
          ...WHAT.map(([k, t, s]) => opt(k, t, s))) : null,
        h('section', { class: 'card', 'aria-label': 'How it works' },
          h('p', { class: 'small', style: { margin: 0 } }, 'Google refreshes subscribed calendars on its own schedule, usually every few hours and sometimes up to a day, so a move in the app can take that long to show. Events are read-only in Google; change them here. Reminders stay in this app.'),
          link.on ? h('p', { class: 'small muted', style: { margin: 0 } }, 'Anyone with the link can see your schedule. If you shared it by mistake, make a new one; the old link stops working.') : null,
          link.on ? h('button', { class: 'btn block', onclick: async () => {
            if (!(await confirmSheet('Make a new link?', 'The old link stops working right away. Remove the calendar from Google and add the new link.', 'Make a new link'))) return;
            link = await post('calendar/link/reset', {}); toast('New link made. Add it to Google again.'); draw();
          } }, 'Make a new link') : null),
      ].filter(Boolean)));
  };
  draw();
}
