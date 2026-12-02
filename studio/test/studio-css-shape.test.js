'use strict';
// Holds studio.css to the shape that keeps a review of it readable: a selector is
// declared once, a line carries one declaration, and a color is a :root token (the
// contrast test in studio-css.test.js reads only those). Puzzle stylesheets aren't
// held to these.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'src', 'page', 'studio.css');
// Comments blanked, not removed, so a finding's line number is the file's.
const lines = fs.readFileSync(FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).split('\n');

// Each line as { n, text }: a rule's opening line has `open` (its selector) and `at` (the
// at-rules around it, so a selector repeated in another @media isn't a repeat); any other
// line has `block`, the selector of the rule it sits in.
const items = [];
{
  const stack = [];
  lines.forEach((raw, i) => {
    const text = raw.trim();
    if (!text) return;
    if (text.endsWith('{')) {
      const head = text.slice(0, -1).trim().replace(/\s+/g, ' ');
      const at = stack.filter(s => s.at).map(s => s.head).join(' | ');
      stack.push({ head, at: head.startsWith('@') });
      items.push({ n: i + 1, text, open: head, at, isAt: head.startsWith('@') });
    } else if (text === '}') {
      stack.pop();
    } else {
      items.push({ n: i + 1, text, block: stack.length ? stack[stack.length - 1].head : '' });
    }
  });
}

test('studio.css declares no selector twice', () => {
  const seen = new Map(), repeats = [];
  for (const it of items) {
    if (!it.open || it.isAt) continue;
    const key = `${it.at} :: ${it.open}`;
    if (seen.has(key)) repeats.push(`line ${it.n}: ${it.open} (first at line ${seen.get(key)})`);
    else seen.set(key, it.n);
  }
  assert.deepEqual(repeats, []);
});

test('studio.css has at most one declaration per line', () => {
  const crowded = items.filter(it => !it.open && it.text.split(';').filter(x => x.trim()).length > 1);
  assert.deepEqual(crowded.map(it => `line ${it.n}: ${it.text.slice(0, 60)}`), []);
});

// A hex color, or an rgb()/hsl() one other than a shade of black or white: those are
// shadows and highlights over whatever is beneath, not colors of the palette.
const HEX = /#[0-9a-f]{3,8}\b/i;
const FUNC = /\b(?:rgb|hsl)a?\(([^)]*)\)/gi;
const NEUTRAL = /^(?:0\s*,\s*0\s*,\s*0|255\s*,\s*255\s*,\s*255)\s*(?:,|$)/;
const namesColor = (text) => HEX.test(text) || [...text.matchAll(FUNC)].some(m => !NEUTRAL.test(m[1].trim()));

test('studio.css names no color outside :root and @font-face', () => {
  const stray = items.filter(it => !it.open && /^[\w-]+\s*:/.test(it.text) && namesColor(it.text)
    && it.block !== ':root' && it.block !== '@font-face');
  assert.deepEqual(stray.map(it => `line ${it.n}: ${it.text.slice(0, 70)}`), []);
});
