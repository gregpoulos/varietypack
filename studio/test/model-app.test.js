'use strict';

// The app reducer and the selectors the UI reads from its state. The placeholder-clue
// preview has its own tests in model-placeholder-clues.test.js.
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const yaml     = require('js-yaml');
const { blankDoc, deepFreeze, spiralPuzzle } = require('./helpers');
const { newDoc, openText, puzzleText, toYamlMode, toStructuredMode } = require('../src/model/doc');
const { initialState, reduce, phaseForJump, canExport, previewHtml, previewIsStale, problemsLabel } = require('../src/model/app');
const { canUndo } = require('../src/model/history');

// A YAML-mode document, and check results for it.
const yamlDoc = newDoc({ id: 'a', now: 1, kind: null, yaml: 'kind: spiral\n' });
const clean = { parseError: null, kind: 'spiral', muddled: false, theme: null, title: 'T', html: '<p>ok</p>', errors: [], warnings: [], notes: [] };
const failing = { ...clean, html: null, errors: ['bad'] };

const opened = (doc = yamlDoc) => reduce(initialState(), { type: 'OPEN_DOC', doc });
const checked = (state, result, text = puzzleText(state.doc)) => reduce(state, { type: 'CHECK_RESULT', text, result });
// The complete Spiral (helpers.js) opened in its structured editor, and a command on it.
const structuredText = (p = spiralPuzzle()) => yaml.dump(p);
const structured = () => opened(openText(structuredText(), { id: 'a', now: 1 }).doc);
const cmd = (s, name, args = [], key) => reduce(s, { type: 'MODEL_COMMAND', name, args, key, now: 5 });

// ── opening, closing and switching mode ─────────────────────────────────────

test('OPEN_DOC: sets the doc, clears check state, starts on the board', () => {
  let s = checked(opened(), clean);
  s = reduce({ ...s, view: 'test', dialog: 'export' }, { type: 'OPEN_DOC', doc: yamlDoc, message: 'hi' });
  assert.equal(s.doc, yamlDoc);
  assert.equal(s.check, null);
  assert.equal(s.checkedText, null);
  assert.equal(s.lastGoodHtml, null);
  assert.equal(s.view, 'board');
  assert.equal(s.dialog, null);
  assert.equal(s.message, 'hi');
});

test('OPEN_DOC lands on the view it is given, but a YAML doc has no Clues phase', () => {
  assert.equal(reduce(initialState(), { type: 'OPEN_DOC', doc: blankDoc(), view: 'clues' }).view, 'clues');
  assert.equal(reduce(initialState(), { type: 'OPEN_DOC', doc: yamlDoc, view: 'clues' }).view, 'board');
});

test('OPEN_DOC with a structured doc starts a history and a completeness list', () => {
  const s = structured();
  assert.equal(s.history.present, s.doc.model);
  assert.deepEqual(s.completeness, []);
  assert.ok(opened(blankDoc()).completeness.length > 0);
});

test('CLOSE_DOC returns to the welcome screen', () => {
  assert.equal(reduce(opened(), { type: 'CLOSE_DOC' }).doc, null);
});

test('SWITCH_MODE replaces the doc, lands on the board, drops the history and sets the message', () => {
  let s = cmd(structured(), 'setClue', ['inward', 0, 'x']);
  s = reduce({ ...s, view: 'clues' }, { type: 'SWITCH_MODE', doc: toYamlMode(s.doc), message: 'now YAML' });
  assert.equal(s.doc.mode, 'yaml');
  assert.equal(s.view, 'board');
  assert.equal(s.history, null);
  assert.equal(s.message, 'now YAML');
});

test('SWITCH_MODE keeps a check of the same text (see the reducer)', () => {
  const s = checked(structured(), clean);
  const y = toYamlMode(s.doc);
  const inYaml = reduce(s, { type: 'SWITCH_MODE', doc: y });
  assert.equal(inYaml.doc.mode, 'yaml');
  assert.equal(problemsLabel(inYaml).tone, 'ok');
  assert.ok(canExport(inYaml));
  // And back: the same text stays checked; text that changed is waiting for a new check.
  const back = reduce(inYaml, { type: 'SWITCH_MODE', doc: toStructuredMode(y).doc });
  assert.equal(problemsLabel(back).tone, 'ok');
  const changed = spiralPuzzle();
  changed.inward[0].clue = 'other';
  const edited = reduce(inYaml, { type: 'SWITCH_MODE', doc: toStructuredMode({ ...y, yaml: structuredText(changed) }).doc });
  assert.equal(problemsLabel(edited).tone, 'busy');
});

