'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { restoreAndSeal } = require('../engine-state.mjs');

test('restoreAndSeal runs restore -> seal -> repaint in that order and returns the composing cell', () => {
  const calls = [];
  const out = restoreAndSeal({
    restoreState: () => calls.push('restore'),
    checker: { isSolved: () => true, repaintIfSolved: () => calls.push('repaint') },
    latch:   { sealIfSolved: (s) => calls.push(`seal:${s}`) },
    composer:{ getComposing: () => 7 },
  });
  assert.deepEqual(calls, ['restore', 'seal:true', 'repaint']);
  assert.equal(out, 7);
});
