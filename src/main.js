import '@fontsource-variable/inter';
import gsap from 'gsap';
import { initHeroScene } from './scene.js';
import { DEALS } from './deals.js';
import { firebaseConfig } from './firebase-config.js';
import {
  startSync, firestoreBackend, newFamilyCode, savedFamilyCode, rememberFamilyCode, readInviteLink, inviteLink,
} from './sync.js';
import { createTracker, initSyncCodePanel } from './synccode.js'; // sync codes (copy/paste sharing)

// =====================================================================
// Data
// =====================================================================
// person:  { id, name, color, role: 'parent' | 'kid' }
// chore:   { id, title, details, requestedBy, assigneeId (null = anyone),
//            due, points, acceptedBy, declines: [{ personId, reason, at }], createdAt }
// history: { id, title, personId, requestedBy, points, at }
const STORAGE_KEY = 'chorepool:v2';
const VIEWER_KEY = 'chorepool:viewer';
const COLORS = ['#0f766e', '#4f46e5', '#c2410c', '#be185d', '#0369a1', '#65a30d', '#7c3aed', '#b45309'];
const EFFORT = { 1: 'Quick', 2: 'Small', 3: 'Medium', 5: 'Big' };
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      return { ...s, people: s.people || [], chores: s.chores || [], history: s.history || [], spent: s.spent || [] };
    }
    // Bring family members over from the first version of the app.
    const old = JSON.parse(localStorage.getItem('chorepool:v1') || 'null');
    if (old?.people?.length) {
      return { people: old.people.map((p) => ({ ...p, role: 'kid' })), chores: [], history: [], spent: [] };
    }
  } catch { /* start fresh */ }
  return { people: [], chores: [], history: [], spent: [] };
}

function saveLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    localStorage.setItem(VIEWER_KEY, viewerId || '');
  } catch { /* storage unavailable */ }
}
function save() {
  saveLocal();
  sync?.push(); // send the change to the family's other devices
  syncTracker?.track(state); // remember when things changed (for sync codes)
}
let syncTracker = null;
let sync = null; // family sharing (see sync.js); null when sharing is off

const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// Was this device already using the app before the Dec 4 launch lock was added?
const usedBeforeLaunchLock = (() => {
  try { return !!JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')?.demoSeeded; } catch { return false; }
})();
let state = load();
let viewerId = (() => { try { return localStorage.getItem(VIEWER_KEY); } catch { return null; } })();

// Philip is always in the family as a kid (the one who does the chores).
const DEFAULT_KID = 'Philip';
(function ensureDefaultKid() {
  let philip = state.people.find((p) => p.name.toLowerCase() === DEFAULT_KID.toLowerCase());
  if (!philip) {
    philip = { id: uid(), name: DEFAULT_KID, role: 'kid', color: COLORS[state.people.length % COLORS.length] };
    state.people.unshift(philip);
  } else {
    philip.role = 'kid';
  }
  if (!viewerId) viewerId = philip.id;

  // Philip's second account: a chore asker (parent role) for trying out the parent screen.
  const ASKER = 'Philip Minecraft';
  const asker = state.people.find((p) => p.name.toLowerCase() === ASKER.toLowerCase());
  if (!asker) {
    state.people.push({ id: uid(), name: ASKER, role: 'parent', color: COLORS[state.people.length % COLORS.length] });
  } else {
    asker.role = 'parent';
  }

  // Dad: a parent who can ask for chores.
  const DAD = 'Dad';
  const dad = state.people.find((p) => p.name.toLowerCase() === DAD.toLowerCase());
  if (!dad) {
    state.people.push({ id: uid(), name: DAD, role: 'parent', color: COLORS[state.people.length % COLORS.length] });
  } else {
    dad.role = 'parent';
  }
  save();
})();
let filter = null;
let justAddedId = null;

// =====================================================================
// Dates (local YYYY-MM-DD strings)
// =====================================================================
const pad = (n) => String(n).padStart(2, '0');
const toStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromStr = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => toStr(new Date());
const addDays = (s, n) => { const d = fromStr(s); d.setDate(d.getDate() + n); return toStr(d); };
const fmtShort = (s) => fromStr(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

function dueInfo(due) {
  if (!due) return null;
  const t = today();
  if (due < t) return { text: `Overdue · ${fmtShort(due)}`, tone: 'danger' };
  if (due === t) return { text: 'Needed today', tone: 'warn' };
  if (due === addDays(t, 1)) return { text: 'Needed tomorrow', tone: '' };
  return { text: `Needed by ${fmtShort(due)}`, tone: '' };
}

// =====================================================================
// People & chore status
// =====================================================================
const personById = (id) => state.people.find((p) => p.id === id);
const nameOf = (id) => personById(id)?.name || 'a former member';
const kids = () => state.people.filter((p) => p.role === 'kid');
const viewer = () => personById(viewerId);
const isParent = () => viewer()?.role === 'parent';
// Parents manage the family. Kids can only do it during first-time setup (before any parent exists).
const canManageFamily = () => isParent() || !state.people.some((p) => p.role === 'parent');

const PARENT_PALETTE = [0x0f766e, 0x5eead4, 0xf5b14c];
const KID_PALETTE = [0x4f46e5, 0xa5b4fc, 0xf472b6];
let heroScene = null;

function notifyInbox() {
  const v = viewer();
  if (!v || v.role !== 'kid') return;
  if ((state.pause && !unlocked) || beforeLaunch()) return; // no popups on the closed screen
  const inbox = inboxFor(v.id);
  if (!inbox.length) return;
  const from = [...new Set(inbox.map((c) => nameOf(c.requestedBy)))].join(' & ');
  showToast(`New: ${inbox.length} ${inbox.length === 1 ? 'request' : 'requests'} from ${from}`);
}

function ensureViewer() {
  if (!personById(viewerId)) {
    viewerId = (state.people.find((p) => p.role === 'parent') || state.people[0])?.id || null;
  }
}

const declinedBy = (c, personId) => c.declines.some((d) => d.personId === personId);

function statusOf(c) {
  if (c.acceptedBy) return 'accepted';
  if (c.assigneeId) return declinedBy(c, c.assigneeId) ? 'declined' : 'waiting';
  const k = kids();
  return k.length && k.every((kid) => declinedBy(c, kid.id)) ? 'declined' : 'waiting';
}

// Requests that show up in a kid's inbox
const inboxFor = (id) =>
  state.chores.filter((c) => !c.acceptedBy && (!c.assigneeId || c.assigneeId === id) && !declinedBy(c, id));
const acceptedBy = (id) => state.chores.filter((c) => c.acceptedBy === id);

const weekEntries = () => {
  const since = addDays(today(), -6);
  return state.history.filter((h) => h.at >= since);
};

// ---------- Parents' weekly chore points ----------
// Each parent gets 10 points a week. Sending a request costs 1. Points come back every Monday.
const WEEKLY_POINTS = 6;
const weekStart = () => {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
  return toStr(d);
};
const nextReset = () => addDays(weekStart(), 7);
const spentThisWeek = (parentId) => state.spent.filter((s) => s.parentId === parentId && s.at >= weekStart());
const pointsLeft = (parentId) =>
  Math.max(0, WEEKLY_POINTS - spentThisWeek(parentId).reduce((sum, s) => sum + (s.amount ?? 1), 0));
const usedDealThisWeek = (parentId, dealId) => spentThisWeek(parentId).some((s) => s.dealId === dealId);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const resetLabel = () => fromStr(nextReset()).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

// =====================================================================
// Small DOM helpers
// =====================================================================
const $ = (sel) => document.querySelector(sel);
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text; // textContent keeps typed text safe
  return node;
}
function button(label, className, onClick, ariaLabel) {
  const b = el('button', className, label);
  b.type = 'button';
  if (ariaLabel) b.setAttribute('aria-label', ariaLabel);
  b.addEventListener('click', onClick);
  return b;
}
const stars = (n) => `${n} ${n === 1 ? 'star' : 'stars'}`;

const ICON_CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

// =====================================================================
// Toast with undo
// =====================================================================
let toastTimer;
function showToast(message, onUndo) {
  const toast = $('#toast');
  const undo = $('#toast-undo');
  $('#toast-msg').textContent = message;
  undo.hidden = !onUndo;
  undo.onclick = () => { onUndo(); hideToast(); };
  toast.hidden = false;
  if (!reduceMotion) gsap.fromTo(toast, { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.25, ease: 'power2.out' });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 6000);
}
function hideToast() { $('#toast').hidden = true; }

