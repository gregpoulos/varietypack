'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const yaml     = require('js-yaml');
const { newDoc, openText, setOption } = require('../src/model/doc');
const { yamlSaves, setThemeLine, buildExport, themeHasFont, themeApplies, fileTheme, previewTheme } = require('../src/model/exporters');
const { parseDraft } = require('../src/model/drafts');
const core = require('../src/core');
const { blankDoc, openExample, readRepo } = require('./helpers');

const EXAMPLE = readRepo('examples/spiral.yaml');   // names no theme
const MUDDLED = readRepo('spiral/test/fixtures/test-78.muddled.yaml');   // names no theme

// A YAML-mode document (the example unless given its text), and a muddled one.
const yamlDoc = (text = EXAMPLE) => newDoc({ id: 'a', now: 1, kind: 'spiral', yaml: text });
const mudDoc = () => openText(MUDDLED, { id: 'b', now: 1 }).doc;
const SKELETON = { font: 'embed', theme: 'skeleton' };

// ── which theme, and whether it applies ─────────────────────────────────────

test('previewTheme: the picker\'s choice, else the file\'s theme, else broadsheet', () => {
  assert.equal(previewTheme(yamlDoc(), { theme: null }), 'broadsheet');
  assert.equal(previewTheme(yamlDoc(), { theme: 'skeleton' }), 'skeleton');
  assert.equal(previewTheme(setOption(yamlDoc(), 'previewTheme', 'broadsheet', 2), { theme: 'skeleton' }), 'broadsheet');
});

test('fileTheme: the muddled file\'s, the structured header\'s, or the check\'s, if the registry knows it', () => {
  assert.equal(fileTheme(mudDoc(), null), null);
  const structured = openExample('spiral');
  assert.equal(fileTheme(structured, null), null);
  assert.equal(fileTheme({ ...structured, model: { ...structured.model, header: { ...structured.model.header, theme: 'skeleton' } } }, null), 'skeleton');
  assert.equal(fileTheme(yamlDoc(), { theme: 'swiss' }), 'swiss');
  assert.equal(fileTheme(yamlDoc(), { theme: 'nope' }), null);
});

test('themeHasFont: only a theme with its own font', () => {
  assert.equal(themeHasFont('broadsheet'), false);
  assert.equal(themeHasFont('skeleton'), true);
});

test('yamlSaves: a draft exactly when a structured puzzle is unfinished', () => {
  assert.equal(yamlSaves(yamlDoc()), 'yaml');
  assert.equal(yamlSaves(mudDoc()), 'yaml');
  assert.equal(yamlSaves(openExample('spiral')), 'yaml');
  assert.equal(yamlSaves(blankDoc()), 'draft');
});

test('themeApplies: not for a draft or YAML that does not parse', () => {
  assert.equal(themeApplies(yamlDoc()), true);
  assert.equal(themeApplies(yamlDoc('kind: [\n')), false);
  assert.equal(themeApplies(mudDoc()), true);
  assert.equal(themeApplies(blankDoc()), false);
});

// ── the YAML file ───────────────────────────────────────────────────────────

test('setThemeLine replaces a top-level theme, or adds one after kind:', () => {
  assert.equal(setThemeLine('kind: spiral\ntheme: broadsheet\ntitle: T\n', 'skeleton'), 'kind: spiral\ntheme: skeleton\ntitle: T\n');
  assert.equal(setThemeLine('# c\nkind: spiral\ntitle: T\n', 'skeleton'), '# c\nkind: spiral\ntheme: skeleton\ntitle: T\n');
  assert.equal(setThemeLine('title: T\n', 'skeleton'), 'theme: skeleton\ntitle: T\n');
});

test('setThemeLine leaves an indented "theme:" alone', () => {
  const text = 'kind: spiral\ninstructions: |\n  theme: not a key\ntitle: T\n';
  const out = yaml.load(setThemeLine(text, 'skeleton'));
  assert.equal(out.instructions, 'theme: not a key\n');
  assert.equal(out.theme, 'skeleton');
});

test('yaml export keeps the text verbatim when the theme is unchanged', () => {
  const text = '# note\n' + EXAMPLE;
  assert.equal(buildExport('yaml', yamlDoc(text), { font: 'embed', theme: 'broadsheet' }).text, text);
});

test('yaml export writes a new theme and keeps comments', () => {
  const out = buildExport('yaml', yamlDoc('# note\n' + EXAMPLE), SKELETON).text;
  assert.ok(out.startsWith('# note\n'));
  assert.equal(yaml.load(out).theme, 'skeleton');
});

