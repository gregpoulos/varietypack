'use strict';

// The Crushword kind module's own rules. What every kind does the same way is in
// model-kinds.test.js, and the editor's keyboard rules in
// model-crushword-editing.test.js.
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const cw       = require('../src/model/kinds/crushword');
const { StructureError } = require('../src/model/errors');
const { commandRunner } = require('./helpers');

// The validator's own minimal puzzle: a fully open 3×3 grid, across {1,4,5}, down
// {1,2,3}.
const puzzle = () => ({
  kind: 'crushword', title: 'T',
  grid: ['...', '...', '...'],
  across: { 1: { clue: 'a1', answer: 'CAT' }, 4: { clue: 'a4', answer: 'DOG' }, 5: { clue: 'a5', answer: 'ANT' } },
  down:   { 1: { clue: 'd1', answer: 'CDA' }, 2: { clue: 'd2', answer: 'AON' }, 3: { clue: 'd3', answer: 'TGT' } },
});
const imp = (p = puzzle()) => cw.fromYaml(p);
const run = commandRunner(cw);
// A blank model for a grid given as strings. Its clues don't match the blocks; the grid
// checks read only blocks and cells.
function fromGrid(grid) {
  return { ...cw.newModel({ rows: grid.length, cols: grid[0].length }), blocks: grid.flatMap(row => [...row].map(ch => ch === '#')) };
}

// ── new, import, export ─────────────────────────────────────────────────────

test('newModel: all cells open and empty, with a clue per derived slot', () => {
  const m = cw.newModel({ rows: 9, cols: 17 });
  assert.equal(m.blocks.filter(b => !b).length, 153);
  assert.ok(m.cells.every(c => c === ''));
  assert.deepEqual(Object.keys(m.clues).sort(), cw.slots(m).map(s => s.key).sort());
  assert.equal(m.maxCellLetters, null);
});

test('fromYaml: the 3×3 puzzle gives its cells and clue keys', () => {
  const { model, warnings } = imp();
  assert.deepEqual(warnings, []);
  assert.deepEqual(model.cells, ['c', 'a', 't', 'd', 'o', 'g', 'a', 'n', 't']);
  assert.deepEqual(Object.keys(model.clues).sort(), ['A 0,0', 'A 1,0', 'A 2,0', 'D 0,0', 'D 0,1', 'D 0,2']);
  assert.equal(model.clues['A 1,0'].clue, 'a4');
});

test('fromYaml: an across/down conflict keeps across and warns', () => {
  const p = puzzle();
  p.down[1].answer = 'XDA';
  const { model, warnings } = imp(p);
  assert.equal(model.cells[0], 'c');
  assert.deepEqual(warnings, ['Cell (1, 1): kept "C" from across 1, discarded "X" from down 1']);
});

test('fromYaml: a numbering mismatch throws a StructureError naming it', () => {
  const p = puzzle();
  p.across[9] = p.across[5];
  delete p.across[5];
  assert.throws(() => imp(p), e => e instanceof StructureError && /across/.test(e.message) && /5|9/.test(e.message));
});

test('fromYaml: a wrong cell count, a bad grid and a bad maxCellLetters throw', () => {
  const short = puzzle();
  short.across[1].answer = 'CA';
  assert.throws(() => imp(short), StructureError);
  assert.throws(() => imp({ ...puzzle(), grid: ['..', '...'] }), StructureError);
  assert.throws(() => imp({ ...puzzle(), grid: ['..x', '...', '...'] }), StructureError);
  assert.throws(() => imp({ ...puzzle(), grid: ['###'] }), StructureError);
  assert.throws(() => imp({ ...puzzle(), maxCellLetters: 'x' }), StructureError);
});

test('fromYaml: circles are the union over entries, and a completion warns', () => {
  const p = puzzle();
  p.across[1].styles = { circle: [1] };            // (0,1) circled on across 1 only
  const { model, warnings } = imp(p);
  assert.deepEqual(model.circles, ['0,1']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^Completed the circle on cell \(1, 2\)/);
});

test('toYaml: numbers ascend, circles are written on both crossing entries, maxCellLetters only when set', () => {
  const { model } = imp();
  const y = cw.toYaml(cw.commands.toggleCircle(model, 1, 1));
  assert.deepEqual(Object.keys(y.across), ['1', '4', '5']);
  assert.deepEqual(y.across[4].styles, { circle: [1] });
  assert.deepEqual(y.down[2].styles, { circle: [1] });
  assert.ok(!('maxCellLetters' in y));
  assert.equal(cw.toYaml(cw.commands.setMaxCellLetters(model, 2)).maxCellLetters, 2);
});

