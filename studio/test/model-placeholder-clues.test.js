'use strict';

// Placeholder clues: the text itself, the Fill empty clues command, and the preview-only
// rule (the header of src/model/placeholderClues.js), which spans doc.js and app.js.
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { placeholderClue, fillEmptyClues, emptyClueCount } = require('../src/model/placeholderClues');
const { STRUCTURED } = require('../src/model/kinds');
const { puzzleText, previewText } = require('../src/model/doc');
const { initialState, reduce, previewHtml, previewIsStale, usesPlaceholders } = require('../src/model/app');
const { canUndo } = require('../src/model/history');
const { blankDoc, defaultSize, openExample } = require('./helpers');

const spiral = STRUCTURED.spiral;
const opened = (doc) => reduce(initialState(), { type: 'OPEN_DOC', doc });
const ok = (html) => ({ html, errors: [], warnings: [] });

// A 40-cell Spiral with its title and every cell filled, and no clue yet.
function unclued() {
  const doc = blankDoc();
  let m = spiral.commands.setHeader(doc.model, 'title', 'T');
  [...'abcdefghijklmnopqrstuvwxyzabcdefghijklmn'].forEach((ch, i) => { m = spiral.commands.setCell(m, i, ch); });
  return { ...doc, model: m };
}
const withCluesFilled = (doc) => ({ ...doc, model: fillEmptyClues(doc.model, spiral.mapEntries) });

test('placeholderClue is deterministic, varies by index, and is clue-length', () => {
  assert.equal(placeholderClue(3), placeholderClue(3));
  assert.notEqual(placeholderClue(0), placeholderClue(1));
  assert.ok(new Set([0, 1, 2, 3].map(placeholderClue)).size >= 3);
  for (let i = 0; i < 20; i++) assert.ok(placeholderClue(i).length >= 40, 'long enough to wrap');
});

for (const [kind, K] of Object.entries(STRUCTURED)) {
  test(`[${kind}] fillEmptyClues fills every empty clue, keeps the rest, and leaves the original alone`, () => {
    const model = K.newModel(defaultSize(K));
    const n = emptyClueCount(model, K.mapEntries);
    assert.ok(n > 0);
    let first = true;   // give the first entry a real clue
    const withOne = K.mapEntries(model, e => { if (first) { first = false; return { ...e, clue: 'Mine' }; } return e; });
    const filled = fillEmptyClues(withOne, K.mapEntries);
    assert.equal(emptyClueCount(filled, K.mapEntries), 0);
    assert.equal(emptyClueCount(withOne, K.mapEntries), n - 1, 'input not mutated');
    const clues = [];
    K.mapEntries(filled, e => { clues.push(e.clue); return e; });
    assert.equal(clues[0], 'Mine');
    if (clues.length > 1) assert.equal(clues[1], placeholderClue(1));
    assert.equal(fillEmptyClues(filled, K.mapEntries), filled, 'nothing to fill returns the same model');
  });

  test(`[${kind}] an example with one clue cleared has no puzzleText but has a previewText`, () => {
    const doc = openExample(kind);
    assert.equal(doc.mode, 'structured');
    let first = true;
    const cleared = { ...doc, model: K.mapEntries(doc.model, e => { if (first) { first = false; return { ...e, clue: '' }; } return e; }) };
    assert.equal(puzzleText(cleared), null);
    assert.notEqual(previewText(cleared), null);
  });
}

// The reducer and history are shared; only the command is per kind (model-kinds.test.js).
test('the fill command is one undo step', () => {
  let s = opened(blankDoc());
  const before = s.doc.model;
  s = reduce(s, { type: 'MODEL_COMMAND', name: 'fillEmptyClues', args: [], now: 5 });
  assert.equal(emptyClueCount(s.doc.model, spiral.mapEntries), 0);
  assert.equal(canUndo(s.history), true);
  s = reduce(s, { type: 'UNDO' });
  assert.equal(s.doc.model, before);
});