// ── checks, the preview and export ──────────────────────────────────────────

test('CHECK_RESULT: a stale result (text differs) leaves the state unchanged', () => {
  const s = opened();
  assert.deepEqual(checked(s, clean, 'something else'), s);
});

test('CHECK_RESULT: a passing check replaces lastGoodHtml', () => {
  let s = checked(opened(), clean);
  s = reduce(s, { type: 'SET_YAML', text: 'kind: spiral\n# x', now: 2 });
  s = checked(s, { ...clean, html: '<p>new</p>' });
  assert.equal(s.lastGoodHtml, '<p>new</p>');
  assert.equal(previewHtml(s), '<p>new</p>');
});

test('CHECK_RESULT: a failing check keeps lastGoodHtml, and the preview turns stale', () => {
  let s = checked(opened(), clean);
  assert.equal(previewIsStale(s), false);
  s = reduce(s, { type: 'SET_YAML', text: 'kind: spiral\nbroken', now: 2 });
  s = checked(s, failing);
  assert.equal(s.lastGoodHtml, '<p>ok</p>');
  assert.equal(previewHtml(s), '<p>ok</p>');
  assert.equal(previewIsStale(s), true);
});

test('previewIsStale: false when there is no good preview to be stale', () => {
  assert.equal(previewIsStale(checked(opened(), failing)), false);
});

test('CHECK_RESULT: records the detected kind without counting as an edit', () => {
  const s = checked(opened(), clean);
  assert.equal(s.doc.kind, 'spiral');
  assert.equal(s.doc.updatedAt, 1);
});

test('canExport: only once a clean check of the current text is in', () => {
  assert.equal(canExport(opened()), false, 'before any check');
  assert.equal(canExport(checked(opened(), failing)), false);
  assert.equal(canExport(checked(opened(), { ...clean, parseError: 'bad yaml' })), false);
  assert.equal(canExport(checked(opened(), clean)), true);
  assert.equal(canExport(checked(opened(), { ...clean, warnings: ['w'] })), true);
  assert.equal(canExport(reduce(checked(opened(), clean), { type: 'SET_YAML', text: 'changed', now: 2 })), false, 'text changed since');
});

test('problemsLabel: checking until a check for the current text arrives', () => {
  assert.deepEqual(problemsLabel(opened()), { text: 'Checking…', tone: 'busy' });
  const stale = reduce(checked(opened(), clean), { type: 'SET_YAML', text: 'changed', now: 2 });
  assert.equal(problemsLabel(stale).tone, 'busy');
});

test('problemsLabel: a parse error, problems, and a clean puzzle', () => {
  assert.deepEqual(problemsLabel(checked(opened(), { ...clean, html: null, parseError: 'x' })), { text: 'YAML error', tone: 'bad' });
  assert.deepEqual(problemsLabel(checked(opened(), failing)), { text: '1 problem', tone: 'bad' });
  assert.deepEqual(problemsLabel(checked(opened(), { ...failing, errors: ['a', 'b'] })), { text: '2 problems', tone: 'bad' });
  assert.deepEqual(problemsLabel(checked(opened(), clean)), { text: 'Ready to export', tone: 'ok' });
  assert.deepEqual(problemsLabel(checked(opened(), { ...clean, warnings: ['w'] })), { text: 'Ready to export · 1 warning', tone: 'ok' });
  assert.equal(problemsLabel(checked(opened(), { ...clean, warnings: ['w', 'v'] })).text, 'Ready to export · 2 warnings');
});

// ── structured documents ────────────────────────────────────────────────────

test('a command commits; undo and redo restore doc.model', () => {
  let s = structured();
  const before = s.doc.model;
  s = cmd(s, 'setClue', ['inward', 0, 'changed']);
  assert.equal(s.doc.model.cuts.inward.entries[0].clue, 'changed');
  assert.equal(s.doc.updatedAt, 5);
  assert.equal(canUndo(s.history), true);
  s = reduce(s, { type: 'UNDO' });
  assert.equal(s.doc.model, before);
  s = reduce(s, { type: 'REDO' });
  assert.equal(s.doc.model.cuts.inward.entries[0].clue, 'changed');
});

test('a command that returns the model itself changes nothing, not even the undo history', () => {
  const s = structured();
  assert.equal(cmd(s, 'setClue', ['inward', 99, 'x']), s);
});

