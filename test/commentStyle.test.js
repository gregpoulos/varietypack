'use strict';

// Repo-wide style: comment paragraphs wrap at 90 columns, and prose is American English.
// Spelling is checked in code and docs alike, since a British word lands in a string or
// an identifier as easily as in a comment. This file is exempt from its own spelling
// check, as it has to name the words.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const MAX_COMMENT_WIDTH = 90;

// Tracked files and untracked ones not ignored, so a new file is checked before it is
// added, minus generated fixtures (built HTML carries whatever the source did).
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(f => f && !f.includes('/fixtures/') && fs.existsSync(path.join(ROOT, f)));
const withExt = (...exts) => files.filter(f => exts.includes(path.extname(f)));
const linesOf = f => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');

// Lines that are wholly comment, in a file whose comments are `//` (and block comments)
// or `#`. A block comment is recognized only when `/*` opens the line, so a glob inside
// a string cannot start one. Trailing comments are excluded: they sit beside code that
// is often aligned, and are not paragraphs to reflow.
function* fullLineComments(file) {
  const hash = path.extname(file) === '.sh';
  let inBlock = false;
  let n = 0;
  for (const line of linesOf(file)) {
    n++;
    const t = line.trim();
    if (inBlock) {
      yield [n, line];
      if (t.includes('*/')) inBlock = false;
    } else if (t.startsWith('/*')) {
      yield [n, line];
      if (!t.includes('*/')) inBlock = true;
    } else if (t.startsWith(hash ? '#' : '//') && !t.startsWith('#!')) {
      yield [n, line];
    }
  }
}

// A comment line with a run of spaces after its text starts is an aligned list or
// table; reflowing it would wreck the alignment. A URL cannot be broken either.
const isUnbreakable = line => /\S {2,}\S/.test(line.trim()) || /https?:\/\//.test(line);

// JS comments are held to the same width by ESLint's `max-len` (eslint.config.js), which
// can't read CSS or shell.
test('CSS and shell comment paragraphs are wrapped at 90 columns', () => {
  const wide = [];
  for (const f of withExt('.css', '.sh')) {
    for (const [n, line] of fullLineComments(f)) {
      if (line.length > MAX_COMMENT_WIDTH && !isUnbreakable(line)) wide.push(`${f}:${n} (${line.length})`);
    }
  }
  assert.deepEqual(wide, [], 'comment lines over 90 columns');
});

// British spelling → the American one to use. `aria-labelledby` is an HTML attribute,
// not prose, and keeps its spelling.
const BRITISH = {
  centre: 'center', centred: 'centered', centres: 'centers', centring: 'centering',
  colour: 'color', colours: 'colors', coloured: 'colored',
  behaviour: 'behavior', behaviours: 'behaviors', behavioural: 'behavioral',
  neighbour: 'neighbor', neighbours: 'neighbors', neighbouring: 'neighboring',
  labelled: 'labeled', labeller: 'labeler',
  cancelled: 'canceled', cancelling: 'canceling',
  catalogue: 'catalog', recognised: 'recognized',
};
const BRITISH_RE = new RegExp(`\\b(${Object.keys(BRITISH).join('|')})\\b`, 'gi');

test('prose and identifiers use American spelling', () => {
  const found = [];
  const self = path.relative(ROOT, __filename);
  for (const f of withExt('.js', '.mjs', '.jsx', '.css', '.sh', '.html', '.md')) {
    if (f === self) continue;
    linesOf(f).forEach((line, i) => {
      for (const [word] of line.matchAll(BRITISH_RE)) {
        found.push(`${f}:${i + 1} ${word} → ${BRITISH[word.toLowerCase()]}`);
      }
    });
  }
  assert.deepEqual(found, [], 'British spellings');
});

// Private files never ship in the public snapshot (see `publish.sh`), so a public file
// that cites one leaves its reader with a reference they cannot follow. `.gitignore` has
// to name them, and this file names them in the patterns below. The patterns mirror the
// script's STRIP array by hand, since the script is itself stripped: a file added there
// is added here too.
const PRIVATE_FILE =
  /(^|\/)CLAUDE\.md$|^TODOS\.md$|^\.claude\/|^publish\.sh$|^docs\/superpowers\/|(^|\/)deploy\.config\.json$/;