// ── commands ────────────────────────────────────────────────────────────────

test('toggleBlock: clues of slots whose start survives are kept; a removed slot\'s clue is orphaned with its old number', () => {
  let m = cw.newModel({ rows: 5, cols: 5 });
  m = cw.commands.setClue(m, 'A 0,0', 'across one');
  m = cw.commands.setClue(m, 'A 1,0', 'across two');
  m = cw.commands.setClue(m, 'D 0,0', 'down one');
  assert.equal(cw.slots(m).find(s => s.key === 'A 1,0').num, 6);
  // Blocking (0,0): across 1 would start at (0,1) and down 1 at (1,0), so both old slot
  // keys go.
  const n = run(m, 'toggleBlock', 0, 0);
  assert.equal(n.clues['A 1,0'].clue, 'across two');
  assert.ok(!('A 0,0' in n.clues));
  assert.deepEqual(n.orphans.map(o => [o.clue, o.from]).sort(), [['across one', 'Across 1'], ['down one', 'Down 1']]);
  assert.equal(n.clues['A 0,1'].clue, '');                    // new slots get empty entries
  assert.equal(n.clues['D 1,0'].clue, '');
});

test('toggleBlock: blocking clears the cell\'s letters and circle, and toggling again reopens it', () => {
  let m = cw.newModel({ rows: 5, cols: 5 });
  m = cw.commands.setCell(m, 2, 2, 'ab');
  m = cw.commands.toggleCircle(m, 2, 2);
  const blocked = run(m, 'toggleBlock', 2, 2);
  assert.equal(blocked.blocks[12], true);
  assert.equal(blocked.cells[12], '');
  assert.deepEqual(blocked.circles, []);
  assert.equal(run(blocked, 'toggleBlock', 2, 2).blocks[12], false);
});

test('toggleBlock: blocking the last open cell returns the model itself', () => {
  const { model } = imp({ ...puzzle(), grid: ['..'], across: { 1: { clue: 'a', answer: 'AB' } }, down: {} });
  const m = run(model, 'toggleBlock', 0, 0);           // one open cell left
  assert.equal(m.blocks[0], true);
  assert.equal(run(m, 'toggleBlock', 0, 1), m);
});

test('setCell ignores blocks and does not truncate, and the crossing slot reads what is written', () => {
  const { model } = imp();
  assert.equal(run(model, 'setCell', 0, 0, 'ABCD').cells[0], 'abcd');
  const blocked = run(cw.newModel({ rows: 5, cols: 5 }), 'toggleBlock', 0, 0);
  assert.equal(run(blocked, 'setCell', 0, 0, 'a'), blocked);
  const n = ['x', 'y', 'z'].reduce((m, v, c) => run(m, 'setCell', 0, c, v), model);
  assert.deepEqual(n.cells.slice(0, 3), ['x', 'y', 'z']);
  const down = cw.slots(n).find(s => s.key === 'D 0,0');
  assert.deepEqual(down.cells.map(k => { const [r, c] = cw.parseCell(k); return n.cells[cw.cellIndex(n, r, c)]; }), ['x', 'd', 'a']);
});

test('toggleCircle circles an open cell or uncircles it, keeping circles in cell order', () => {
  const { model } = imp();
  assert.deepEqual(run(run(model, 'toggleCircle', 1, 1), 'toggleCircle', 1, 1).circles, []);
  assert.deepEqual(run(run(model, 'toggleCircle', 2, 0), 'toggleCircle', 0, 2).circles, ['0,2', '2,0']);
});

test('setMaxCellLetters sets or clears the limit, and refuses one out of range', () => {
  const { model } = imp();
  const four = run(model, 'setMaxCellLetters', 4);
  assert.equal(four.maxCellLetters, 4);
  assert.equal(run(four, 'setMaxCellLetters', null).maxCellLetters, null);
  assert.equal(run(model, 'setMaxCellLetters', 0), model);
  assert.equal(run(model, 'setMaxCellLetters', cw.MAX_CELL_LETTERS_LIMIT + 1), model);
});

test('resize keeps clues whose slot start survives and orphans the rest', () => {
  let m = cw.newModel({ rows: 5, cols: 5 });
  for (const s of cw.slots(m)) m = cw.commands.setClue(m, s.key, `clue ${s.key}`);
  const n = run(m, 'resize', 3, 5);                       // drops the bottom two rows
  assert.equal(n.rows, 3);
  assert.equal(n.cells.length, 15);
  assert.equal(n.clues['A 0,0'].clue, 'clue A 0,0');
  assert.ok(!('A 4,0' in n.clues));
  assert.ok(n.orphans.length > m.orphans.length);
  const grown = run(m, 'resize', 7, 5);
  assert.equal(grown.orphans.length, m.orphans.length);
  assert.equal(grown.cells.length, 35);
  assert.equal(grown.blocks.filter(Boolean).length, 0);
});