// Valid files the line splice would corrupt: each must still load, with the chosen theme.
for (const [name, text] of [
  ['a quoted theme key', 'kind: spiral\n"theme": swiss\ntitle: T\n'],
  ['a "theme :" key', 'kind: spiral\ntheme : swiss\ntitle: T\n'],
  ['a leading document marker and no kind', '---\ntitle: T\n'],
  ['a folded theme value', 'kind: spiral\ntheme: >\n  swiss\ntitle: T\n'],
]) {
  test(`yaml export re-themes a file with ${name} into a file that still loads`, () => {
    const loaded = yaml.load(buildExport('yaml', yamlDoc(text), SKELETON).text);
    assert.equal(loaded.theme, 'skeleton');
    assert.equal(loaded.title, 'T');
  });
}

test('yaml export of a file with a leading BOM keeps its keys and gains the theme', () => {
  const loaded = yaml.load(buildExport('yaml', yamlDoc('﻿' + EXAMPLE), SKELETON).text);
  assert.equal(loaded.theme, 'skeleton');
  assert.equal(loaded.kind, 'spiral');
});

test('yaml export of text that does not parse is verbatim', () => {
  assert.equal(buildExport('yaml', yamlDoc('kind: [\n'), SKELETON).text, 'kind: [\n');
});

test('a structured puzzle exports YAML with the chosen theme', () => {
  assert.equal(yaml.load(buildExport('yaml', openExample('spiral'), SKELETON).text).theme, 'skeleton');
});

test('an unfinished structured puzzle saves its draft, and has no page', () => {
  const doc = blankDoc();
  const r = buildExport('yaml', doc, { ...SKELETON, hideAnswers: true, savedAtIso: '2026-11-20T00:00:00.000Z' });
  assert.equal(r.type, 'draft');
  assert.equal(r.mime, 'application/json');
  assert.deepEqual(parseDraft(r.text).model, doc.model);
  assert.throws(() => buildExport('page', doc, SKELETON));
});

test('a puzzle with errors still saves its YAML; its page and hidden-answers YAML throw', () => {
  const bad = yamlDoc(EXAMPLE.replace(/^title: .*$/m, 'title: ""'));
  assert.equal(buildExport('yaml', bad, SKELETON).type, 'source');
  assert.throws(() => buildExport('page', bad, SKELETON));
  assert.throws(() => buildExport('yaml', bad, { ...SKELETON, hideAnswers: true }));
});

// ── hidden answers ──────────────────────────────────────────────────────────

test('hidden-answers yaml carries the theme and the same hash as varietypack muddle', () => {
  const r = buildExport('yaml', yamlDoc(), { ...SKELETON, hideAnswers: true });
  assert.equal(r.type, 'muddled');
  assert.equal(r.mime, 'text/yaml');
  const out = yaml.load(r.text);
  assert.equal(out.theme, 'skeleton');
  assert.equal(out.boardHash, core.muddle({ ...core.parseYaml(EXAMPLE), theme: 'skeleton' }).muddled.boardHash);
  assert.ok(buildExport('yaml', openExample('spiral'), { ...SKELETON, hideAnswers: true }).text.includes('boardHash'), 'from a structured doc too');
});

test('a muddled doc: the page is hashed, and the yaml is the file with the chosen theme and its own hash', () => {
  const page = buildExport('page', mudDoc(), SKELETON);
  assert.equal(page.type, 'hashed');
  assert.ok(page.text.includes('"hashed": true'));
  const r = buildExport('yaml', mudDoc(), SKELETON);
  assert.equal(r.type, 'muddled');
  const out = yaml.load(r.text);
  assert.equal(out.theme, 'skeleton');
  assert.equal(out.boardHash, yaml.load(MUDDLED).boardHash);
});

// ── the page ────────────────────────────────────────────────────────────────

test('page export: hidden answers ship no letters, plain carries them, the theme applies', () => {
  const hidden = buildExport('page', yamlDoc(), { ...SKELETON, hideAnswers: true });
  assert.equal(hidden.type, 'hashed');
  assert.equal(hidden.mime, 'text/html');
  assert.ok(!/"letters":/.test(hidden.text));
  const plain = buildExport('page', yamlDoc(), { font: 'embed', theme: 'broadsheet' });
  assert.equal(plain.type, 'html');
  assert.match(plain.text, /"letters":/);
  assert.notEqual(hidden.text, buildExport('page', yamlDoc(), { font: 'embed', theme: 'broadsheet', hideAnswers: true }).text);
});

test('page export font: embed carries @font-face, link carries the CDN import', () => {
  const doc = yamlDoc(EXAMPLE + '\ntheme: skeleton\n');
  assert.match(buildExport('page', doc, SKELETON).text, /@font-face/);
  const link = buildExport('page', doc, { font: 'link', theme: 'skeleton' }).text;
  assert.match(link, /https:\/\/fonts\.googleapis\.com\//);
  assert.ok(!link.includes('@font-face'));
});
