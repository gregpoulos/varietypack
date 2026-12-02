'use strict';

const escHtml = require('../escHtml');

// The data goes inside a <script>, where two sequences in author text would derail the
// HTML parser: `</` could close the element early, and `<!--` followed later by
// `<script` stops the element's own </script> from closing it, so the page script after
// it never runs. Both are rewritten as escapes that read back the same in JS and JSON.
//
// `board` and `clueBar` are markup fragments written at column 0. Each goes where its
// placeholder stands alone on a line, indented to match; an empty one removes the line.
function injectTemplate(template, { title, css, js, puzzleData, bodyClass = '', clueBar = '', board = '' }) {
  const json = JSON.stringify(puzzleData, null, 2).replace(/<\//g, '<\\/').replace(/<!--/g, '\\u003c!--');
  const dataScript = `window.PUZZLE_DATA = ${json};`;
  const values = { TITLE: escHtml(title), CSS: css, JS: js, PUZZLE_DATA: dataScript, BODY_CLASS: bodyClass };
  const fragments = { CLUE_BAR: clueBar, BOARD: board };
  const indented = (text, indent) => (text === '' ? '' :
    text.replace(/\n$/, '').split('\n').map(l => (l === '' ? l : indent + l)).join('\n') + '\n');
  // One pass, so inserted text is never searched for placeholders again. A function
  // replacer's return value is inserted literally, so $-patterns ($$, $&, $`, $') in
  // the values are never reinterpreted by replace itself.
  return template.replace(
    /^([ \t]*)\{\{(CLUE_BAR|BOARD)\}\}\n|\{\{(TITLE|CSS|JS|PUZZLE_DATA|BODY_CLASS)\}\}/gm,
    (_, indent, slot, key) => (slot ? indented(fragments[slot], indent) : values[key]));
}

module.exports = injectTemplate;
