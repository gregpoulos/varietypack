'use strict';

// The Marching Bands kind module's own rules. What every kind does the same way is in
// model-kinds.test.js.
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const mb       = require('../src/model/kinds/marching-bands');
const { commandRunner, structureError } = require('./helpers');

// A 5×5 puzzle (the validator's own minimal one): the center cell is a block.
//   r0: A B C D E   r1: F G H I J   r2: K L # M N   r3: O P Q R S   r4: T U V W X
const puzzle = () => ({
  kind: 'marching-bands', title: 'T',
  rows: [
    { entries: [{ clue: 'r1a', answer: 'AB' }, { clue: 'r1b', answer: 'CDE' }] },
    { entries: [{ clue: 'r2a', answer: 'FG' }, { clue: 'r2b', answer: 'HIJ' }] },
    { entries: [{ clue: 'r3a', answer: 'KL' }, { clue: 'r3b', answer: 'MN' }] },
    { entries: [{ clue: 'r4a', answer: 'OPQ' }, { clue: 'r4b', answer: 'RS' }] },
    { entries: [{ clue: 'r5a', answer: 'TU' }, { clue: 'r5b', answer: 'VWX' }] },
  ],
  bands: [
    { entries: [{ clue: 'Aa', answer: 'ABCDE' }, { clue: 'Ab', answer: 'JNSX' }, { clue: 'Ac', answer: 'WVUT' }, { clue: 'Ad', answer: 'OKF' }] },
    { entries: [{ clue: 'Ba', answer: 'GHI' }, { clue: 'Bb', answer: 'MR' }, { clue: 'Bc', answer: 'QP' }, { clue: 'Bd', answer: 'L' }] },
  ],
});
const imp = (p = puzzle()) => mb.fromYaml(p);
const run = commandRunner(mb);

// ── labels ──────────────────────────────────────────────────────────────────

test('isCenter: only the middle cell of an odd grid', () => {
  assert.equal(mb.isCenter(5, 13), true);
  assert.equal(mb.isCenter(4, 13), false);
});

test('shortLabel and entryName match the solver\'s clue labels', () => {
  assert.equal(mb.shortLabel('rows', 2, 1), '3b');
  assert.equal(mb.shortLabel('bands', 0, 3), 'Ad');
  assert.equal(mb.entryName('rows', 2, 1), 'Row 3 · b');
  assert.equal(mb.entryName('bands', 0, 3), 'Band A · d');
});

// ── new, import, export ─────────────────────────────────────────────────────

test('newModel: blank cells, one entry per row and band', () => {
  const m = mb.newModel({ size: 5 });
  assert.equal(m.cells.length, 25);
  assert.ok(m.cells.every(c => c === ''));
  assert.equal(m.rows.length, 5);
  assert.equal(m.bands.length, 2);
  assert.ok([...m.rows, ...m.bands].every(c => c.starts.length === 1 && c.entries.length === 1));
  assert.equal(m.emitSize, true);
  assert.equal(m.size, 5);
});

test('fromYaml: N = 5 gives the cells and the starts', () => {
  const { model, warnings } = imp();
  assert.deepEqual(warnings, []);
  assert.equal(model.size, 5);
  assert.equal(model.emitSize, false);
  assert.equal(model.cells[12], '');                              // the center
  assert.equal(model.cells.slice(0, 5).join(''), 'abcde');
  assert.equal(model.cells.slice(10, 15).join(''), 'klmn');
  assert.deepEqual(model.rows[2].starts, [0, 2]);
  assert.deepEqual(model.bands[0].starts, [0, 5, 9, 13]);
  assert.deepEqual(model.bands[1].starts, [0, 3, 5, 7]);
  assert.equal(model.nextId, 5 * 2 + 8 + 1);
});

