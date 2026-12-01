// Tests sync codes (copy/paste sharing) with two pretend devices. Run: node scripts/test-synccode.mjs
import assert from 'node:assert/strict';

// pretend browser storage, one per device
let storage;
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
const { createTracker, makeCode, readCode, combine } = await import('../src/synccode.js');

const tick = () => new Promise((r) => setTimeout(r, 5)); // so change times differ

// A pretend device: its own storage, data and change tracker. (Mirrors what main.js does.)
function device(name, state, joined) {
  const d = { name, store: new Map(), state: structuredClone(state) };
  storage = d.store;
  d.tracker = createTracker();
  d.tracker.meta.joined = joined;
  d.tracker.reset(d.state);
  d.use = () => { storage = d.store; };
  d.change = async (fn) => { await tick(); d.use(); fn(d.state); d.tracker.track(d.state); };
  d.code = async () => { d.use(); d.tracker.meta.joined = true; return makeCode(d.state, d.tracker.meta, name); };
  d.paste = async (code) => {
    d.use();
    const data = await readCode(code);
    const meta = d.tracker.meta;
    let result;
    if (!meta.joined) {
      result = { state: structuredClone(data.state), idMap: {} };
      meta.stamps = { ...data.stamps }; meta.deleted = { ...data.deleted }; meta.joined = true;
    } else result = combine(d.state, meta, data);
    d.tracker.reset(result.state);
    d.state = result.state;
    return result;
  };
  return d;
}
const titles = (d) => d.state.chores.map((c) => c.title).sort();
const chore = (d, title) => d.state.chores.find((c) => c.title === title);

const philip = device('Philip', {
  people: [{ id: 'p', name: 'Philip', role: 'kid' }, { id: 'pm', name: 'Philip Minecraft', role: 'parent' }, { id: 'd', name: 'Dad', role: 'parent' }],
  chores: [{ id: 'c1', title: 'Wash the car', requestedBy: 'pm', declines: [] }], history: [], spent: [], demoSeeded: true, pause: null,
}, true);
// Dad's brand-new device made its own people and sample chores
const dad = device('Dad', {
  people: [{ id: 'x1', name: 'Philip', role: 'kid' }, { id: 'x2', name: 'Dad', role: 'parent' }],
  chores: [{ id: 's1', title: 'SAMPLE', requestedBy: 'x2', declines: [] }], history: [], spent: [], demoSeeded: true,
}, false);

// 1. Dad's first paste replaces his device's sample data with Philip's
await dad.paste(await philip.code());
assert.deepEqual(titles(dad), ['Wash the car']);
assert.deepEqual(dad.state.people.map((p) => p.id), ['p', 'pm', 'd']);
console.log('ok  first paste on Dad\'s device copies Philip\'s chores exactly');

// 2. Dad adds a chore and sends his code back
await dad.change((s) => s.chores.push({ id: 'c2', title: 'Rake leaves', requestedBy: 'd', declines: [] }));
let r = await philip.paste(await dad.code());
assert.deepEqual(titles(philip), ['Rake leaves', 'Wash the car']);
assert.equal(r.changes.added, 1);
console.log('ok  Dad\'s new chore reaches Philip');

// 3. Both change things before swapping codes: Philip accepts c1, Dad deletes c2 and adds c3
await philip.change((s) => { chore(philip, 'Wash the car').acceptedBy = 'p'; });
await dad.change((s) => { s.chores = s.chores.filter((c) => c.id !== 'c2'); s.chores.push({ id: 'c3', title: 'Take out trash', requestedBy: 'd', declines: [] }); });
const pCode = await philip.code();
const dCode = await dad.code();
await philip.paste(dCode);
await dad.paste(pCode);
for (const d of [philip, dad]) {
  assert.deepEqual(titles(d), ['Take out trash', 'Wash the car'], d.name);
  assert.equal(chore(d, 'Wash the car').acceptedBy, 'p', d.name);
}
console.log('ok  changes on both devices are combined (accept + delete + add)');

// 4. Pasting an old code again doesn't undo newer changes
const oldDadCode = dCode;
await philip.change((s) => { chore(philip, 'Take out trash').acceptedBy = 'p'; });
await philip.paste(oldDadCode);
assert.equal(chore(philip, 'Take out trash').acceptedBy, 'p');
assert.deepEqual(titles(philip), ['Take out trash', 'Wash the car']);
console.log('ok  an old code doesn\'t undo newer changes');

// 5. A deleted chore doesn't come back from an old code
await philip.change((s) => { s.chores = s.chores.filter((c) => c.title !== 'Wash the car'); });
await philip.paste(oldDadCode);
assert.deepEqual(titles(philip), ['Take out trash']);
console.log('ok  a deleted chore stays deleted');

// 6. Two devices that each made their own "Dad": merged into one, chores follow
const a = device('A', { people: [{ id: 'k', name: 'Philip' }, { id: 'd1', name: 'Dad' }], chores: [], history: [], spent: [] }, true);
const b = device('B', { people: [{ id: 'k', name: 'Philip' }, { id: 'd2', name: 'Dad' }], chores: [], history: [], spent: [] }, true);
await b.change((s) => s.chores.push({ id: 'q', title: 'Fold laundry', requestedBy: 'd2', declines: [] }));
r = await a.paste(await b.code());
assert.equal(a.state.people.filter((p) => p.name === 'Dad').length, 1);
assert.equal(chore(a, 'Fold laundry').requestedBy, 'd1');
assert.deepEqual(r.idMap, { d2: 'd1' });
console.log('ok  two copies of "Dad" become one, and his chores follow');

// 7. Broken or cut-off codes give a clear message
await assert.rejects(readCode('hello'), /doesn't look like/);
const good = await philip.code();
await assert.rejects(readCode(good.slice(0, good.length - 25)), /broken or cut off/);
console.log('ok  broken codes are rejected with a clear message');

// 8. Code size with lots of history
const big = device('Big', { people: philip.state.people, chores: [], spent: [], history: Array.from({ length: 300 }, (_, i) => ({ id: `h${i}-${Math.random().toString(36).slice(2)}`, title: `Chore number ${i % 20}`, personId: 'p', requestedBy: 'd', points: 3, at: '2026-11-20' })) }, true);
const bigCode = await big.code();
console.log(`ok  code with 300 finished chores is ${bigCode.length} letters long`);
assert.ok(bigCode.length < 20000);

console.log('\nAll sync code tests passed.');