const PRIVATE_CITATION =
  /CLAUDE\.md|TODOS\.md|\.claude\/|\.superpowers|docs\/superpowers|deploy\.config\.json|publish\.sh|spec §/;

test('public files do not cite private files or the private spec', () => {
  const offenders = [];
  for (const f of files) {
    if (PRIVATE_FILE.test(f) || f === '.gitignore' || f === 'test/commentStyle.test.js') continue;
    linesOf(f).forEach((line, i) => {
      if (PRIVATE_CITATION.test(line)) offenders.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, []);
});

// A citation of a doc section by name (`docs/CROSS_TOOL_SPEC.md → "Cell marks"`, or
// `ARCHITECTURE → "…"`) breaks silently when the section is renamed, so each must name a
// heading of that doc or the bold label opening one of its paragraphs (`**Label.**`).
// Comment markers are dropped first, so a citation may wrap.
const DOC_NAMES = ['CROSS_TOOL_SPEC', 'ARCHITECTURE', 'TESTING', 'AUTHORING', 'SPEC'];
const CITATION = new RegExp(
  `(?:([a-z-]+)/)?(?:docs/)?\\b(${DOC_NAMES.join('|')})(?:\\.md)?\\x60?\\s*(?:→|->)\\s*"([^"]+)"`, 'g');
const headingsOf = doc => new Set(linesOf(doc).flatMap(l => {
  const label = /^(?:#{1,6} (.+)|\*\*([^*]+?)[.:]?\*\*)/.exec(l);
  return label ? [(label[1] ?? label[2]).replace(/`/g, '').trim()] : [];
}));

test('every citation of a doc section names a heading of that doc', () => {
  const broken = [];
  for (const f of withExt('.js', '.mjs', '.jsx', '.css', '.sh', '.md')) {
    if (f === path.relative(ROOT, __filename)) continue;
    const text = linesOf(f).map(l => l.replace(/^\s*(\/\/|#|\*|\/\*)?\s?/, '')).join(' ');
    for (const [, tool, name, section] of text.matchAll(CITATION)) {
      const toolDir = tool ?? f.split('/')[0];
      const doc = name === 'SPEC' ? `${toolDir}/docs/SPEC.md` : `docs/${name}.md`;
      if (!fs.existsSync(path.join(ROOT, doc))) continue;
      const want = section.replace(/`/g, '').replace(/\s+/g, ' ').trim();
      if (!headingsOf(doc).has(want)) broken.push(`${f}: ${doc} → "${want}"`);
    }
  }
  assert.deepEqual(broken, []);
});

// A citation of an e2e test by its title (Pinned by "<title>" in `e2e/<spec>`), or of a
// section of a spec (Pinned in `e2e/<spec>`, "<banner>"), breaks silently when the test
// is renamed or moved to another spec, so the quoted text must appear in that spec.
const TEST_CITATION =
  /[Pp]inned by "([^"]+)" in `(e2e\/[a-z-]+\.spec\.js)`|[Pp]inned in `(e2e\/[a-z-]+\.spec\.js)`, "([^"]+)"/g;

test('every citation of an e2e test names a test or section of that spec', () => {
  const broken = [];
  for (const f of withExt('.js', '.mjs', '.jsx', '.css', '.md')) {
    if (f === path.relative(ROOT, __filename)) continue;
    const text = linesOf(f).map(l => l.replace(/^\s*(\/\/|#|\*|\/\*)?\s?/, '')).join(' ');
    for (const m of text.matchAll(TEST_CITATION)) {
      const [quoted, spec] = m[1] !== undefined ? [m[1], m[2]] : [m[4], m[3]];
      const want = quoted.replace(/\s+/g, ' ');
      const source = fs.readFileSync(path.join(ROOT, spec), 'utf8').replace(/\\'/g, "'").replace(/\s+/g, ' ');
      if (!source.includes(want)) broken.push(`${f}: ${spec} → "${want}"`);
    }
  }
  assert.deepEqual(broken, []);
});