function withUndo(message, change) {
  const snapshot = JSON.stringify(state);
  change();
  save();
  render();
  showToast(message, () => { state = JSON.parse(snapshot); save(); render(); });
}

// =====================================================================
// Actions
// =====================================================================
const findChore = (id) => state.chores.find((c) => c.id === id);

function acceptChore(id) {
  const c = findChore(id);
  if (!c) return;
  withUndo(`You accepted "${c.title}"`, () => { c.acceptedBy = viewerId; });
}

function giveBack(id) {
  const c = findChore(id);
  if (!c) return;
  withUndo(`"${c.title}" went back to the inbox`, () => { c.acceptedBy = null; });
}

function completeChore(id) {
  const c = findChore(id);
  if (!c) return;
  withUndo(`"${c.title}" marked done`, () => {
    state.history.unshift({
      id: uid(), title: c.title, personId: c.acceptedBy, requestedBy: c.requestedBy, points: c.points, at: today(),
    });
    state.history = state.history.slice(0, 300);
    state.chores = state.chores.filter((x) => x.id !== id);
  });
}

function deleteChore(id) {
  const c = findChore(id);
  if (!c) return;
  withUndo(`"${c.title}" deleted`, () => { state.chores = state.chores.filter((x) => x.id !== id); });
}

function askAgain(id) {
  const c = findChore(id);
  if (!c) return;
  withUndo(`"${c.title}" sent again`, () => { c.declines = []; });
}

function sendTo(id, assigneeId) {
  const c = findChore(id);
  if (!c) return;
  withUndo(`"${c.title}" sent to ${assigneeId ? nameOf(assigneeId) : 'anyone'}`, () => {
    c.assigneeId = assigneeId;
    c.declines = [];
  });
}

function removePerson(id) {
  const p = personById(id);
  if (!p) return;
  withUndo(`${p.name} removed`, () => {
    state.people = state.people.filter((x) => x.id !== id);
    state.chores.forEach((c) => {
      if (c.assigneeId === id) c.assigneeId = null;
      if (c.acceptedBy === id) c.acceptedBy = null;
      c.declines = c.declines.filter((d) => d.personId !== id);
    });
  });
}

// =====================================================================
// Rendering: chore cards
// =====================================================================
function choreBody(c, extraTags) {
  const main = el('div', 'chore-main');
  main.append(el('div', 'chore-title', c.title));
  if (c.details) main.append(el('p', 'chore-details', c.details));
  const meta = el('div', 'chore-meta');
  if (c.dealTitle) meta.append(el('span', 'tag deal', `Deal: ${c.dealTitle}`));
  extraTags.forEach(([text, tone]) => meta.append(el('span', `tag ${tone || ''}`, text)));
  const due = dueInfo(c.due);
  if (due) meta.append(el('span', `tag ${due.tone}`, due.text));
  meta.append(el('span', 'tag', `${EFFORT[c.points] || 'Effort'} · ${stars(c.points)}`));
  main.append(meta);
  return main;
}