// A band's bottom edge reads its row backward, so a rebus spelled backward there is the
// same cell, and the author's spelling survives a round trip.
test('fromYaml/toYaml: a bottom-edge band rebus spelled backward agrees, and keeps its spelling', () => {
  const p = puzzle();
  p.rows[4].entries[1].answer = '[VY]WX';         // cell (5,3) is "vy"
  p.bands[0].entries[2].answer = 'W[YV]UT';       // band A reads row 5 right to left
  const { model, warnings } = imp(p);
  assert.deepEqual(warnings, []);
  assert.equal(model.cells[22], 'vy');
  assert.equal(mb.toYaml(model).bands[0].entries[2].answer, 'W[YV]UT');
});

test('fromYaml: a row/band conflict keeps the row and warns with both names', () => {
  const p = puzzle();
  p.bands[0].entries[1].answer = 'JNSZ';       // band A position 8 is cell (5,5): row letter X
  const { model, warnings } = imp(p);
  assert.equal(model.cells[24], 'x');
  assert.deepEqual(warnings, ['Cell (5, 5): kept "X" from Row 5 · b, discarded "Z" from Band A · b']);
});

test('fromYaml: counts and sums that do not tile throw StructureErrors', () => {
  const badBand = puzzle();
  badBand.bands[0].entries[3].answer = 'OK';
  assert.throws(() => imp(badBand), structureError(/Band A/));
  const fewRows = puzzle();
  fewRows.rows.pop();
  assert.throws(() => imp(fewRows), structureError(/rows/));
  const badRow = puzzle();
  badRow.rows[0].entries[1].answer = 'CD';
  assert.throws(() => imp(badRow), structureError(/row 1 has 4 cells, so there should be 4 rows/));   // row 1 sets N
  assert.throws(() => imp({ ...puzzle(), size: 7 }), structureError(/size/));
});

test('fromYaml: a one-sided circle is completed with a warning naming the entry', () => {
  const p = puzzle();
  p.rows[0].entries[0].styles = { circle: [1] };    // cell (1, 2); band A also covers it
  const { model, warnings } = imp(p);
  assert.deepEqual(model.circles, [2]);
  assert.deepEqual(warnings, ['Completed the circle on cell (1, 2) (added to Band A · a)']);
});

test('toYaml: circles are written on both the row and the band entry; size only when emitSize', () => {
  const p = puzzle();
  p.rows[0].entries[0].styles = { circle: [1] };
  p.bands[0].entries[0].styles = { circle: [1] };
  const { model } = imp(p);
  const out = mb.toYaml(model);
  assert.deepEqual(out.rows[0].entries[0].styles, { circle: [1] });
  assert.deepEqual(out.bands[0].entries[0].styles, { circle: [1] });
  assert.ok(!('size' in out));
  assert.deepEqual(Object.keys(mb.toYaml({ ...model, emitSize: true })), ['kind', 'title', 'size', 'rows', 'bands']);
});

// ── commands ────────────────────────────────────────────────────────────────

test('setCell and toggleCircle leave the center alone', () => {
  const { model } = imp();
  assert.equal(run(model, 'setCell', 1, 'Z').cells[0], 'z');
  assert.equal(run(model, 'setCell', 13, 'x'), model);
  assert.equal(run(model, 'toggleCircle', 13), model);
});

test('toggleBreak: splitting then joining a row restores one entry and orphans the joined clue', () => {
  const { model } = imp();
  const joined = run(model, 'toggleBreak', 'rows', 0, 2);              // row 0 already has a start at 2, so this joins
  assert.deepEqual(joined.rows[0].starts, [0]);
  assert.equal(joined.rows[0].entries.length, 1);
  assert.deepEqual(joined.orphans.map(o => [o.clue, o.from]), [['r1b', 'Row 1 · b']]);
  const resplit = run(joined, 'toggleBreak', 'rows', 0, 2);
  assert.deepEqual(resplit.rows[0].starts, [0, 2]);
  assert.equal(resplit.rows[0].entries.length, 2);
  assert.equal(resplit.rows[0].entries[1].clue, '');
});

