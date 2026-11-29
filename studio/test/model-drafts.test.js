'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { newDoc } = require('../src/model/doc');
const { STRUCTURED } = require('../src/model/kinds');
const { serializeDraft, parseDraft, indexEntry } = require('../src/model/drafts');
const { openExample } = require('./helpers');

const doc = newDoc({ id: 'd1', now: 7, kind: 'spiral', yaml: 'kind: spiral\n' });
const NOT_A_DRAFT = /Not a studio draft file/;

test('serializeDraft then parseDraft round-trips the document', () => {
  const text = serializeDraft(doc, '2026-10-06T00:00:00.000Z');
  assert.deepEqual(parseDraft(text), doc);
  assert.equal(JSON.parse(text).savedAt, '2026-10-06T00:00:00.000Z');
});

test('a structured draft of every kind round-trips', () => {
  for (const kind of Object.keys(STRUCTURED)) {
    const d = openExample(kind);
    assert.equal(d.mode, 'structured', kind);
    assert.deepEqual(parseDraft(serializeDraft(d, 'x')), d, kind);
  }
});

test('parseDraft names the version of a draft from a newer studio', () => {
  assert.throws(() => parseDraft('{"studio":2}'), /saved by a newer studio \(version 2\)/);
});

test('parseDraft refuses a file that is not a draft, or a draft with no document it can open', () => {
  const cases = {
    'not JSON': 'kind: spiral',
    'not a draft': '{}',
    'no document': '{"studio":1}',
    'not a studio document': '{"studio":1,"doc":{"yaml":"x"}}',
    'a yaml document with no text': '{"studio":1,"doc":{"id":"x","mode":"yaml"}}',
    'a muddled document with no file': '{"studio":1,"doc":{"id":"x","mode":"muddled","yaml":"","muddled":null}}',
    'an unknown mode': '{"studio":1,"doc":{"id":"x","mode":"nonsense","yaml":""}}',
    'a structured model of no known shape': '{"studio":1,"doc":{"id":"x","mode":"structured","model":{"kind":"spiral"}}}',
    'a structured model missing its cut': '{"studio":1,"doc":{"id":"x","mode":"structured","model":{"kind":"snake-charmer","ring":[]}}}',
  };
  for (const [why, text] of Object.entries(cases)) assert.throws(() => parseDraft(text), NOT_A_DRAFT, why);
});

// A structured draft whose model is shaped wrongly must be refused when it is read, not
// crash the reducer when the document opens.
test('parseDraft refuses a structured draft whose model is not sound', () => {
  const draftOf = (mutate) => {
    const d = JSON.parse(JSON.stringify(openExample('spiral')));
    mutate(d);
    return JSON.stringify({ studio: 1, doc: d });
  };
  const cases = {
    'cuts not shaped like cuts': d => { d.model.cuts = { inward: {}, outward: {} }; },
    'entries not a list': d => { d.model.cuts.inward.entries = 'x'; },
    'starts not from 0': d => { d.model.cuts.outward.starts = [1, 2]; },
    'an entry short': d => { d.model.cuts.inward.entries = d.model.cuts.inward.entries.slice(1); },
    'a null entry': d => { d.model.cuts.inward.entries[0] = null; },
    'cells not letters': d => { d.model.cells = d.model.cells.map(() => 5); },
    'a circle off the board': d => { d.model.circles = [d.model.cells.length + 3]; },
    'no kind on the document': d => { d.kind = null; },
    'a document kind unlike its model': d => { d.kind = 'snake-charmer'; },
  };
  for (const [why, mutate] of Object.entries(cases)) assert.throws(() => parseDraft(draftOf(mutate)), NOT_A_DRAFT, why);
});

test('parseDraft fills in missing options with the defaults', () => {
  const d = parseDraft('{"studio":1,"doc":{"id":"x","mode":"yaml","yaml":"a","options":{"font":"link"}}}');
  assert.deepEqual(d.options, { font: 'link', hashedPreview: false, phoneWidth: false, previewTheme: null });
  assert.equal(parseDraft('{"studio":1,"doc":{"id":"x","mode":"yaml","yaml":"a"}}').options.font, 'embed');
});

test('a draft with an unknown previewTheme loads with it null; a known one is kept', () => {
  const draft = (t) => `{"studio":1,"doc":{"id":"x","mode":"yaml","yaml":"a","options":{"previewTheme":${JSON.stringify(t)}}}}`;
  assert.equal(parseDraft(draft('nonsense')).options.previewTheme, null);
  assert.equal(parseDraft(draft(7)).options.previewTheme, null);
  assert.equal(parseDraft(draft('skeleton')).options.previewTheme, 'skeleton');
});

test('indexEntry carries what the draft list shows', () => {
  assert.deepEqual(indexEntry(doc, 'My Puzzle'), { id: 'd1', title: 'My Puzzle', kind: 'spiral', updatedAt: 7 });
});