function declineNotes(c) {
  const wrap = el('div', 'notes');
  c.declines.forEach((d) => {
    const note = el('div', 'note');
    note.append(el('strong', null, `${nameOf(d.personId)} said it's too hard`));
    if (d.reason) note.append(el('span', null, `"${d.reason}"`));
    wrap.append(note);
  });
  return wrap;
}

function recipientSelect(c) {
  const select = el('select', 'assign');
  select.setAttribute('aria-label', `Who to ask for "${c.title}"`);
  select.append(new Option('Anyone', ''));
  kids().forEach((k) => select.append(new Option(k.name, k.id)));
  select.value = c.assigneeId || '';
  select.addEventListener('change', () => sendTo(c.id, select.value || null));
  return select;
}

function parentItem(c) {
  const status = statusOf(c);
  const li = el('li', 'chore no-check');
  li.dataset.id = c.id;

  const tags = [[c.assigneeId ? `Asked ${nameOf(c.assigneeId)}` : 'Asked anyone']];
  if (status === 'accepted') tags.unshift([`${nameOf(c.acceptedBy)} is on it`, 'ok']);
  if (status === 'declined') tags.unshift(['Too hard', 'danger']);
  if (status === 'waiting') tags.unshift(['Waiting for reply', 'warn']);

  const main = choreBody(c, tags);
  if (c.declines.length && status !== 'accepted') main.append(declineNotes(c));

  const side = el('div', 'chore-side');
  if (status !== 'accepted') side.append(recipientSelect(c));
  if (status === 'declined') side.append(button('Ask again', 'btn btn-sm btn-ghost', () => askAgain(c.id)));
  const del = button('', 'icon-btn', () => deleteChore(c.id), `Delete "${c.title}"`);
  del.title = 'Delete';
  del.innerHTML = ICON_TRASH;
  side.append(del);

  li.append(main, side);
  return li;
}

function kidInboxItem(c) {
  const li = el('li', 'chore no-check');
  li.dataset.id = c.id;
  const tags = [[`From ${nameOf(c.requestedBy)}`], [c.assigneeId ? 'Just for you' : 'For anyone', c.assigneeId ? 'ok' : '']];
  const side = el('div', 'chore-side');
  side.append(
    button('Too hard', 'btn btn-sm btn-ghost', () => openDecline(c.id), `"${c.title}" is too hard`),
    button('Accept', 'btn btn-sm btn-primary', () => acceptChore(c.id), `Accept "${c.title}"`),
  );
  li.append(choreBody(c, tags), side);
  return li;
}

function kidMineItem(c) {
  const li = el('li', 'chore');
  li.dataset.id = c.id;
  const check = button('', 'check', () => {
    if (reduceMotion) return completeChore(c.id);
    gsap.to(li, { opacity: 0, x: 24, duration: 0.25, ease: 'power2.in', onComplete: () => completeChore(c.id) });
  }, `Mark "${c.title}" done`);
  check.innerHTML = ICON_CHECK;
  const side = el('div', 'chore-side');
  side.append(button('Give back', 'btn btn-sm btn-ghost', () => giveBack(c.id), `Give back "${c.title}"`));
  li.append(check, choreBody(c, [[`From ${nameOf(c.requestedBy)}`]]), side);
  return li;
}

function historyItem(h) {
  const li = el('li', 'chore is-done');
  const check = el('span', 'check');
  check.innerHTML = ICON_CHECK;
  const main = el('div', 'chore-main');
  main.append(el('div', 'chore-title', h.title));
  const meta = el('div', 'chore-meta');
  meta.append(el('span', 'tag', `Done by ${nameOf(h.personId)}`));
  if (h.requestedBy) meta.append(el('span', 'tag', `For ${nameOf(h.requestedBy)}`));
  meta.append(el('span', 'tag', h.at === today() ? 'Today' : fmtShort(h.at)));
  meta.append(el('span', 'tag', stars(h.points)));
  main.append(meta);
  li.append(check, main);
  return li;
}

function emptyState(title, body) {
  const li = el('li', 'empty');
  li.append(el('strong', null, title), el('span', null, body));
  return li;
}

const byDue = (a, b) => {
  if (!a.due !== !b.due) return a.due ? -1 : 1;
  return (a.due || '').localeCompare(b.due || '') || (a.createdAt || '').localeCompare(b.createdAt || '');
};

// =====================================================================
// Rendering: tabs, list, side panels, stats
// =====================================================================
function tabsForRole() {
  const me = viewerId;
  if (isParent()) {
    const count = (s) => state.chores.filter((c) => statusOf(c) === s).length;
    return [
      { id: 'waiting', label: 'Waiting', count: count('waiting') },
      { id: 'accepted', label: 'Accepted', count: count('accepted') },
      { id: 'declined', label: 'Too hard', count: count('declined') },
      { id: 'done', label: 'Done' },
    ];
  }
  return [
    { id: 'inbox', label: 'New', count: inboxFor(me).length },
    { id: 'mine', label: 'My chores', count: acceptedBy(me).length },
    { id: 'done', label: 'Done' },
  ];
}

function renderTabs() {
  const tabs = tabsForRole();
  if (!tabs.some((t) => t.id === filter)) filter = tabs[0].id;
  const wrap = $('#tabs');
  wrap.replaceChildren();
  tabs.forEach((t) => {
    const b = button(t.label, '', () => { filter = t.id; renderTabs(); renderList(); });
    b.setAttribute('aria-pressed', String(t.id === filter));
    if (t.count != null) b.append(el('span', `count${t.id === 'declined' && t.count ? ' alert' : ''}`, String(t.count)));
    wrap.append(b);
  });
}

