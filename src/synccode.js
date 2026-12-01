// =====================================================================
// Sync codes: share chores between devices by copying a code (no account needed)
// =====================================================================
// "Copy my sync code" turns this device's chores into a text code. Send it (text, email)
// to another family member; they paste it in with "Paste a sync code", and the two
// devices' chores are combined. Then they send theirs back the same way.
//
// To combine correctly, every item (person, chore, finished chore, point spent) remembers
// when it was last changed, and deleted items are remembered for a while. When two
// devices disagree, the newest change wins.
//
// This whole feature lives in this file (plus the "Sync code" panel in index.html,
// a little CSS, and a few lines in main.js), so it's easy to remove.

const META_KEY = 'chorepool:synccode-meta';
const PREFIX = 'CHOREPOOL1-';
const LISTS = ['people', 'chores', 'history', 'spent'];
const KEEP_DELETED_DAYS = 120;

// meta = { joined: bool, stamps: { key: time }, deleted: { key: time } }
// key is "chores:<id>" for list items and "field:<name>" for other settings (like pause).
function loadMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY) || 'null');
    if (m) return { joined: !!m.joined, stamps: m.stamps || {}, deleted: m.deleted || {} };
  } catch { /* start fresh */ }
  return { joined: false, stamps: {}, deleted: {} };
}
function saveMeta(meta) {
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch { /* storage unavailable */ }
}

const idOf = (x) => x.id ?? JSON.stringify(x);
function entries(state) {
  // Every item and setting, keyed, as text (so changes are easy to spot).
  const out = new Map();
  for (const list of LISTS) for (const x of state[list] || []) out.set(`${list}:${idOf(x)}`, JSON.stringify(x));
  for (const k of Object.keys(state)) if (!LISTS.includes(k)) out.set(`field:${k}`, JSON.stringify(state[k]));
  return out;
}

// ---------- Remember when things change ----------
// Called every time the app saves.
export function createTracker() {
  const meta = loadMeta();
  let last = null;
  return {
    meta,
    track(state) {
      const now = Date.now();
      const cur = entries(state);
      if (last) {
        for (const [k, v] of cur) if (last.get(k) !== v) { meta.stamps[k] = now; delete meta.deleted[k]; }
        for (const k of last.keys()) if (!cur.has(k)) { meta.deleted[k] = now; delete meta.stamps[k]; }
      }
      // forget old deletions
      const cutoff = now - KEEP_DELETED_DAYS * 86400000;
      for (const [k, t] of Object.entries(meta.deleted)) if (t < cutoff) delete meta.deleted[k];
      last = cur;
      saveMeta(meta);
    },
    // Start tracking from the data as it is (after loading or after an import).
    reset(state) { last = entries(state); },
  };
}

