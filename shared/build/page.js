'use strict';
// Assembling a tool's page: its template, stylesheet and bundled script, and the fields
// every PUZZLE_DATA carries.

const fs   = require('fs');
const path = require('path');
const injectTemplate = require('./injectTemplate');
const { composeThemeCss } = require('./themes');
const { engineJs } = require('./engineBundle');

const SHARED_DIR = path.join(__dirname, '..');

// Shared skeleton for every tool's buildHtml(): read the page shell (shared/page.html),
// the clue bar (shared/clue-bar.html, for a tool with one) and the tool's board.html,
// compose its theme CSS, take the tool's bundled page script (engineBundle.js), and
// inject title/css/js/puzzleData into the shell. `tool` names the tool whose script
// it is.
// `clueBar` is whether the tool has an active-clue bar: 'always' (it shows on every
// layout, so the body reserves its height with `has-clue-bar`), 'phone' (the phone layout
// shows it, so it ships `hidden` until setupPhoneLayout un-hides it; the desktop layout
// has the crossings panel instead) or omitted (none). `layout: 'flanked'` is the board
// between two clue lists (shared/base.css). Callers own everything about *which* fields
// end up in puzzleData (commonPuzzleData(prepared) plus tool fields); this only owns
// the file I/O and injection that is byte-for-byte identical across tools.
function buildToolHtml(templateDir, { title, tool, puzzleData, clueBar, layout },
  { theme, font, themeTokens } = {}) {
  const read = file => fs.readFileSync(path.join(templateDir, file), 'utf8');
  const shared = file => fs.readFileSync(path.join(SHARED_DIR, file), 'utf8');
  const shell = shared('page.html');
  const css = composeThemeCss(templateDir, theme, font, themeTokens);
  return injectTemplate(shell, {
    title, css, js: engineJs(tool), puzzleData,
    bodyClass: `tool-${tool}${clueBar === 'always' ? ' has-clue-bar' : ''}${layout === 'flanked' ? ' layout-flanked' : ''}`,
    clueBar: clueBar ? shared('clue-bar.html').replace('{{HIDDEN}}', clueBar === 'phone' ? ' hidden' : '') : '',
    board: read('board.html'),
  });
}

// Returns the fields common to every tool's PUZZLE_DATA object.
// Required fields (title, kind, hashed) are always included.
// Optional fields (author, date, instructions, letters, boardHash, embedOrigin) are
// included only when !== undefined, so JSON.stringify never emits them as null.
// instructions arrives already rendered to HTML (prepareCommon, at prepare time).
function commonPuzzleData(prepared) {
  const data = {
    title:  prepared.title,
    kind:   prepared.kind,
    hashed: prepared.hashed,
  };
  if (prepared.author       !== undefined) data.author       = prepared.author;
  if (prepared.date         !== undefined) data.date         = prepared.date;
  if (prepared.instructions !== undefined) data.instructions = prepared.instructions;
  if (prepared.letters      !== undefined) data.letters      = prepared.letters;
  if (prepared.boardHash    !== undefined) data.boardHash    = prepared.boardHash;
  if (prepared.embedOrigin  !== undefined) data.embedOrigin  = prepared.embedOrigin;
  return data;
}

module.exports = { buildToolHtml, commonPuzzleData };