function renderList() {
  const list = $('#chore-list');
  list.replaceChildren();
  const me = viewerId;

  if (!viewer()) {
    $('#chores-heading').textContent = 'Requests';
    list.append(emptyState('Welcome to Chore Pool', 'Add your family on the right: parents and kids. Then pick who you are at the top.'));
    return;
  }

  if (filter === 'done') {
    const items = (isParent() ? state.history : state.history.filter((h) => h.personId === me)).slice(0, 50);
    if (!items.length) list.append(emptyState('Nothing finished yet', 'Finished chores will show up here.'));
    items.forEach((h) => list.append(historyItem(h)));
    return;
  }

  let items = [];
  if (isParent()) {
    $('#chores-heading').textContent = 'Requests';
    items = state.chores.filter((c) => statusOf(c) === filter).sort(byDue);
    if (!items.length) {
      const empty = {
        waiting: ['No requests waiting', 'Use "Request a chore" to ask for help with a special job.'],
        accepted: ['Nothing in progress', 'Accepted requests will show up here.'],
        declined: ['No "too hard" answers', 'If someone says a job is too hard, you\'ll see why here.'],
      }[filter];
      list.append(emptyState(...empty));
    }
    items.forEach((c) => list.append(parentItem(c)));
  } else {
    $('#chores-heading').textContent = 'Your chores';
    items = (filter === 'inbox' ? inboxFor(me) : acceptedBy(me)).sort(byDue);
    if (!items.length) {
      list.append(filter === 'inbox'
        ? emptyState('No new requests', 'When a parent asks for help, it will show up here.')
        : emptyState('Nothing on your plate', 'Accept a request from the New tab to get started.'));
    }
    items.forEach((c) => list.append(filter === 'inbox' ? kidInboxItem(c) : kidMineItem(c)));
  }

  if (justAddedId && !reduceMotion) {
    const node = list.querySelector(`[data-id="${justAddedId}"]`);
    if (node) gsap.from(node, { opacity: 0, y: -8, duration: 0.35, ease: 'power2.out' });
  }
  justAddedId = null;
}

function renderPeople() {
  const list = $('#people-list');
  list.replaceChildren();
  if (!state.people.length) {
    list.append(el('li', 'people-empty', 'No one yet. Add each family member below.'));
    return;
  }
  const sorted = [...state.people].sort((a, b) => (a.role === b.role ? 0 : a.role === 'parent' ? -1 : 1));
  sorted.forEach((p) => {
    const li = el('li', 'person');
    const avatar = el('span', 'avatar', p.name.trim().charAt(0).toUpperCase());
    avatar.style.background = p.color;
    const info = el('div', 'person-info');
    const nameRow = el('div', 'person-name', p.name);
    nameRow.append(el('span', `role-pill ${p.role}`, p.role === 'parent' ? 'Parent' : 'Kid'));
    let sub = '';
    if (p.role === 'kid') {
      const n = acceptedBy(p.id).length;
      sub = `${n} accepted ${n === 1 ? 'chore' : 'chores'}`;
    } else {
      const n = state.chores.filter((c) => c.requestedBy === p.id).length;
      sub = `${n} open ${n === 1 ? 'request' : 'requests'} · ${pointsLeft(p.id)}/${WEEKLY_POINTS} chore points`;
    }
    info.append(nameRow, el('div', 'person-sub', sub));
    li.append(avatar, info);
    if (canManageFamily()) {
      const remove = button('', 'icon-btn', () => removePerson(p.id), `Remove ${p.name}`);
      remove.title = 'Remove';
      remove.innerHTML = ICON_TRASH;
      li.append(remove);
    }
    list.append(li);
  });
}

function renderWeek() {
  const list = $('#week-list');
  list.replaceChildren();
  const entries = weekEntries();
  if (!kids().length || !entries.length) {
    list.append(el('li', 'people-empty', 'Finished chores will be tallied here.'));
    return;
  }
  const rows = kids()
    .map((k) => {
      const mine = entries.filter((h) => h.personId === k.id);
      return { person: k, points: mine.reduce((s, h) => s + h.points, 0), count: mine.length };
    })
    .sort((a, b) => b.points - a.points);
  const max = Math.max(1, ...rows.map((r) => r.points));
  rows.forEach((r) => {
    const li = el('li');
    const top = el('div', 'week-row-top');
    top.append(el('span', null, r.person.name), el('span', null, `${stars(r.points)} · ${r.count} done`));
    const bar = el('div', 'bar');
    const fill = el('div', 'bar-fill');
    fill.style.background = r.person.color;
    fill.style.width = `${(r.points / max) * 100}%`;
    bar.append(fill);
    li.append(top, bar);
    list.append(li);
  });
}

function renderStats() {
  let stats;
  const me = viewerId;
  if (isParent()) {
    const count = (s) => state.chores.filter((c) => statusOf(c) === s).length;
    stats = [
      ['Waiting for reply', count('waiting')],
      ['Accepted', count('accepted')],
      ['Said too hard', count('declined')],
      ['Chore points left', `${pointsLeft(me)}/${WEEKLY_POINTS}`],
    ];
  } else {
    const mine = acceptedBy(me);
    const myWeek = weekEntries().filter((h) => h.personId === me);
    stats = [
      ['New requests', viewer() ? inboxFor(me).length : 0],
      ['My chores', mine.length],
      ['Due soon', mine.filter((c) => c.due && c.due <= addDays(today(), 2)).length],
      ['My stars this week', myWeek.reduce((s, h) => s + h.points, 0)],
    ];
  }
  stats.forEach(([label, value], i) => {
    $(`#stat-label-${i}`).textContent = label;
    $(`#stat-${i}`).textContent = value;
  });
}

