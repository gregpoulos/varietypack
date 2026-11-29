'use strict';

// The kind-module contract, stated at the top of src/model/kinds/spiral.js, checked once
// over every kind in STRUCTURED: what each kind does the same way, through arguments of
// its own. What a kind does differently (its geometry, labels and messages) is tested in
// model-<kind>.test.js, and importing then exporting in model-roundtrip.test.js. A new
// kind adds a row to ADDRESS.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { STRUCTURED } = require('../src/model/kinds');
const { StructureError } = require('../src/model/errors');
const { commandRunner, defaultSize, loadRepo, structureError } = require('./helpers');

// How each kind addresses its entries, as setClue, setDisplayText and attachOrphan take
// them: `first` is the first entry of examples/<kind>.yaml (the first that mapEntries
// visits), named `label` where a loose clue says where it came from, and read from the
// YAML by `inYaml`; `missing` is past the last.
const ADDRESS = {
  spiral: { first: ['inward', 0], label: 'inward 1', inYaml: p => p.inward[0], missing: ['inward', 99] },
  'snake-charmer': { first: [0], label: 'entry 1', inYaml: p => p.entries[0], missing: [99] },
  'marching-bands': { first: ['rows', 0, 0], label: 'Row 1 · a', inYaml: p => p.rows[0].entries[0], missing: ['rows', 0, 99] },
  crushword: { first: ['A 0,0'], label: 'Across 1', inYaml: p => p.across[1], missing: ['A 99,99'] },
};

test('ADDRESS has a row for every structured kind', () => {
  assert.deepEqual(Object.keys(ADDRESS).sort(), Object.keys(STRUCTURED).sort());
});

for (const [kind, K] of Object.entries(STRUCTURED)) {
  const { first, label, inYaml, missing } = ADDRESS[kind];
  const run = commandRunner(K);
  const example = () => loadRepo(`examples/${kind}.yaml`);
  const model = () => K.fromYaml(example()).model;
  // The model's entries in mapEntries' order, so [0] is the one `first` addresses.
  const entries = (m) => { const out = []; K.mapEntries(m, e => { out.push(e); return e; }); return out; };

  test(`[${kind}] a new model at the default size is a sound model`, () => {
    const m = K.newModel(defaultSize(K));
    assert.equal(m.kind, kind);
    assert.equal(K.isModel(m), true);
    assert.equal(K.isModel({ ...m, kind: 'another' }), false);
    assert.equal(K.isModel(null), false);
  });

  test(`[${kind}] setClue and setDisplayText edit the entry they address`, () => {
    const m = model();
    assert.equal(entries(run(m, 'setClue', ...first, 'new clue'))[0].clue, 'new clue');
    const shown = run(m, 'setDisplayText', ...first, 'SHOWN');
    assert.equal(entries(shown)[0].displayText, 'SHOWN');
    assert.ok(!('displayText' in entries(run(shown, 'setDisplayText', ...first, ''))[0]), 'a blank text removes it');
  });

  // The reducer commits whatever a command returns, so a stale address (an entry edited
  // away since it was picked) must hand back the model itself, or it adds an empty undo
  // step.
  test(`[${kind}] a command aimed at an entry that is gone returns the model itself`, () => {
    const m = { ...model(), orphans: [{ id: 'e999', clue: 'loose', from: 'somewhere' }] };
    assert.equal(run(m, 'setClue', ...missing, 'x'), m);
    assert.equal(run(m, 'setDisplayText', ...missing, 'X'), m);
    assert.equal(run(m, 'attachOrphan', 'e999', ...missing), m);
    assert.equal(run(m, 'attachOrphan', 'no-such-orphan', ...first), m);
  });

  test(`[${kind}] attachOrphan swaps a loose clue with the entry's own; discardOrphan drops one`, () => {
    const m = { ...model(), orphans: [{ id: 'e999', clue: 'loose', from: 'somewhere' }] };
    const own = entries(m)[0].clue;
    const attached = run(m, 'attachOrphan', 'e999', ...first);
    assert.equal(entries(attached)[0].clue, 'loose');
    assert.deepEqual(attached.orphans.map(o => [o.clue, o.from]), [[own, label]]);
    assert.deepEqual(run(m, 'discardOrphan', 'e999').orphans, []);
  });

  test(`[${kind}] setHeader and fillEmptyClues, the commands every kind shares`, () => {
    const m = model();
    assert.equal(run(m, 'setHeader', 'author', 'Me').header.author, 'Me');
    const unclued = run(m, 'setClue', ...first, '');
    assert.notEqual(entries(run(unclued, 'fillEmptyClues'))[0].clue, '');
  });

  // doc.openText opens the file as YAML on a StructureError; anything else would crash.
  test(`[${kind}] fromYaml refuses a file it can't represent with a StructureError`, () => {
    const refuses = (edit, re) => {
      const p = example();
      edit(p);
      assert.throws(() => K.fromYaml(p), structureError(re));
    };
    assert.throws(() => K.fromYaml({ kind, title: 'T' }), StructureError);
    refuses(p => { const e = inYaml(p); e.length = 3; delete e.answer; }, /without answers/);
    refuses(p => { p.title = 2024; }, /title/);
  });
}