// ---------- Making and reading codes ----------
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function squeeze(text, mode) {
  const stream = new Blob([text]).stream().pipeThrough(mode === 'in' ? new CompressionStream('deflate-raw') : new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function makeCode(state, meta, fromName) {
  const payload = JSON.stringify({ v: 1, at: Date.now(), from: fromName || '', state, stamps: meta.stamps, deleted: meta.deleted });
  const bytes = new TextEncoder().encode(payload);
  let packed;
  if (typeof CompressionStream === 'function') packed = 'z' + toB64(await squeeze(payload, 'in'));
  else {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    packed = 'p' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return PREFIX + packed;
}

export async function readCode(text) {
  const m = /CHOREPOOL1-([zp])([A-Za-z0-9_-]+)/.exec(text.replace(/\s+/g, ''));
  if (!m) throw new Error('That doesn\'t look like a Chore Pool sync code.');
  try {
    const bytes = fromB64(m[2]);
    const json = m[1] === 'z' ? new TextDecoder().decode(await squeeze(bytes, 'out')) : new TextDecoder().decode(bytes);
    const data = JSON.parse(json);
    if (data.v !== 1 || !data.state) throw new Error();
    return data;
  } catch {
    throw new Error('That sync code is broken or cut off. Ask for it again and copy all of it.');
  }
}

// ---------- Combining ----------
// For each item: whichever device changed it most recently wins. A deletion wins over
// older changes. Returns the combined data and a short count of what changed here.
export function combine(local, localMeta, incoming) {
  const t = (meta, k) => meta.stamps[k] ?? 0;
  const out = {};
  const changes = { added: 0, updated: 0, removed: 0 };
  const theirs = { stamps: incoming.stamps || {}, deleted: incoming.deleted || {} };
  const remote = incoming.state;
  const idMap = {}; // people merged into one: old id -> kept id

  for (const list of LISTS) {
    const L = new Map((local[list] || []).map((x) => [idOf(x), x]));
    const R = new Map((remote[list] || []).map((x) => [idOf(x), x]));
    const ids = [...new Set([...L.keys(), ...R.keys()])];
    const result = new Map();
    for (const id of ids) {
      const k = `${list}:${id}`;
      const l = L.get(id), r = R.get(id);
      const lt = l ? t(localMeta, k) : localMeta.deleted[k] ?? -1;
      const rt = r ? t(theirs, k) : theirs.deleted[k] ?? -1;
      // If only one side has it and the other side never deleted it, keep it.
      let pick;
      if (l && r) pick = rt > lt ? r : l;
      else if (l) pick = theirs.deleted[k] != null && theirs.deleted[k] > lt ? undefined : l;
      else pick = localMeta.deleted[k] != null && localMeta.deleted[k] >= rt ? undefined : r;
      if (pick) result.set(id, pick);
      if (!l && pick) changes.added++;
      else if (l && !pick) changes.removed++;
      else if (l && pick && JSON.stringify(l) !== JSON.stringify(pick)) changes.updated++;
      // the combined result's stamp is the newer of the two
      if (pick) localMeta.stamps[k] = Math.max(l ? lt : 0, r ? rt : 0);
      else { localMeta.deleted[k] = Math.max(lt, rt); delete localMeta.stamps[k]; }
    }
    // Keep this device's order, with new items from the code where they were in theirs
    // (new chores and spent points at the end, new finished chores at the top).
    const order = list === 'history'
      ? [...(remote[list] || []).map(idOf), ...(local[list] || []).map(idOf)]
      : [...(local[list] || []).map(idOf), ...(remote[list] || []).map(idOf)];
    let items = [...new Set(order)].filter((id) => result.has(id)).map((id) => result.get(id));
    if (list === 'history') items = items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 300);
    if (list === 'people') {
      // Never the same person twice: if both devices made their own "Dad", keep one
      // and move everything that pointed at the other one over to it.
      const seen = new Map();
      items = items.filter((p) => {
        const n = p.name.toLowerCase();
        if (seen.has(n)) { idMap[p.id] = seen.get(n); return false; }
        seen.set(n, p.id);
        return true;
      });
    }
    out[list] = items;
  }
  const fix = (id) => idMap[id] ?? id;
  out.chores = out.chores.map((c) => ({
    ...c, requestedBy: fix(c.requestedBy), assigneeId: c.assigneeId && fix(c.assigneeId), acceptedBy: c.acceptedBy && fix(c.acceptedBy),
    declines: (c.declines || []).map((d) => ({ ...d, personId: fix(d.personId) })),
  }));
  out.history = out.history.map((h) => ({ ...h, personId: fix(h.personId), requestedBy: fix(h.requestedBy) }));
  out.spent = out.spent.map((s) => ({ ...s, parentId: fix(s.parentId) }));

  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (LISTS.includes(key)) continue;
    const k = `field:${key}`;
    const pick = local[key] === undefined || t(theirs, k) > t(localMeta, k) ? remote[key] : local[key];
    localMeta.stamps[k] = Math.max(t(theirs, k), t(localMeta, k));
    if (pick !== undefined) out[key] = pick;
  }
  return { state: out, changes, idMap };
}

// ---------- The "Sync code" panel ----------
// app = { getState(), setState(next, idMap), viewerName(), showToast(text) }
export function initSyncCodePanel(app, tracker) {
  const $ = (s) => document.querySelector(s);
  const meta = tracker.meta;
  const dialog = $('#synccode-dialog');
  const input = $('#synccode-input');
  const error = $('#synccode-error');

  function renderNote() {
    $('#synccode-first').hidden = meta.joined;
  }

  async function copyCode() {
    const code = await makeCode(app.getState(), meta, app.viewerName());
    meta.joined = true; // this device is now part of the family's syncing
    saveMeta(meta);
    renderNote();
    try {
      await navigator.clipboard.writeText(code);
      app.showToast('Sync code copied. Paste it in a text to your family.');
    } catch {
      input.value = code;
      error.hidden = true;
      $('#synccode-title').textContent = 'Your sync code';
      $('#synccode-help').textContent = 'Copy all of this and send it in a text.';
      $('#synccode-go').hidden = true;
      dialog.showModal();
      input.select();
    }
  }

  async function shareCode() {
    const code = await makeCode(app.getState(), meta, app.viewerName());
    meta.joined = true;
    saveMeta(meta);
    renderNote();
    try { await navigator.share({ text: code }); } catch { /* closed the share sheet */ }
  }

  function openPaste() {
    input.value = '';
    error.hidden = true;
    $('#synccode-title').textContent = 'Paste a sync code';
    $('#synccode-help').textContent = 'Paste the whole code someone in your family sent you.';
    $('#synccode-go').hidden = false;
    renderNote();
    dialog.showModal();
    input.focus();
  }

  async function doImport(e) {
    e.preventDefault();
    if ($('#synccode-go').hidden) { dialog.close(); return; }
    let data;
    try {
      data = await readCode(input.value);
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      return;
    }
    let result;
    if (!meta.joined) {
      // First sync on this device: take the family's chores instead of this device's.
      const state = JSON.parse(JSON.stringify(data.state));
      result = { state, changes: { added: LISTS.reduce((n, l) => n + (state[l] || []).length, 0), updated: 0, removed: 0 }, idMap: {} };
      meta.stamps = { ...(data.stamps || {}) };
      meta.deleted = { ...(data.deleted || {}) };
      meta.joined = true;
    } else {
      result = combine(app.getState(), meta, data);
    }
    saveMeta(meta);
    tracker.reset(result.state);
    app.setState(result.state, result.idMap);
    dialog.close();
    const { added, updated, removed } = result.changes;
    const parts = [added && `${added} new`, updated && `${updated} changed`, removed && `${removed} removed`].filter(Boolean);
    app.showToast(`Synced${data.from ? ` with ${data.from}'s code` : ''}${parts.length ? `: ${parts.join(', ')}` : '. Nothing new'}.`);
  }

  $('#synccode-copy').addEventListener('click', copyCode);
  $('#synccode-paste').addEventListener('click', openPaste);
  $('#synccode-form').addEventListener('submit', doImport);
  const share = $('#synccode-share');
  share.hidden = typeof navigator.share !== 'function';
  share.addEventListener('click', shareCode);
  renderNote();
}