function renderHeader() {
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const v = viewer();
  $('#greeting').textContent = v ? `${hello}, ${v.name}` : hello;
  $('#today-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  $('#lede').textContent = !v
    ? 'A private place for special jobs around the house. Start by adding your family.'
    : v.role === 'parent'
      ? 'Ask for help with special jobs, beyond the everyday chores. See who accepted, and who thinks a job is too hard.'
      : 'Here\'s what your parents are asking for. Take on what you can, and say so if something is too hard.';
  // Kids get their own look and can't request chores or manage the family.
  const kidView = !!v && v.role === 'kid';
  document.body.dataset.role = kidView ? 'kid' : 'parent';
  $('#request-btn').hidden = !isParent();
  $('#manage-family-link').hidden = kidView;
  $('#view-inbox-btn').hidden = !kidView;
  $('#person-form').hidden = !canManageFamily();
  heroScene?.setPalette(kidView ? KID_PALETTE : PARENT_PALETTE);

  const badge = $('#hero-badge');
  if (kidView) {
    const n = inboxFor(v.id).length;
    badge.textContent = n ? `${n} new ${n === 1 ? 'request' : 'requests'} waiting for you` : 'No new requests right now';
    badge.classList.toggle('has-new', n > 0);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }

  // Parent's weekly chore points: 10 dots, filled = points left.
  const meter = $('#points-meter');
  meter.hidden = !isParent();
  const requestBtn = $('#request-btn');
  if (isParent()) {
    const left = pointsLeft(v.id);
    const pips = $('#points-pips');
    pips.replaceChildren();
    for (let i = 0; i < WEEKLY_POINTS; i++) pips.append(el('span', i < left ? 'pip on' : 'pip'));
    $('#points-text').textContent = left
      ? `${left} of ${WEEKLY_POINTS} chore points left this week`
      : `Out of chore points. They come back ${resetLabel()}`;
    requestBtn.disabled = left === 0;
    requestBtn.title = left ? 'Uses 1 chore point' : `No chore points left until ${resetLabel()}`;
  }

  const sel = $('#viewer');
  sel.replaceChildren();
  if (!state.people.length) {
    sel.append(new Option('Add family first', ''));
    sel.disabled = true;
  } else {
    sel.disabled = false;
    state.people.forEach((p) => sel.append(new Option(`${p.name} (${p.role === 'parent' ? 'Parent' : 'Kid'})`, p.id)));
    sel.value = viewerId;
  }
}

// ---------- Page tabs (parents only): Home and Deals ----------
let page = 'home';

function renderPage() {
  if (!isParent()) page = 'home';
  $('#page-tabs').hidden = !isParent();
  $('#home-view').hidden = page !== 'home';
  $('#deals-view').hidden = page !== 'deals';
  $('#mountain-view').hidden = page !== 'mountain';
  document.querySelectorAll('#page-tabs button').forEach((b) => {
    const on = b.dataset.page === page;
    b.classList.toggle('active', on);
    b.setAttribute('aria-current', on ? 'page' : 'false');
  });
}

function renderDeals() {
  const grid = $('#deals-grid');
  grid.replaceChildren();
  if (!isParent()) return;
  const left = pointsLeft(viewerId);

  DEALS.forEach((d) => {
    const card = el('article', 'deal-card');
    const top = el('div', 'deal-top');
    top.append(el('span', `deal-tag${d.cost === 0 ? ' free' : ''}`, d.tag));
    top.append(el('span', 'deal-stars', `Kid earns ${plural(d.effort, 'star')}`));
    card.append(top, el('h3', 'deal-title', d.title));
    if (d.description) card.append(el('p', 'deal-desc', d.description));

    const tasks = el('ul', 'deal-tasks');
    d.tasks.forEach((t) => tasks.append(el('li', null, t)));
    card.append(tasks);

    const foot = el('div', 'deal-foot');
    const price = el('div', 'deal-price');
    price.append(el('span', 'price-now', d.cost === 0 ? 'Free' : plural(d.cost, 'point')));
    if (d.regular > d.cost) price.append(el('span', 'price-was', plural(d.regular, 'point')));

    const used = d.oncePerWeek && usedDealThisWeek(viewerId, d.id);
    const tooPricey = d.cost > left;
    const btn = button(used ? 'Used this week' : tooPricey ? 'Not enough points' : 'Ask for this', 'btn btn-sm btn-primary', () => openRequest(d));
    btn.disabled = used || tooPricey;
    foot.append(price, btn);
    card.append(foot);
    grid.append(card);
  });
}

function render() {
  ensureViewer();
  renderHeader();
  renderPage();
  renderStats();
  renderTabs();
  renderList();
  renderPeople();
  renderWeek();
  renderDeals();
  renderShare();
  renderLock();
}

// =====================================================================
// Owner shutdown (only Philip's main account can pause the app)
// =====================================================================
// state.pause = { at, until (ISO time or null), message, pinHash }
let unlocked = false; // true once the owner has entered the PIN (until the page reloads)
const ownerAccount = () => state.people.find((p) => p.name.toLowerCase() === DEFAULT_KID.toLowerCase());
const isOwner = () => !!viewer() && viewer().id === ownerAccount()?.id;

// The owner unlock code is fixed. Only its scrambled form (SHA-256 hash) is stored here.
const OWNER_CODE_HASH = 'e579797476fd6e14db5e7862ab9ae9566e4e3133289fdee4ed1d87876da6dba5';

async function hashPin(pin) {
  const text = `chorepool:${pin}`;
  if (!crypto.subtle) return text;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const fmtWhen = (iso) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function checkPauseExpiry() {
  if (state.pause?.until && Date.now() >= Date.parse(state.pause.until)) {
    state.pause = null;
    save();
    return true;
  }
  return false;
}

// ---------- Launch day ----------
// New devices can't open the app until launch day (local midnight).
// Devices that already used the app, or where the owner code was entered, are let in early.
const LAUNCH = new Date(2026, 11, 4); // December 4, 2026
const EARLY_KEY = 'chorepool:early-access';
let earlyAccess = (() => {
  try {
    if (localStorage.getItem(EARLY_KEY) === null) localStorage.setItem(EARLY_KEY, usedBeforeLaunchLock ? '1' : '0');
    return localStorage.getItem(EARLY_KEY) === '1';
  } catch { return false; }
})();
const beforeLaunch = () => Date.now() < LAUNCH.getTime() && !earlyAccess;
function grantEarlyAccess() {
  earlyAccess = true;
  try { localStorage.setItem(EARLY_KEY, '1'); } catch { /* storage unavailable */ }
}

function renderLock() {
  const paused = !!state.pause;
  const notYet = beforeLaunch();
  const closed = notYet || (paused && !unlocked);
  $('#closed-screen').hidden = !closed;
  $('#app-main').hidden = closed;
  $('.topbar-right').hidden = closed;
  if (closed) {
    hideToast();
    if (notYet) {
      $('#closed-heading').textContent = 'Chore Pool opens soon';
      $('#closed-message').textContent = 'Come back on launch day!';
      $('#closed-until').textContent = `Opens ${LAUNCH.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}`;
    } else {
      $('#closed-heading').textContent = 'Chore Pool is taking a break';
      $('#closed-message').textContent = state.pause.message || 'We\'ll be back soon.';
      $('#closed-until').textContent = state.pause.until ? `Back on ${fmtWhen(state.pause.until)}` : 'Back soon';
    }
  }

  $('#pause-banner').hidden = !(paused && unlocked);
  if (paused) {
    $('#pause-banner-text').textContent = `Chore Pool is shut down for everyone else${state.pause.until ? ` until ${fmtWhen(state.pause.until)}` : ''}.`;
  }

  $('#owner-panel').hidden = !isOwner();
  $('#owner-status').textContent = paused
    ? `Shut down${state.pause.until ? ` until ${fmtWhen(state.pause.until)}` : ' until you turn it back on'}.`
    : 'The app is open for everyone.';
  const toggle = $('#owner-toggle');
  toggle.textContent = paused ? 'Turn app back on' : 'Temporarily shut down';
  toggle.classList.toggle('btn-primary', paused);
  toggle.classList.toggle('btn-ghost', !paused);
}

function resumeApp() {
  state.pause = null;
  save();
  render();
  showToast('Chore Pool is back on for everyone');
}

$('#owner-toggle').addEventListener('click', () => {
  if (!isOwner()) return;
  if (state.pause) return resumeApp();
  $('#pause-form').reset();
  $('#pause-dialog').showModal();
});
$('#banner-resume').addEventListener('click', () => { if (isOwner()) resumeApp(); });

$('#pause-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!isOwner()) return;
  const now = new Date();
  const choice = $('#pause-until').value;
  let until = null;
  if (choice === '1h') until = new Date(now.getTime() + 60 * 60 * 1000);
  if (choice === 'tomorrow') { until = new Date(now); until.setDate(until.getDate() + 1); until.setHours(7, 0, 0, 0); }
  if (choice === '3d') until = new Date(now.getTime() + 3 * 86400000);
  if (choice === '1w') until = new Date(now.getTime() + 7 * 86400000);
  state.pause = {
    at: now.toISOString(),
    until: until ? until.toISOString() : null,
    message: $('#pause-message').value.trim(),
  };
  unlocked = true; // you stay in; everyone else is locked out
  save();
  $('#pause-dialog').close();
  render();
  showToast('Chore Pool is shut down for everyone else');
});

$('#show-unlock').addEventListener('click', () => {
  $('#show-unlock').hidden = true;
  $('#unlock-form').hidden = false;
  $('#unlock-pin').focus();
});

$('#unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = $('#unlock-pin');
  if ((state.pause || beforeLaunch()) && (await hashPin(pin.value)) === OWNER_CODE_HASH) {
    unlocked = true;
    if (beforeLaunch()) grantEarlyAccess(); // the owner's device stays open from now on
    viewerId = ownerAccount()?.id || viewerId;
    pin.value = '';
    $('#unlock-error').hidden = true;
    $('#unlock-form').hidden = true;
    $('#show-unlock').hidden = false;
    save();
    render();
  } else {
    $('#unlock-error').hidden = false;
    pin.select();
  }
});