test('previewText fills clues for an otherwise complete puzzle; the real text stays null', () => {
  const doc = unclued();
  assert.equal(puzzleText(doc), null);
  assert.match(previewText(doc), /Lorem ipsum/);
  assert.equal(doc.model.cuts.inward.entries[0].clue, '', 'document untouched');
});

test('previewText is null while a cell is still empty, and equals puzzleText when complete', () => {
  assert.equal(previewText(blankDoc()), null);
  const done = withCluesFilled(unclued());
  assert.equal(previewText(done), puzzleText(done));
});

test('usesPlaceholders is true only while a clue is empty and the rest is complete', () => {
  assert.equal(usesPlaceholders(opened(unclued())), true);
  assert.equal(usesPlaceholders(opened(withCluesFilled(unclued()))), false);
  assert.equal(usesPlaceholders(opened(blankDoc())), false);
});

test('a preview result for the placeholder text is shown, and is not stale', () => {
  let s = opened(unclued());
  s = reduce(s, { type: 'PREVIEW_RESULT', text: previewText(s.doc), result: ok('<p>x</p>') });
  assert.equal(previewHtml(s), '<p>x</p>');
  assert.equal(previewIsStale(s), false);
  // The real document still has no export-ready check.
  assert.equal(puzzleText(s.doc), null);
});

test('a preview result for text that has since changed is dropped', () => {
  const s = reduce(opened(unclued()), { type: 'PREVIEW_RESULT', text: 'old', result: ok('<p>x</p>') });
  assert.equal(previewHtml(s), null);
});

test('the preview never goes back to an older build while a newer good one exists', () => {
  let s = opened(withCluesFilled(unclued()));
  s = reduce(s, { type: 'CHECK_RESULT', text: puzzleText(s.doc), result: ok('A') });
  assert.equal(previewHtml(s), 'A');
  // Clearing a clue: the placeholder build B replaces A.
  s = reduce(s, { type: 'MODEL_COMMAND', name: 'setClue', args: ['inward', 0, ''], now: 5 });
  s = reduce(s, { type: 'PREVIEW_RESULT', text: previewText(s.doc), result: ok('B') });
  assert.equal(previewHtml(s), 'B');
  // Clearing a cell too: nothing can be built; the page stays on B, not the stale A.
  s = reduce(s, { type: 'MODEL_COMMAND', name: 'setCell', args: [0, ''], now: 6 });
  assert.equal(previewHtml(s), 'B');
  // Filling the last empty clue: the check of the new text isn't in yet; still B, then C.
  s = reduce(s, { type: 'MODEL_COMMAND', name: 'setCell', args: [0, 'a'], now: 7 });
  s = reduce(s, { type: 'MODEL_COMMAND', name: 'setClue', args: ['inward', 0, 'Mine'], now: 8 });
  assert.equal(previewHtml(s), 'B');
  s = reduce(s, { type: 'CHECK_RESULT', text: puzzleText(s.doc), result: ok('C') });
  assert.equal(previewHtml(s), 'C');
});

test('puzzleText and previewText are stable per model and recompute when the model changes', () => {
  const doc = unclued();
  const first = previewText(doc);
  assert.equal(previewText(doc), first);
  assert.equal(previewText({ ...doc }), first, 'same model, same text');
  const done = withCluesFilled(doc);
  const text = puzzleText(done);
  assert.equal(puzzleText(done), text);
  const edited = { ...done, model: spiral.commands.setClue(done.model, 'inward', 0, 'Changed clue') };
  assert.match(puzzleText(edited), /Changed clue/);
  assert.equal(puzzleText(done), text, 'the old model keeps its text');
  const cleared = { ...doc, model: spiral.commands.setCell(doc.model, 0, '') };
  assert.equal(previewText(cleared), null);
  assert.equal(previewText(doc), first);
});