test('toggleBreak: i = 0 and out-of-range indexes return the model itself', () => {
  const { model } = imp();
  assert.equal(run(model, 'toggleBreak', 'rows', 0, 0), model);
  assert.equal(run(model, 'toggleBreak', 'bands', 1, 0), model);
  assert.equal(run(model, 'toggleBreak', 'rows', 0, 99), model);
});

test('resize 5 → 7: content stays top-left, a center-row break is mapped by column, band clues are orphaned', () => {
  const { model } = imp();
  const next = run(model, 'resize', 7);
  assert.equal(next.size, 7);
  assert.equal(next.cells.length, 49);
  assert.equal(next.cells[0], 'a');
  assert.equal(next.cells[2 * 7 + 1], model.cells[2 * 5 + 1]);
  assert.equal(next.rows.length, 7);
  assert.equal(next.bands.length, 3);
  // the 5×5's center row (index 2) broke before column 3 (0-based; index 2 of its 4
  // cells); in the 7×7 row 2 no longer skips a cell there, so the same column is index 3
  assert.deepEqual(next.rows[2].starts, [0, 3]);
  // bands: each kept band keeps only its first clue; the rest are orphaned
  assert.deepEqual(next.bands.map(c => c.starts), [[0], [0], [0]]);
  // row 4's break (OPQ | RS) is before column 4, which is the 7×7's center: it can't
  // survive
  assert.deepEqual(next.rows[3].starts, [0]);
  assert.ok(next.orphans.some(o => o.clue === 'r4b' && o.from === 'Row 4 · b'));
  const lost = mb.resizeLosses(model, 7);
  assert.deepEqual(lost, { rowClues: 1, bandClues: 3 + 3 });
  assert.equal(next.orphans.length, lost.rowClues + lost.bandClues);
});

test('resize 7 → 5: removed rows orphan their clues and the new center is empty', () => {
  let m = run(imp().model, 'resize', 7);
  m = run(m, 'setClue', 'rows', 6, 0, 'last row');
  m = run(m, 'setCell', 17, 'q');                                          // 7×7 cell (2, 2): the 5×5's center
  const next = run(m, 'resize', 5);
  assert.equal(next.rows.length, 5);
  assert.equal(next.cells[12], '');
  assert.ok(next.orphans.some(o => o.clue === 'last row' && o.from === 'Row 7 · a'));
  const lost = mb.resizeLosses(m, 5);
  assert.ok(lost.rowClues >= 1);
  assert.equal(next.orphans.length - m.orphans.length, lost.rowClues + lost.bandClues);
});

test('resize keeps circles still on the board, and the new center takes none', () => {
  const grown = run(run(imp().model, 'toggleCircle', 2), 'resize', 7);
  assert.deepEqual(grown.circles, [2]);
  assert.equal(run(grown, 'toggleCircle', 25), grown);                    // 7×7 cell (3, 3) is its center
});

test('resize ignores a size the size field refuses, and the current size', () => {
  const { model } = imp();
  for (const bad of [NaN, 2, 4.5, '7', null, undefined, 26, 30, 5]) assert.equal(run(model, 'resize', bad), model, String(bad));
  assert.equal(run(model, 'resize', 25).size, 25);
});

// ── completeness ────────────────────────────────────────────────────────────

test('completeness: title, empty cells (capped), entries without clues, then orphans', () => {
  const blank = mb.completeness(mb.newModel({ size: 5 })).map(d => d.message);
  assert.equal(blank[0], 'Give the puzzle a title.');
  assert.match(blank[1], /^Empty cells: \(1, 1\), \(1, 2\), .*, \(2, 5\), and 14 more\.$/);
  assert.equal(blank[2], 'Row 1 · a has no clue.');
  assert.ok(blank.includes('Band B · a has no clue.'));
  assert.deepEqual(mb.completeness(imp().model), []);
  assert.equal(mb.completeness(run(imp().model, 'setCell', 1, ''))[0].message, 'Cell (1, 1) is empty.');
  const orphaned = run(imp().model, 'toggleBreak', 'rows', 0, 2);
  assert.match(mb.completeness(orphaned).pop().message, /^Unattached clue "r1b" \(from Row 1 · b\)/);
});