// "Manage family" lives on the Home tab, so jump there first.
$('#manage-family-link').addEventListener('click', () => { page = 'home'; renderPage(); });

document.querySelectorAll('#page-tabs button').forEach((b) => {
  b.addEventListener('click', () => {
    page = b.dataset.page;
    renderPage();
    if (!reduceMotion) {
      const view = `#${page}-view`;
      gsap.from(`${view} .stat, ${view} .panel, ${view} .deal-card, ${view} .teaser`, { y: 10, opacity: 0, duration: 0.4, stagger: 0.04, ease: 'power2.out', clearProps: 'all' });
    }
  });
});

// =====================================================================
// Dialogs & forms
// =====================================================================
document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // click outside to close
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
});

const requestDialog = $('#request-dialog');
let currentDeal = null; // set when asking for something from the Deals tab

function openRequest(deal = null) {
  currentDeal = deal;
  $('#request-form').reset();
  const forSel = $('#req-for');
  forSel.replaceChildren(new Option('Anyone who can', ''));
  kids().forEach((k) => forSel.append(new Option(k.name, k.id)));
  $('#req-due').min = today();

  const effort = $('#req-effort');
  effort.disabled = !!deal;
  if (deal) {
    $('#request-title').textContent = `Ask for: ${deal.title}`;
    $('#req-title').value = deal.title;
    $('#req-details').value = [deal.description, ...deal.tasks.map((t) => `• ${t}`)].filter(Boolean).join('\n');
    effort.value = String(deal.effort);
  } else {
    $('#request-title').textContent = 'Request a chore';
  }

  const cost = deal ? deal.cost : 1;
  const left = pointsLeft(viewerId);
  const was = deal && deal.regular > cost ? ` (normally ${plural(deal.regular, 'point')})` : '';
  $('#req-cost').textContent = cost === 0
    ? `This deal is free${was}. You can use it once a week. You have ${plural(left, 'chore point')} left.`
    : `This uses ${plural(cost, 'chore point')}${was}. You have ${left} left this week. Points come back ${resetLabel()}.`;

  requestDialog.showModal();
  $('#req-title').focus();
}

