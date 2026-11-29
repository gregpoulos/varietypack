'use strict';

// The Snake Charmer kind module's own rules. What every kind does the same way is in
// model-kinds.test.js.
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const sc       = require('../src/model/kinds/snake-charmer');
const { commandRunner, structureError } = require('./helpers');

// Ring ABCDEFGH (N = 8), five entries over 16 positions; the third, GHAB, straddles the
// lap boundary.
const puzzle = () => ({
  kind: 'snake-charmer', title: 'T',
  entries: [
    { clue: 'e1', answer: 'ABC' }, { clue: 'e2', answer: 'DEF' }, { clue: 'e3', answer: 'GHAB' },
    { clue: 'e4', answer: 'CD' }, { clue: 'e5', answer: 'EFGH' },
  ],
});
const imp = (p = puzzle()) => sc.fromYaml(p);
const run = commandRunner(sc);

// ── new, import, export ─────────────────────────────────────────────────────

test('newModel: a blank ring and one entry over both laps; the shape is kept', () => {
  const m = sc.newModel({ cells: 16 });
  assert.equal(m.ring.length, 16);
  assert.ok(m.ring.every(c => c === ''));
  assert.deepEqual(m.cut.starts, [0]);
  assert.equal(m.shape, null);
  assert.equal(sc.newModel({ cells: 48, shape: 'turn' }).shape, 'turn');
});

