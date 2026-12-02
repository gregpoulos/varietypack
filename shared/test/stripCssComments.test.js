'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { transformSync } = require('esbuild');
const { stripCssComments } = require('../build/stripCssComments');
const { KINDS } = require('../build/tools');

test('a comment is removed, and the rule around it kept', () => {
  assert.equal(stripCssComments('a { /* x */ color: red; }'), 'a {  color: red; }');
});

test('a comment on lines of its own takes its lines, and the blank lines it leaves collapse', () => {
  const css = 'a { b: c; }\n\n/* one\n   two */\n\nd { e: f; }\n  /* three */\ng { h: i; }\n';
  assert.equal(stripCssComments(css), 'a { b: c; }\n\nd { e: f; }\ng { h: i; }\n');
});

test('adding a comment line changes nothing', () => {
  const plain = 'a { b: c; }\n\nd { e: f; }\n';
  assert.equal(stripCssComments('a { b: c; }\n\n/* note */\n\nd { e: f; }\n'), stripCssComments(plain));
  assert.equal(stripCssComments('a { b: c; }\n/* note */\n\nd { e: f; }\n'), stripCssComments(plain));
});

test('comment markers inside a string are text', () => {
  const css = `a::after { content: "/* not */"; } b::after { content: '/*'; } c { d: "\\"/* x */"; }`;
  assert.equal(stripCssComments(css), css);
});

test('an unterminated comment runs to the end', () => {
  assert.equal(stripCssComments('a { b: c; } /* open'), 'a { b: c; } ');
});

test('comments do not nest', () => {
  assert.equal(stripCssComments('/* a /* b */ c { d: e; }'), ' c { d: e; }');
});

// Every stylesheet a page is built from must minify to the same CSS with and without its
// comments, which is what makes the stripper safe: it removes nothing but comments.
const ROOT = path.join(__dirname, '..', '..');
const sheets = [
  ...['base.css', 'phone.css'].map(f => path.join(ROOT, 'shared', f)),
  ...fs.readdirSync(path.join(ROOT, 'shared', 'themes')).filter(f => f.endsWith('.css'))
    .map(f => path.join(ROOT, 'shared', 'themes', f)),
  ...KINDS.flatMap(kind => ['base.css', 'print.css'].map(f => path.join(ROOT, kind, 'src', 'template', f))),
];
const minified = css => transformSync(css, { loader: 'css', minify: true }).code;

test('every stylesheet minifies the same with and without its comments', () => {
  for (const file of sheets) {
    const raw = fs.readFileSync(file, 'utf8');
    assert.equal(minified(stripCssComments(raw)), minified(raw), path.relative(ROOT, file));
  }
});