$('#request-btn').addEventListener('click', () => openRequest());

$('#request-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('#req-title').value.trim();
  if (!title) return;
  const deal = currentDeal;
  const cost = deal ? deal.cost : 1;
  const left = pointsLeft(viewerId);
  if (cost > left) {
    requestDialog.close();
    showToast(`Not enough chore points. They come back ${resetLabel()}`);
    return;
  }
  if (deal?.oncePerWeek && usedDealThisWeek(viewerId, deal.id)) {
    requestDialog.close();
    showToast(`You already used "${deal.title}" this week`);
    return;
  }
  const chore = {
    dealId: deal?.id || null,
    dealTitle: deal?.title || null,
    id: uid(),
    title,
    details: $('#req-details').value.trim(),
    requestedBy: viewerId,
    assigneeId: $('#req-for').value || null,
    due: $('#req-due').value || '',
    points: Number($('#req-effort').value),
    acceptedBy: null,
    declines: [],
    createdAt: new Date().toISOString(),
  };
  requestDialog.close();
  justAddedId = chore.id;
  filter = 'waiting';
  page = 'home';
  const to = chore.assigneeId ? nameOf(chore.assigneeId) : 'anyone';
  // Undo takes the request back and returns the points.
  withUndo(`Sent to ${to} · ${plural(left - cost, 'chore point')} left`, () => {
    state.chores.push(chore);
    state.spent.push({ id: uid(), parentId: viewerId, at: today(), amount: cost, dealId: deal?.id || null });
    state.spent = state.spent.filter((s) => s.at >= addDays(weekStart(), -7)); // drop old weeks
  });
});

const declineDialog = $('#decline-dialog');
let decliningId = null;
function openDecline(id) {
  const c = findChore(id);
  if (!c) return;
  decliningId = id;
  $('#decline-form').reset();
  $('#decline-sub').textContent = `We'll let ${nameOf(c.requestedBy)} know "${c.title}" is too hard for you.`;
  declineDialog.showModal();
  $('#decline-reason').focus();
}
$('#decline-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = findChore(decliningId);
  declineDialog.close();
  if (!c) return;
  const reason = $('#decline-reason').value.trim();
  withUndo(`Told ${nameOf(c.requestedBy)} it's too hard`, () => {
    c.declines.push({ personId: viewerId, reason, at: today() });
  });
});

$('#person-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#person-name');
  const name = input.value.trim();
  if (!name) return;
  if (state.people.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    showToast(`${name} is already in the family list`);
    return;
  }
  state.people.push({ id: uid(), name, role: $('#person-role').value, color: COLORS[state.people.length % COLORS.length] });
  input.value = '';
  save();
  render();
});

$('#viewer').addEventListener('change', (e) => {
  viewerId = e.target.value;
  filter = null;
  if (state.pause && !isOwner()) unlocked = false; // leaving the owner account locks the app again
  save();
  render();
  notifyInbox();
});

// =====================================================================
// Family sharing (all devices see the same chores)
// =====================================================================
const sharingSetUp = () => !!firebaseConfig?.apiKey;
let familyCode = savedFamilyCode();
let shareStatus = { text: '', ok: true };
const invite = readInviteLink();
if (invite) {
  familyCode = invite.code;
  rememberFamilyCode(familyCode);
}

// Data from another device arrived.
function applyRemote(next) {
  const seen = new Set();
  state = {
    ...next,
    people: (next.people || []).filter((p) => {
      const k = p.name.toLowerCase(); // never show the same person twice
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }),
    chores: next.chores || [], history: next.history || [], spent: next.spent || [],
  };
  saveLocal();
  render();
}

async function connectFamily() {
  sync?.stop();
  sync = null;
  if (!sharingSetUp() || !familyCode) return;
  const joining = !!invite && familyCode === invite.code;
  try {
    const backend = await firestoreBackend(firebaseConfig, familyCode);
    sync = startSync(backend, {
      creating: !joining,
      getState: () => state,
      setState: (next) => {
        applyRemote(next);
        if (joining && invite.as) {
          const me = state.people.find((p) => p.name.toLowerCase() === invite.as.toLowerCase());
          if (me && viewerId !== me.id) { viewerId = me.id; saveLocal(); render(); }
        }
      },
      onStatus: (text, ok) => { shareStatus = { text, ok }; renderShare(); },
    });
    // The database doesn't always report problems, so say so if nothing has happened yet.
    setTimeout(() => {
      if (sync && !shareStatus.text) {
        shareStatus = { text: 'Still trying to connect. Check the internet, or the Firebase settings.', ok: false };
        renderShare();
      }
    }, 15000);
  } catch (err) {
    shareStatus = { text: 'Sharing couldn\'t start. Check the Firebase settings.', ok: false };
    renderShare();
  }
}

