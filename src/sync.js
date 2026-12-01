// =====================================================================
// Family sharing: keeps the app's data the same on every family device.
// =====================================================================
// The whole family's data is one record in a free online database (Firebase Firestore),
// stored under a long secret "family code". Anyone with the invite link (which holds the
// code) can open the family's data, so the link should only be sent to family.
//
// Each device keeps its own copy (localStorage) and sends changes up. When two devices
// change things at almost the same time, the changes are combined item by item
// (see mergeStates), so one person's new chore doesn't wipe out the other's.

const FAMILY_KEY = 'chorepool:family';
const ARRAYS = ['people', 'chores', 'history', 'spent'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The app changes its data in place, so keep separate copies.
const copy = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

// ---------- Combining two versions ----------
// base   = the last version this device got from the database
// local  = this device's version now
// remote = the database's version now
// For each item (by id): if this device didn't change it since base, take the database's
// version; otherwise keep this device's version. Same for other fields (like pause).
export function mergeStates(base, local, remote) {
  base = base || {};
  const out = {};
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const k of keys) {
    if (ARRAYS.includes(k)) out[k] = mergeList(base[k] || [], local[k] || [], remote[k] || []);
    else out[k] = same(local[k], base[k]) ? remote[k] : local[k];
    if (out[k] === undefined) delete out[k];
  }
  return out;
}

function mergeList(base, local, remote) {
  const key = (x) => x.id ?? JSON.stringify(x);
  const B = new Map(base.map((x) => [key(x), x]));
  const L = new Map(local.map((x) => [key(x), x]));
  const R = new Map(remote.map((x) => [key(x), x]));
  const pick = (id) => {
    const b = B.get(id), l = L.get(id), r = R.get(id);
    return same(l, b) ? r : l; // unchanged here -> take theirs (or their delete)
  };
  // Items only this device has: the ones at the top of the local list (added with unshift)
  // go first, the rest (added with push) go last. Everything else keeps the database's order.
  const front = [], back = [];
  let atTop = true;
  for (const x of local) {
    const id = key(x);
    if (R.has(id) || B.has(id)) { atTop = false; continue; }
    (atTop ? front : back).push(id);
  }
  const ids = [...front, ...remote.map(key), ...back];
  return [...new Set(ids)].map(pick).filter((x) => x !== undefined);
}

