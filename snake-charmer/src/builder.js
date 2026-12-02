'use strict';

const path = require('path');
const { validate } = require('./validator');
const { preparePuzzle } = require('./prepare');
const { ringFor } = require('./layout.mjs');
const { LOOPS } = require('./entryMaps.mjs');
const { commonPuzzleData, buildToolHtml } = require('../../shared/build/page');

const TEMPLATE_DIR = path.join(__dirname, 'template');

function buildHtml(prepared, shape, opts) {
  const puzzleData = {
    ...commonPuzzleData(prepared),
    shape,
    entries: prepared.entries,
  };

  return buildToolHtml(TEMPLATE_DIR, {
    title: prepared.title,
    tool: 'snake-charmer',
    puzzleData,
    clueBar: 'always',
  }, opts);
}

const HOOKS = {
  validateFn:  validate,
  prepareFn:   preparePuzzle,
  buildHtmlFn(prepared, rawPuzzle, opts, notes) {
    // The --shape flag, else the YAML's shape:, else ringFor's automatic choice.
    const N = prepared.entries.reduce((s, e) => s + e.length, 0) / LOOPS;
    const { shape, fellBack } = ringFor(N, opts.shape ?? rawPuzzle.shape);
    if (fellBack) notes.push('Note: double-turn shape not supported for this puzzle size; using stadium');

    // The page derives the ring from N and the shape, so only the shape ships.
    return buildHtml(prepared, shape, opts);
  },
};

module.exports = { HOOKS };
