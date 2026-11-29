'use strict';

// The guard for import and export: importing then exporting an unedited valid file must
// build byte-for-byte the same HTML. Every example and fixture of every kind, then the
// optional cases each kind's row sets up.
const { test } = require('node:test');
const fs       = require('fs');
const path     = require('path');
const assert   = require('node:assert/strict');
const { buildFromObject } = require('../../shared/build/buildFromObject');
const { hooksFor } = require('../../shared/build/tools');
const { STRUCTURED } = require('../src/model/kinds');
const { ROOT, loadRepo } = require('./helpers');

// The example plus every non-muddled fixture of the kind.
function filesOf(kind) {
  return [
    `examples/${kind}.yaml`,
    ...fs.readdirSync(path.join(ROOT, kind, 'test', 'fixtures'))
      .filter(f => /\.yaml$/.test(f) && !/\.muddled\.yaml$/.test(f)).sort()
      .map(f => `${kind}/test/fixtures/${f}`),
  ];
}

// Flips the final letter of an entry's answer.
function flipLast(entry) {
  entry.answer = entry.answer.slice(0, -1) + (entry.answer.endsWith('Z') ? 'Q' : 'Z');
}

// Per kind, both optional:
//   dropCircles  [fixture, edit]: edit(src) removes one side's circles, which the import
//                completes
//   conflict     edit(src) makes two entries disagree at one cell, the warning that
//                reports it, and which side's letters the export keeps
const CASES = {
  'snake-charmer': {
    dropCircles: ['snake-charmer/test/fixtures/rebus-8.yaml', (single) => {
      const circled = single.entries.filter(e => e.styles && e.styles.circle);
      assert.ok(circled.length >= 2, 'the fixture circles the cell on more than one entry');
      delete circled[circled.length - 1].styles;
    }],
    conflict: {
      edit: (broken) => flipLast(broken.entries[broken.entries.length - 1]),
      warning: /\(lap 1\), discarded ".*" from entry \d+ \(lap 2\)$/,
      kept: 'lap-1',
    },
  },
  spiral: {
    // Drop the circle from every outward entry; the studio completes it from the inward
    // side.
    dropCircles: ['spiral/test/fixtures/rebus-40.yaml', (single) => {
      for (const e of single.outward) if (e.styles) delete e.styles.circle;
      for (const e of single.outward) if (e.styles && !Object.keys(e.styles).length) delete e.styles;
    }],
    conflict: {
      edit: (broken) => flipLast(broken.outward[broken.outward.length - 1]),
      warning: /^Cell \d+: kept ".*" from inward \d+, discarded ".*" from outward \d+$/,
      kept: 'inward',
    },
  },
  'marching-bands': {
    dropCircles: ['marching-bands/test/fixtures/rebus-5.yaml', (single) => {
      for (const band of single.bands) for (const e of band.entries) delete e.styles;
    }],
    conflict: {
      edit: (broken) => flipLast(broken.bands[0].entries[broken.bands[0].entries.length - 1]),
      warning: /^Cell \(\d+, \d+\): kept ".*" from Row \d+ · [a-z], discarded ".*" from Band A · [a-z]$/,
      kept: 'row',
    },
  },
  crushword: {},
};

test('CASES has a row for every structured kind', () => {
  assert.deepEqual(Object.keys(CASES).sort(), Object.keys(STRUCTURED).sort());
});

for (const [kind, K] of Object.entries(STRUCTURED)) {
  const HOOKS = hooksFor(kind);
  const files = filesOf(kind);
  const build = (puzzle) => buildFromObject(puzzle, {}, HOOKS);
  const { dropCircles, conflict } = CASES[kind];

  // `files` always holds the example, so more than one means the fixtures were read.
  test(`[${kind}] the fixtures directory supplies files to round-trip`, () => {
    assert.ok(files.length > 1, files.join(', '));
  });

  for (const rel of files) {
    test(`[${kind}] round trip: ${rel} builds byte-identically and imports without warnings`, () => {
      const { model, warnings } = K.fromYaml(loadRepo(rel));
      assert.deepEqual(warnings, []);
      assert.equal(K.isModel(model), true);
      const a = build(loadRepo(rel));
      const b = build(K.toYaml(model));
      assert.equal(b.html, a.html);
      assert.deepEqual(b.notes, a.notes);
    });
  }

  if (dropCircles) {
    const [fixture, edit] = dropCircles;
    test(`[${kind}] round trip: a source with single circles builds equal to the doubled form`, () => {
      const src = loadRepo(fixture);
      const single = structuredClone(src);
      edit(single);
      const { model, warnings } = K.fromYaml(single);
      assert.ok(warnings.some(w => /^Completed the circle/.test(w)), warnings.join('|'));
      assert.equal(build(K.toYaml(model)).html, build(src).html);
    });
  }

  if (conflict) {
    test(`[${kind}] round trip: a conflict exports the kept ${conflict.kept} letters`, () => {
      const src = loadRepo(`examples/${kind}.yaml`);
      const broken = structuredClone(src);
      conflict.edit(broken);
      const { model, warnings } = K.fromYaml(broken);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], conflict.warning);
      assert.equal(build(K.toYaml(model)).html, build(src).html);
    });
  }
}

// ── what one kind's format adds ─────────────────────────────────────────────

test('[snake-charmer] round trip: the example\'s display texts survive verbatim', () => {
  const sc = STRUCTURED['snake-charmer'];
  const out = sc.toYaml(sc.fromYaml(loadRepo('examples/snake-charmer.yaml')).model);
  assert.ok(out.entries.some(e => e.answer === 'LIE TO'));
  assert.ok(out.entries.some(e => e.answer === 'GUESS WHO'));
});

test('[marching-bands] round trip: a source with the size field keeps it, and one without stays without', () => {
  const mb = STRUCTURED['marching-bands'];
  const withSize = { ...loadRepo('marching-bands/test/fixtures/mb-5.yaml'), size: 5 };
  assert.equal(mb.toYaml(mb.fromYaml(withSize).model).size, 5);
  const without = loadRepo('marching-bands/test/fixtures/mb-5.yaml');
  delete without.size;
  assert.ok(!('size' in mb.toYaml(mb.fromYaml(without).model)));
});

test('[crushword] round trip: cw-9\'s cells with only one direction survive', () => {
  const cw = STRUCTURED.crushword;
  const { model } = cw.fromYaml(loadRepo('crushword/test/fixtures/cw-9.yaml'));
  assert.ok(cw.gridChecks(model).uncrossed.length > 0);
  assert.deepEqual(cw.toYaml(model).grid, loadRepo('crushword/test/fixtures/cw-9.yaml').grid);
});

// No example or fixture sets maxCellLetters, so the test sets one.
test('[crushword] round trip: maxCellLetters is kept when set and absent when not', () => {
  const cw = STRUCTURED.crushword;
  const src = loadRepo('crushword/test/fixtures/cw-rebus-5.yaml');
  assert.ok(!('maxCellLetters' in cw.toYaml(cw.fromYaml(src).model)));
  assert.equal(cw.toYaml(cw.fromYaml({ ...src, maxCellLetters: 4 }).model).maxCellLetters, 4);
});