function startSharing() {
  familyCode = newFamilyCode();
  rememberFamilyCode(familyCode);
  shareStatus = { text: '', ok: true };
  connectFamily();
  renderShare();
}

async function copyInvite() {
  const name = $('#share-person').value;
  const link = inviteLink(familyCode, name);
  try {
    await navigator.clipboard.writeText(link);
    showToast(`Invite link for ${name} copied. Send it only to ${name}.`);
  } catch {
    window.prompt(`Copy this link and send it only to ${name}:`, link);
  }
}

function renderShare() {
  const panel = $('#share-panel');
  if (!panel) return;
  // Only parents and the owner can invite devices.
  panel.hidden = !(isParent() || isOwner() || !state.people.some((p) => p.role === 'parent'));
  const body = $('#share-body');
  body.replaceChildren();
  $('#footer-storage').textContent = sync ? 'Shared with your family' : 'Data is saved on this device only';

  if (!sharingSetUp()) {
    body.append(el('p', 'panel-sub', 'Sharing isn\'t switched on yet. It needs a free Firebase project (see SHARING-SETUP.md).'));
    return;
  }
  if (!familyCode) {
    body.append(el('p', 'panel-sub', 'Right now, chores only live on this device. Turn on sharing so every family device sees the same chores.'));
    body.append(button('Start sharing', 'btn btn-primary owner-btn', startSharing));
    return;
  }
  body.append(el('p', `share-status${shareStatus.ok ? '' : ' bad'}`, shareStatus.text || 'Connecting…'));
  const row = el('div', 'inline-form');
  const select = el('select', 'role-select');
  select.id = 'share-person';
  select.setAttribute('aria-label', 'Who the invite link is for');
  state.people.forEach((p) => select.append(new Option(p.name, p.name)));
  const dad = state.people.find((p) => p.name.toLowerCase() === 'dad');
  if (dad) select.value = dad.name;
  row.append(select, button('Copy invite link', 'btn btn-secondary', copyInvite));
  body.append(row);
  body.append(el('p', 'panel-sub', 'They open the link once on their phone or computer. Anyone with the link can see your family\'s chores, so only send it to family.'));
}

// =====================================================================
// Start
// =====================================================================
// One-time sample requests so you can see how everything works.
// One-time cleanup: remove the sample "Mom" account and the requests she sent.
(function removeDemoMom() {
  if (state.demoMomRemoved) return;
  state.demoMomRemoved = true;
  const mom = state.people.find((p) => p.name.toLowerCase() === 'mom' && p.role === 'parent');
  if (mom) {
    state.people = state.people.filter((p) => p.id !== mom.id);
    state.chores = state.chores.filter((c) => c.requestedBy !== mom.id);
    state.spent = state.spent.filter((s) => s.parentId !== mom.id);
    if (viewerId === mom.id) viewerId = null;
  }
  save();
})();

(function seedDemo() {
  if (state.demoSeeded || invite) return; // a device joining a family gets the family's chores instead
  state.demoSeeded = true;
  const parent = state.people.find((p) => p.role === 'parent');
  if (!parent) return;
  const philip = state.people.find((p) => p.name.toLowerCase() === DEFAULT_KID.toLowerCase());
  const base = { requestedBy: parent.id, acceptedBy: null, declines: [], createdAt: new Date().toISOString() };
  state.chores.push(
    {
      ...base, id: uid(), title: 'Wash the car', points: 3, assigneeId: philip?.id || null, due: addDays(today(), 3),
      details: "Use the bucket and sponges in the garage. Don't forget the windows and the wheels!",
    },
    {
      ...base, id: uid(), title: 'Help clean out the garage shelves', points: 5, assigneeId: null, due: addDays(today(), 7),
      details: 'Sort everything into keep, donate, and trash piles. Ask before throwing anything big away.',
    },
  );
  save();
})();

checkPauseExpiry();
render();
connectFamily();

// Sync codes: copy/paste sharing between devices (see synccode.js)
syncTracker = createTracker();
syncTracker.reset(state);
initSyncCodePanel({
  getState: () => state,
  setState: (next, idMap) => {
    const me = viewer();
    state = { ...next, people: next.people || [], chores: next.chores || [], history: next.history || [], spent: next.spent || [] };
    if (viewerId && idMap[viewerId]) viewerId = idMap[viewerId];
    if (!personById(viewerId) && me) viewerId = state.people.find((p) => p.name.toLowerCase() === me.name.toLowerCase())?.id || null;
    saveLocal();
    sync?.push();
    render();
  },
  viewerName: () => viewer()?.name || '',
  showToast: (text) => showToast(text),
}, syncTracker);
// Reopen automatically when a timed shutdown runs out.
// Also opens by itself when launch day arrives.
let wasBeforeLaunch = beforeLaunch();
setInterval(() => {
  const launchedNow = wasBeforeLaunch && !beforeLaunch();
  wasBeforeLaunch = beforeLaunch();
  if (checkPauseExpiry() || launchedNow) render();
}, 30000);
heroScene = initHeroScene($('#hero-3d'));
heroScene?.setPalette(document.body.dataset.role === 'kid' ? KID_PALETTE : PARENT_PALETTE);
setTimeout(notifyInbox, 900);

$('#view-inbox-btn').addEventListener('click', () => {
  filter = 'inbox';
  renderTabs();
  renderList();
  $('#chores-heading').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
});

if (!reduceMotion) {
  gsap.from('.hero, .stat, .panel', { y: 14, opacity: 0, duration: 0.6, stagger: 0.05, ease: 'power3.out', clearProps: 'all' });
}