test('typing in one clue coalesces into one undo step', () => {
  let s = structured();
  const before = s.doc.model;
  for (const t of ['c', 'cl', 'clu']) s = cmd(s, 'setClue', ['inward', 0, t], 'clue:inward:e1');
  s = reduce(s, { type: 'UNDO' });
  assert.equal(s.doc.model, before);
});

test('completeness updates with each command, and its count is the problems label', () => {
  let s = cmd(structured(), 'setClue', ['inward', 0, '']);
  assert.match(s.completeness[0].message, /Inward 1 .* has no clue/);
  assert.deepEqual(problemsLabel(s), { text: '1 problem', tone: 'bad' });
  s = cmd(s, 'setClue', ['inward', 0, 'back']);
  assert.deepEqual(s.completeness, []);
});

test('an incomplete structured doc can\'t export, and a check that arrives for it is dropped', () => {
  let s = checked(structured(), clean);
  assert.equal(canExport(s), true);
  s = cmd(s, 'setClue', ['inward', 0, '']);
  assert.equal(canExport(s), false);
  assert.equal(checked(s, clean, 'anything'), s);
});

test('previewIsStale: an empty cell makes the last good preview stale; a missing clue alone does not', () => {
  const s = checked(structured(), clean);
  assert.equal(previewIsStale(s), false);
  const noCell = cmd(s, 'setCell', [0, '']);
  assert.equal(puzzleText(noCell.doc), null);
  assert.equal(previewIsStale(noCell), true);
  // Placeholder clues stand in for a missing one (model-placeholder-clues.test.js).
  assert.equal(previewIsStale(cmd(s, 'setClue', ['inward', 0, ''])), false);
});

// ── the other actions ───────────────────────────────────────────────────────

test('SET_VIEW, dialogs, messages and drafts update their own field', () => {
  let s = opened();
  s = reduce(s, { type: 'SET_VIEW', view: 'test' });
  assert.equal(s.view, 'test');
  s = reduce(s, { type: 'SHOW_DIALOG', name: 'export' });
  assert.equal(s.dialog, 'export');
  s = reduce(s, { type: 'HIDE_DIALOG' });
  assert.equal(s.dialog, null);
  s = reduce(s, { type: 'SHOW_MESSAGE', text: 'note' });
  assert.equal(s.message, 'note');
  s = reduce(s, { type: 'CLEAR_MESSAGE' });
  assert.equal(s.message, null);
  s = reduce(s, { type: 'DRAFTS_CHANGED', drafts: [{ id: 'x' }] });
  assert.deepEqual(s.drafts, [{ id: 'x' }]);
});

test('SET_VIEW closes an open dialog', () => {
  const s = reduce({ ...opened(), dialog: 'export' }, { type: 'SET_VIEW', view: 'clues' });
  assert.equal(s.view, 'clues');
  assert.equal(s.dialog, null);
});

test('SET_OPTION edits the doc', () => {
  const s = reduce(opened(), { type: 'SET_OPTION', key: 'phoneWidth', value: true, now: 3 });
  assert.equal(s.doc.options.phoneWidth, true);
});

test('the reducer never mutates its input state', () => {
  const s = deepFreeze(checked(opened(), clean));
  for (const action of [
    { type: 'SET_YAML', text: 'z', now: 9 },
    { type: 'SET_OPTION', key: 'font', value: 'link', now: 9 },
    { type: 'SET_VIEW', view: 'test' },
    { type: 'CHECK_RESULT', text: puzzleText(s.doc), result: failing },
    { type: 'OPEN_DOC', doc: yamlDoc },
    { type: 'CLOSE_DOC' },
  ]) assert.doesNotThrow(() => reduce(s, action), action.type);
});

test('phaseForJump: a header field stays on the phase showing; a cell jumps to Board, a clue or loose clue to Clues', () => {
  const rows = [
    [{ header: 'title' }, 'clues', 'clues'],
    [{ header: 'title' }, 'test', 'board'],
    [{ header: 'title' }, 'board', 'board'],
    [{ cells: [1, 2] }, 'clues', 'board'],
    [{ orphan: 'e1' }, 'board', 'clues'],
    [{ key: 'A 0,0' }, 'board', 'clues'],
  ];
  for (const [target, view, want] of rows) assert.equal(phaseForJump(target, view), want, JSON.stringify([target, view]));
});