test('isModel looks inside: the grid, the cuts, and circles on real non-center cells', () => {
  const { model } = imp();
  assert.equal(mb.isModel(model), true);
  assert.equal(mb.isModel({ ...model, circles: [1, 25] }), true);
  const bad = (patch) => assert.equal(mb.isModel({ ...model, ...patch }), false, JSON.stringify(patch).slice(0, 50));
  bad({ cells: model.cells.slice(1) });
  bad({ rows: model.rows.slice(1) });
  bad({ size: 'x' });
  const cells = model.cells.slice();
  cells[12] = 'x';
  bad({ cells });                                                  // the center holds a letter
  bad({ circles: [0] });                                           // ids start at 1
  bad({ circles: [13] });                                          // the 5×5's center
  bad({ circles: [26] });
});

// ── navigation helpers the editor uses (ids are 1-based) ────────────────────

test('navigation helpers: advance, spatial moves, group steps, break at the caret', () => {
  const { model } = imp();
  assert.equal(mb.advance(model, 'rows', 5, 1), null);                     // the end of row 1: stops
  assert.equal(mb.advance(model, 'rows', 2, 1), 3);
  assert.equal(mb.advance(model, 'rows', 12, 1), 14);                      // skips the center
  assert.equal(mb.advance(model, 'rows', 3, -1), 2);
  assert.equal(mb.advance(model, 'bands', 5, 1), 10);                      // top-right corner → down the right side
  assert.equal(mb.advance(model, 'bands', 6, 1), 1);                       // the band's last cell wraps to its first
  assert.equal(mb.advance(model, 'bands', 1, -1), 6);
  assert.equal(mb.moveSpatial(model, 8, 1, 0), 18);                        // arrowTarget (layout.test.js), sized by the model
  assert.equal(mb.stepGroup(model, 'rows', 3, 1), 6);                      // the first cell of the next row
  assert.equal(mb.stepGroup(model, 'rows', 3, -1), null);                  // before the first row: Tab leaves the board
  assert.equal(mb.stepGroup(model, 'rows', 21, 1), null);                  // after the last row
  assert.equal(mb.stepGroup(model, 'bands', 3, 1), 7);                     // band B starts at (2, 2)
  assert.deepEqual(mb.breakAtCaret(model, 'rows', 3), { command: ['toggleBreak', ['rows', 0, 2]] });
  assert.match(mb.breakAtCaret(model, 'rows', 1).message, /first entry always starts in its first cell/);
  assert.match(mb.breakAtCaret(model, 'bands', 1).message, /top-left corner/);
});

test('stepBack: the previous id along the path, and nothing before a path\'s first cell', () => {
  const { model } = imp();
  assert.equal(mb.stepBack(model, 'rows', 3), 2);
  assert.equal(mb.stepBack(model, 'rows', 14), 12);               // skips the center
  assert.equal(mb.stepBack(model, 'rows', 1), null);
  assert.equal(mb.stepBack(model, 'bands', 10), 5);
  assert.equal(mb.stepBack(model, 'bands', 1), null);             // a band's first cell: it does not wrap to the last
});

test('entryOfCell and entryIds: which entry covers a cell, and the cells of an entry', () => {
  const { model } = imp();
  assert.deepEqual(mb.entryOfCell(model, 'rows', 14), { g: 2, j: 1 });
  assert.deepEqual(mb.entryOfCell(model, 'bands', 14), { g: 1, j: 1 });
  assert.deepEqual(mb.entryIds(model, 'bands', 1, 1), [14, 19]);
  assert.deepEqual(mb.entryIds(model, 'rows', 0, 1), [3, 4, 5]);
});