// ---------- Family code ----------
export function newFamilyCode() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
}
export function savedFamilyCode() {
  try { return localStorage.getItem(FAMILY_KEY); } catch { return null; }
}
export function rememberFamilyCode(code) {
  try { code ? localStorage.setItem(FAMILY_KEY, code) : localStorage.removeItem(FAMILY_KEY); } catch { /* ignore */ }
}
// Invite links look like  https://.../#join=CODE&as=Dad
export function readInviteLink() {
  const m = /[#&]join=([a-z0-9]{20,})/.exec(location.hash);
  if (!m) return null;
  const as = /[#&]as=([^&]+)/.exec(location.hash);
  history.replaceState(null, '', location.pathname + location.search); // hide the code from the address bar
  return { code: m[1], as: as ? decodeURIComponent(as[1]) : null };
}
export function inviteLink(code, personName) {
  const url = new URL(location.href);
  url.hash = `join=${code}${personName ? `&as=${encodeURIComponent(personName)}` : ''}`;
  return url.toString();
}

// ---------- Sync engine ----------
// backend: { subscribe(onData(remoteOrNull)) -> unsubscribe, update(fn(remoteOrNull) -> next) -> Promise }
// opts: { getState, setState(next), creating (true = this device starts the family), onStatus(text, ok) }
export function startSync(backend, opts) {
  let base = null;        // last version seen from the database
  let ready = false;      // nothing is sent until we've heard from the database once
  let timer = null;
  let sending = false;
  let again = false;

  const unsubscribe = backend.subscribe((remote) => {
    if (!ready) {
      ready = true;
      if (remote) {
        base = copy(remote);
        // Joining: the family's data wins over whatever this device had.
        // Already connected: combine, in case changes were made while offline.
        opts.setState(copy(opts.creating ? mergeStates(null, opts.getState(), remote) : remote));
        if (opts.creating) queue();
      } else if (opts.creating) {
        queue(); // brand-new family: upload this device's data
      } else {
        opts.onStatus?.('That invite link doesn\'t work. Ask for a new one.', false);
        return;
      }
      opts.onStatus?.('Shared with your family', true);
      return;
    }
    if (!remote || same(remote, base)) return;
    const merged = mergeStates(base, opts.getState(), remote);
    base = copy(remote);
    if (!same(merged, opts.getState())) opts.setState(copy(merged));
    if (!same(merged, remote)) queue();
  }, (err) => opts.onStatus?.(`Can't reach the family data right now (${err?.code || 'offline'}). Changes stay on this device for now.`, false));

  function queue() {
    if (!ready) return;
    clearTimeout(timer);
    timer = setTimeout(send, 250);
  }

  async function send() {
    if (sending) { again = true; return; }
    sending = true;
    try {
      // Use the base that matches this snapshot of local data (base can move on while we wait).
      const local = copy(opts.getState());
      const myBase = copy(base);
      const written = await backend.update((remote) => (remote ? mergeStates(myBase, local, remote) : local));
      base = copy(written);
      if (!same(written, opts.getState())) {
        // Something else arrived while sending: combine it in on this device too.
        opts.setState(copy(mergeStates(local, opts.getState(), written)));
      }
      opts.onStatus?.('Shared with your family', true);
    } catch (err) {
      opts.onStatus?.('Not connected. Changes will be sent when you\'re back online.', false);
      setTimeout(queue, 10000);
    } finally {
      sending = false;
      if (again) { again = false; queue(); }
    }
  }

  return { push: queue, stop: () => { clearTimeout(timer); unsubscribe?.(); } };
}

// ---------- Firebase backend ----------
// The family's data is stored as one text field so any shape of data fits.
export async function firestoreBackend(config, code) {
  const [{ initializeApp, getApps }, fs] = await Promise.all([import('firebase/app'), import('firebase/firestore')]);
  const app = getApps()[0] || initializeApp(config);
  const db = fs.getFirestore(app);
  const ref = fs.doc(db, 'families', code);
  const parse = (snap) => (snap.exists() ? JSON.parse(snap.data().data) : null);
  return {
    subscribe(onData, onError) {
      return fs.onSnapshot(ref, (snap) => {
        if (snap.metadata.hasPendingWrites) return; // our own change, not confirmed yet
        onData(parse(snap));
      }, onError);
    },
    update(fn) {
      return fs.runTransaction(db, async (tx) => {
        const next = fn(parse(await tx.get(ref)));
        tx.set(ref, { data: JSON.stringify(next), updatedAt: fs.serverTimestamp() });
        return next;
      });
    },
  };
}

// ---------- Pretend backend (for testing without the internet) ----------
export function memoryBackend(store = { value: null, listeners: new Set() }) {
  return {
    store,
    subscribe(onData) {
      const l = (v) => onData(v && JSON.parse(JSON.stringify(v)));
      store.listeners.add(l);
      setTimeout(() => l(store.value), 0);
      return () => store.listeners.delete(l);
    },
    async update(fn) {
      await new Promise((r) => setTimeout(r, Math.random() * 20));
      const next = JSON.parse(JSON.stringify(fn(store.value && JSON.parse(JSON.stringify(store.value)))));
      store.value = next;
      // Like the real database, everyone hears about updates in the order they happened.
      store.chain = (store.chain || Promise.resolve()).then(() => new Promise((r) => setTimeout(() => {
        store.listeners.forEach((l) => l(next));
        r();
      }, Math.random() * 20)));
      return next;
    },
  };
}
