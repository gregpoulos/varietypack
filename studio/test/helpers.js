'use strict';

// Shared by the studio's model tests. Every helper that returns a puzzle, model or
// document makes a fresh one per call, so a test may edit what it gets.
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { newDoc, openText } = require('../src/model/doc');
const { StructureError } = require('../src/model/errors');

const ROOT = path.resolve(__dirname, '..', '..');

// A repo file, by its path from the repo root: as text, and parsed as YAML.
const readRepo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const loadRepo = (rel) => yaml.load(readRepo(rel));

// Freezes `o` and everything inside it, so code that mutates it throws.
function deepFreeze(o) {
  Object.values(o).forEach(v => { if (v && typeof v === 'object') deepFreeze(v); });
  return Object.freeze(o);
}

// A runner for a kind module's commands: run(model, 'name', ...args) deep-freezes `model`
// and calls the command on it, so a command that mutates its input fails the test. The
// model is frozen in place rather than copied, so a test can still check that a command
// that changes nothing returns the model itself (model-kinds.test.js says why).
function commandRunner(kindModule) {
  return (model, name, ...args) => kindModule.commands[name](deepFreeze(model), ...args);
}

// For assert.throws: a StructureError whose message matches `re`.
const structureError = (re) => (err) => err instanceof StructureError && re.test(err.message);

// What the New puzzle prompt offers before the author types: each size field's default.
const defaultSize = (kindModule) => Object.fromEntries(kindModule.sizeFields.map(f => [f.name, f.default]));

// A new, empty structured document: a 40-cell Spiral unless told otherwise.
const blankDoc = (kind = 'spiral', size = { cells: 40 }) => newDoc({ id: 'blank', now: 1, kind, size });

// examples/<kind>.yaml opened as the studio opens a file, which makes it a structured
// document.
const openExample = (kind) => openText(readRepo(`examples/${kind}.yaml`), { id: 'example', now: 1 }).doc;

// The smallest complete Spiral, 9 cells: inward ROTI | DEREK, outward (center first)
// KERE | DITOR.
const spiralPuzzle = () => ({
  kind: 'spiral', title: 'T', author: 'A',
  inward:  [{ clue: 'i1', answer: 'ROTI' }, { clue: 'i2', answer: 'DEREK' }],
  outward: [{ clue: 'o1', answer: 'KERE' }, { clue: 'o2', answer: 'DITOR' }],
});

module.exports = {
  ROOT, readRepo, loadRepo, deepFreeze, commandRunner, structureError, defaultSize, blankDoc, openExample,
  spiralPuzzle,
};