test('fromYaml: starts come from cumulative lengths and positionsOf wraps the lap boundary', () => {
  const { model, warnings } = imp();
  assert.deepEqual(warnings, []);
  assert.deepEqual(model.ring, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.deepEqual(model.cut.starts, [0, 3, 6, 10, 12]);
  assert.deepEqual(sc.positionsOf(model, 2), [6, 7, 8, 9]);
  assert.equal(sc.ringLabel(model, 2), 'ring cells 7–2');
  assert.equal(sc.twin(model, 3), 11);
  assert.equal(sc.twin(model, 11), 3);
});

test('fromYaml: a lap conflict keeps lap 1 and warns with both entries', () => {
  const p = puzzle();
  p.entries[4].answer = 'EFGX';
  const { model, warnings } = imp(p);
  assert.equal(model.ring[7], 'h');
  assert.deepEqual(warnings, ['Ring cell 8: kept "H" from entry 3 (lap 1), discarded "X" from entry 5 (lap 2)']);
});

test('fromYaml: an odd total, no cells at all, or an unknown shape throw a StructureError', () => {
  const odd = puzzle();
  odd.entries[4].answer = 'EFG';
  assert.throws(() => imp(odd), structureError(/odd number of cells \(15\)/));
  assert.throws(() => imp({ kind: 'snake-charmer', title: 'T', entries: [] }), structureError(/no cells/));
  assert.throws(() => imp({ ...puzzle(), shape: 'hexagon' }), structureError(/shape/));
  assert.throws(() => imp({ ...puzzle(), shape: 7 }), structureError(/shape/));
  assert.equal(imp({ ...puzzle(), shape: 'turn' }).model.shape, 'turn');
});

test('fromYaml: a one-sided circle is completed with a warning naming the entry', () => {
  const p = puzzle();
  p.entries[0].styles = { circle: [1] };            // position 1 = ring cell 2; lap 2 position 9 is in entry 3
  const { model, warnings } = imp(p);
  assert.deepEqual(model.circles, [1]);
  assert.deepEqual(warnings, ['Completed the circle on ring cell 2 (added to entry 3)']);
});

test('toYaml: circles are written on both laps, and shape only when present', () => {
  const p = puzzle();
  p.entries[0].styles = { circle: [1] };
  p.entries[2].styles = { circle: [3] };            // position 9
  const out = sc.toYaml(imp(p).model);
  assert.deepEqual(out.entries[0].styles, { circle: [1] });
  assert.deepEqual(out.entries[2].styles, { circle: [3] });
  assert.deepEqual(Object.keys(out), ['kind', 'title', 'entries']);
  const shaped = sc.toYaml(imp({ ...puzzle(), shape: 'stadium' }).model);
  assert.equal(shaped.shape, 'stadium');
  assert.deepEqual(Object.keys(shaped), ['kind', 'title', 'shape', 'entries']);
});

// ── commands ────────────────────────────────────────────────────────────────

test('insertCell shifts the starts in both laps and keeps a straddling entry', () => {
  const next = run(imp().model, 'insertCell', 4);
  assert.deepEqual(next.cut.starts, [0, 3, 7, 11, 13]);
  assert.deepEqual(sc.positionsOf(next, 2), [7, 8, 9, 10]);   // GH | AB, still across the boundary (N is now 9)
  assert.equal(next.ring.length, 9);
});

test('insertCell and deleteCell use the given index and keep circles on their cells', () => {
  let m = imp().model;
  for (let k = 0; k < 8; k++) m = run(m, 'setCell', k, 'x');         // equal neighbors everywhere
  m = run(m, 'toggleCircle', 5);
  const ins = run(m, 'insertCell', 2);
  assert.deepEqual(ins.cut.starts, [0, 4, 7, 11, 14]);
  assert.deepEqual(ins.circles, [6]);
  assert.deepEqual(run(m, 'deleteCell', 2).circles, [4]);
});

test('toggleBreak at position N creates two entries starting on the same ring cell', () => {
  const { model } = imp();
  const next = run(model, 'toggleBreak', 8);
  assert.deepEqual(next.cut.starts, [0, 3, 6, 8, 10, 12]);
  assert.deepEqual(sc.coincidentStarts(next), [0]);
  assert.deepEqual(sc.coincidentStarts(model), []);
  assert.deepEqual(run(next, 'toggleBreak', 8).cut.starts, [0, 3, 6, 10, 12]);
});

test('toggleBreak: removing a break orphans its clue; 0 and out of range return the model itself', () => {
  const { model } = imp();
  assert.deepEqual(run(model, 'toggleBreak', 10).orphans.map(o => [o.clue, o.from]), [['e4', 'entry 4']]);
  assert.equal(run(model, 'toggleBreak', 0), model);
  assert.equal(run(model, 'toggleBreak', 16), model);
});

test('setShape sets the shape, and null clears it', () => {
  const turned = run(imp().model, 'setShape', 'turn');
  assert.equal(turned.shape, 'turn');
  assert.equal(run(turned, 'setShape', null).shape, null);
});

// ── completeness ────────────────────────────────────────────────────────────

test('completeness: title, empty ring cells, entries without clues, then orphans', () => {
  const blank = sc.completeness(sc.newModel({ cells: 16 })).map(d => d.message);
  assert.deepEqual(blank, [
    'Give the puzzle a title.',
    'Ring cells 1–16 are empty.',
    'Entry 1 (ring cells 1–16) has no clue.',
  ]);
  const { model } = imp();
  assert.deepEqual(sc.completeness(model), []);
  let m = model;
  for (const k of [2, 3, 4]) m = run(m, 'setCell', k, '');
  assert.equal(sc.completeness(m)[0].message, 'Ring cells 3–5 are empty.');
  assert.equal(sc.completeness(run(model, 'setCell', 4, ''))[0].message, 'Ring cell 5 is empty.');
  const noClue = sc.completeness(run(model, 'setClue', 2, ''));
  assert.equal(noClue[0].message, 'Entry 3 (ring cells 7–2) has no clue.');
  assert.deepEqual(noClue[0].target, { entry: 2 });
  const orphaned = run(model, 'toggleBreak', 10);
  assert.match(sc.completeness(orphaned).pop().message, /^Unattached clue "e4" \(from entry 4\)/);
});

test('isModel looks inside: cells, starts, entries and circles must be sound', () => {
  const { model } = imp();
  assert.equal(sc.isModel(model), true);
  const bad = (patch) => assert.equal(sc.isModel({ ...model, ...patch }), false, JSON.stringify(patch).slice(0, 60));
  bad({ shape: 'hexagon' });
  bad({ ring: [null, ...model.ring.slice(1)] });
  bad({ ring: ['A', ...model.ring.slice(1)] });
  bad({ cut: { ...model.cut, entries: model.cut.entries.slice(1) } });
  bad({ cut: { ...model.cut, starts: [1, ...model.cut.starts.slice(1)] } });
  bad({ cut: { ...model.cut, starts: [0, 5, 3, 10, 12] } });
  bad({ cut: { ...model.cut, starts: [0, 3, 6, 10, 99] } });
  bad({ cut: { ...model.cut, entries: model.cut.entries.map(e => ({ id: e.id })) } });
  bad({ circles: ['x'] });
  bad({ circles: [99] });
});

// ── navigation helpers the editor uses ──────────────────────────────────────

test('navigation helpers: wrap at both ends, Tab jumps, and | at the caret', () => {
  const { model } = imp();                                   // 16 positions, starts [0,3,6,10,12]
  assert.equal(sc.stepPosition(model, 15, 1), 0);
  assert.equal(sc.stepPosition(model, 0, -1), 15);
  assert.equal(sc.entryStartPosition(model, 4, 1), 6);
  assert.equal(sc.entryStartPosition(model, 13, 1), null);   // past the last entry: Tab leaves the board
  assert.equal(sc.entryStartPosition(model, 4, -1), 3);
  assert.equal(sc.entryStartPosition(model, 0, -1), null);
  assert.deepEqual(sc.breakAtCaret(model, 9), { index: 9 });
  assert.deepEqual(sc.breakAtCaret(model, 0), { message: 'Entry 1 always starts at the first cell of lap 1.' });
  assert.equal(sc.entryAtPosition(model, 9), 2);
});
