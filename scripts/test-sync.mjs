// Tests family sharing with two pretend devices and a pretend database (no internet needed).
// Run: node scripts/test-sync.mjs
import assert from 'node:assert/strict';
import { startSync, memoryBackend, mergeStates } from '../src/sync.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = () => wait(1500);

function device(name, initial, store, creating) {
  const d = { name, state: structuredClone(initial) };
  d.sync = startSync(memoryBackend(store), {
    creating,
    getState: () => d.state,
    setState: (s) => { d.state = s; },
  });
  d.change = (fn) => { fn(d.state); d.sync.push(); };
  return d;
}
const titles = (d) => d.state.chores.map((c) => c.title).sort();

// 1. Merge rules on their own
{
  const base = { chores: [{ id: 'a', t: 1 }], pause: null };
  const local = { chores: [{ id: 'a', t: 1 }, { id: 'b', t: 1 }], pause: null };
  const remote = { chores: [{ id: 'a', t: 2 }, { id: 'c', t: 1 }], pause: { at: 'x' } };
  const m = mergeStates(base, local, remote);
  assert.deepEqual(m.chores.map((c) => c.id), ['a', 'c', 'b']);
  assert.equal(m.chores[0].t, 2, 'their edit is kept');
  assert.deepEqual(m.pause, { at: 'x' }, 'their pause is kept');
  const del = mergeStates({ chores: [{ id: 'a' }] }, { chores: [] }, { chores: [{ id: 'a' }] });
  assert.deepEqual(del.chores, [], 'a delete here is kept');
  console.log('ok  merge rules');
}

const store = { value: null, listeners: new Set() };
const philipStart = {
  people: [{ id: 'p', name: 'Philip', role: 'kid' }, { id: 'd', name: 'Dad', role: 'parent' }],
  chores: [{ id: 'c1', title: 'Wash the car' }], history: [], spent: [], demoSeeded: true,
};

// 2. Philip starts the family: his data goes up
const philip = device('Philip', philipStart, store, true);
await settle();
assert.deepEqual(store.value.chores.map((c) => c.title), ['Wash the car']);
console.log('ok  family created from Philip\'s device');

// 3. Dad joins with an empty new device: he gets Philip's data, his own sample data is dropped
const dad = device('Dad', { people: [{ id: 'x', name: 'Philip' }], chores: [{ id: 's', title: 'SAMPLE' }], history: [], spent: [] }, store, false);
await settle();
assert.deepEqual(titles(dad), ['Wash the car']);
assert.deepEqual(dad.state.people.map((p) => p.id), ['p', 'd']);
console.log('ok  Dad\'s device gets the family data');

// 4. Dad sends a chore -> shows up for Philip
dad.change((s) => s.chores.push({ id: 'c2', title: 'Rake leaves' }));
await settle();
assert.deepEqual(titles(philip), ['Rake leaves', 'Wash the car']);
console.log('ok  Dad\'s new chore shows up on Philip\'s device');

// 5. Both change things at the same moment -> nothing is lost
philip.change((s) => { s.chores.find((c) => c.id === 'c1').acceptedBy = 'p'; });
dad.change((s) => s.chores.push({ id: 'c3', title: 'Take out trash' }));
await settle();
for (const d of [philip, dad]) {
  assert.deepEqual(titles(d), ['Rake leaves', 'Take out trash', 'Wash the car'], d.name);
  assert.equal(d.state.chores.find((c) => c.id === 'c1').acceptedBy, 'p', d.name);
}
assert.deepEqual(store.value, philip.state);
assert.deepEqual(store.value, dad.state);
console.log('ok  changes at the same time are both kept');

// 6. Deleting works across devices
philip.change((s) => { s.chores = s.chores.filter((c) => c.id !== 'c2'); });
await settle();
assert.deepEqual(titles(dad), ['Take out trash', 'Wash the car']);
console.log('ok  deleting a chore reaches the other device');

// 7. Bad invite link: joining a family that doesn't exist sends nothing up
const empty = { value: null, listeners: new Set() };
let msg = '';
startSync(memoryBackend(empty), { creating: false, getState: () => ({ chores: [] }), setState() {}, onStatus: (t) => { msg = t; } });
await settle();
assert.equal(empty.value, null);
assert.match(msg, /doesn't work/);
console.log('ok  a bad invite link doesn\'t create anything');

philip.sync.stop(); dad.sync.stop();
console.log('\nAll sharing tests passed.');