test('resize ignores a size outside 3–25 or the size it already is', () => {
  const m = cw.newModel({ rows: 5, cols: 5 });
  for (const [r, c] of [[5, 5], [2, 5], [5, 26], [5.5, 5], [5, 'x']]) assert.equal(run(m, 'resize', r, c), m, `${r}×${c}`);
});

// ── grid checks and completeness ────────────────────────────────────────────

test('gridChecks: the plus-shaped grid gives its five uncrossed cells', () => {
  const m = fromGrid(['.#.', '...', '.#.']);
  assert.deepEqual(cw.gridChecks(m).uncrossed.map(u => `${u.cell} ${u.dir}`),
    ['0,0 down', '0,2 down', '1,1 across', '2,0 down', '2,2 down']);
});

test('gridChecks: noEntry, missing, symmetric and connected', () => {
  const c = cw.gridChecks(fromGrid(['.#.', '###', '.#.']));
  assert.deepEqual(c.noEntry, ['0,0', '0,2', '2,0', '2,2']);
  assert.deepEqual(c.missing, ['A', 'D']);
  assert.equal(c.symmetric, true);
  assert.equal(c.connected, false);
  assert.equal(cw.gridChecks(fromGrid(['...', '...', '...'])).connected, true);
});

test('gridChecks: overfull follows maxCellLetters', () => {
  const { model } = imp();
  const m = { ...model, maxCellLetters: 2, cells: model.cells.map((c, i) => (i === 4 ? 'abc' : c)) };
  assert.deepEqual(cw.gridChecks(m).overfull, ['1,1']);
  assert.deepEqual(cw.gridChecks({ ...m, maxCellLetters: null }).overfull, []);
});

test('gridChecks: short counts letters, and only for filled slots', () => {
  const base = fromGrid(['..']);
  assert.deepEqual(cw.gridChecks({ ...base, cells: ['ail', 's'] }).short, []);           // [AIL]S: four letters
  assert.deepEqual(cw.gridChecks({ ...base, cells: ['a', 'b'] }).short, ['A 0,0']);      // AB: two
  assert.deepEqual(cw.gridChecks({ ...base, cells: ['a', ''] }).short, []);              // unfilled: not short yet
});

test('completeness: title, empty cells, no-entry cells, missing clues, overfull cells, orphans', () => {
  const msgs = cw.completeness(cw.newModel({ rows: 3, cols: 3 })).map(o => o.message);
  assert.ok(msgs.includes('Give the puzzle a title.'));
  assert.ok(msgs.some(m => /^Empty cells: \(1, 1\)/.test(m)));
  assert.ok(msgs.includes('Across 1 has no clue.'));
  assert.ok(msgs.includes('Down 2 has no clue.'));
  const { model } = imp();
  assert.deepEqual(cw.completeness(model), []);
  const over = { ...model, maxCellLetters: 2, cells: model.cells.map((c, i) => (i === 4 ? 'abc' : c)) };
  assert.ok(cw.completeness(over).some(o => o.message === 'Cell (2, 2) holds 3 letters; the limit is 2.'));
  const noEntry = { ...fromGrid(['.#.', '###', '.#.']), header: { title: 'T', extra: {} } };
  assert.ok(cw.completeness(noEntry).some(o => o.message === 'Cell (1, 1) is open but in no entry — block it or open a neighbor.'));
  assert.ok(cw.completeness({ ...model, orphans: [{ id: 'e9', clue: 'zz', from: 'Across 2' }] }).some(o => /Unattached clue "zz"/.test(o.message)));
});

test('isModel looks inside: cells may hold digits, and everything must fit the grid', () => {
  const { model } = imp();
  assert.equal(cw.isModel(model), true);
  assert.equal(cw.isModel({ ...model, cells: ['c', '4', 't', 'd', 'o', 'g', 'a', 'n', 't'] }), true);
  const bad = (patch) => assert.equal(cw.isModel({ ...model, ...patch }), false, JSON.stringify(patch).slice(0, 60));
  bad({ cells: model.cells.slice(1) });
  bad({ circles: ['9,9'] });
  bad({ clues: {} });
  bad({ maxCellLetters: 0 });
});
