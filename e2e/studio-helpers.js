'use strict';

// What the studio's specs share. `test` is Playwright's, extended to build the studio
// once per worker and serve it as each test's baseURL, so `page.goto('/')` opens it; the
// rest drive the studio page. The puzzle pages' helpers are in helpers.js.
const fs = require('node:fs');
const path = require('node:path');
const base = require('@playwright/test');
const { serveStudio } = require('./studio-server');
const { STRUCTURED } = require('../studio/src/model/kinds');

const { expect } = base;

const test = base.test.extend({
  // Playwright reads a fixture's dependencies from its first parameter, which must be a
  // destructuring pattern even when it names none.
  // eslint-disable-next-line no-empty-pattern
  studio: [async ({}, use) => {
    const server = await serveStudio();
    await use(server);
    await server.close();
  }, { scope: 'worker' }],
  baseURL: async ({ studio }, use) => use(studio.url),
});

// The kinds with a structured editor, in the start screen's order.
const KINDS = Object.keys(STRUCTURED);

// A repo file's absolute path, from its path relative to the repo root.
const repoFile = (rel) => path.join(__dirname, '..', rel);

// ---- opening a puzzle -------------------------------------------------------

// Loads the studio and waits for its start screen.
async function openStudio(page) {
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
}

// From the start screen, opens a kind's example (Spiral's unless told) in its editor.
async function chooseExample(page, kind = 'spiral') {
  await page.locator(`#welcome [data-template="${kind}"]`).click();
  await expect(page.locator('#board')).toBeVisible();
}

// Loads the studio and opens a kind's example (Spiral's unless told) in its editor.
async function openExample(page, kind = 'spiral') {
  await openStudio(page);
  await chooseExample(page, kind);
}

// Loads the studio and opens a repo file (a path from the repo root) in its editor,
// through the Open input.
async function openFile(page, rel) {
  await openStudio(page);
  await page.setInputFiles('#open-input', repoFile(rel));
  await expect(page.locator('#board')).toBeVisible();
}

// Loads the studio and opens the New puzzle size prompt for `kind`.
async function openSizePrompt(page, kind) {
  await openStudio(page);
  await page.locator(`#welcome [data-kind="${kind}"]`).click();
  await expect(page.locator('#new-size-form')).toBeVisible();
}

// Makes a new, empty puzzle: `size` maps each of the kind's size fields to a value, as
// { cells: 40 } or { rows: 5, cols: 5 }.
async function newPuzzle(page, kind, size) {
  await openSizePrompt(page, kind);
  for (const [field, value] of Object.entries(size)) await page.locator(`#new-size-${field}`).fill(String(value));
  await page.locator('#new-size-create').click();
  await expect(page.locator('#board')).toBeVisible();
}

// ---- the workspace -----------------------------------------------------------

// Switches to a phase ('board', 'clues' or 'test') through the toolbar's step control.
async function showPhase(page, view) {
  await page.locator(`#phase-steps [data-view="${view}"]`).click();
}

const expectPhase = (page, view) =>
  expect(page.locator(`#phase-steps [data-view="${view}"]`)).toHaveAttribute('aria-current', 'step');

const expectReady = (page) => expect(page.locator('#problems-chip')).toContainText('Ready to export');

// Opens the problems list and follows the first problem whose text matches `text`.
async function jumpToProblem(page, text) {
  await page.locator('#problems-chip').click();
  await page.locator('#diagnostics .diag-jump', { hasText: text }).first().click();
}

// Types `letters` into the board, one input event per character.
async function typeBoard(page, letters) {
  for (const ch of letters) await page.locator('#board-input').fill(ch);
}

// The board's caret mark, whichever kind draws it, as markup that changes when it moves.
const CARET = '#board .sp-caret, #board .rcaret, #board .grid-caret, #board .text-caret';
const caretMarks = (page) => page.locator(CARET).evaluateAll(els => els.map(el => el.outerHTML).join());

// Whether the element `selector` lies inside the side column's visible box. A pixel of
// slack either way, since scrollTop rounds to whole pixels.
const inSideColumn = (page, selector) => page.evaluate((sel) => {
  const side = document.querySelector('.phase-side-col').getBoundingClientRect();
  const r = document.querySelector(sel).getBoundingClientRect();
  return r.top >= side.top - 1 && r.bottom <= side.bottom + 1;
}, selector);

// Clicks a gap line (Snake Charmer's `.rgap`, Marching Bands' `.split-hit`). These lines
// are axis-aligned, so their boxes have zero width and Playwright calls them hidden: the
// click must be forced, which also skips its wait for the target to stop moving. Do that
// wait here. Right after a clue fill the board pane is still settling, and a forced click
// lands where the line was (about 1 run in 8 in Firefox). Spiral's gap lines are
// diagonal, so Playwright sees them and a plain click waits on its own.
async function clickGapLine(line) {
  await line.scrollIntoViewIfNeeded();
  await line.evaluate(el => new Promise(resolve => {
    let prev = '', still = 0;
    const tick = () => {
      const r = el.getBoundingClientRect();
      const at = r.x + ',' + r.y;
      still = at === prev ? still + 1 : 0;
      prev = at;
      if (still >= 3) resolve(); else requestAnimationFrame(tick);
    };
    tick();
  }));
  await line.click({ force: true });
}

// Opens the Cell… menu and chooses an item by its id (btn-circle, btn-insert-after, …).
async function cellMenuItem(page, id) {
  if (!(await page.locator('#cell-menu').isVisible())) await page.locator('#btn-cell').click();
  await page.locator(`#cell-menu #${id}`).click();
}

// Opens the Grid popover (the kind's puzzle settings) unless it is already open.
async function openGrid(page) {
  if (!(await page.locator('#grid-settings').isVisible())) await page.locator('#btn-grid').click();
  await expect(page.locator('#grid-settings')).toBeVisible();
}

// Checks that Tab from `lastClue`, the last clue field, leaves the clue lists with no
// wrap and no trap. Browsers differ on Tab from the page's last focusable element
// (Firefox stays put), so an input appended after the app gives Tab somewhere to land (an
// input, not a button: WebKit's Tab skips buttons).
async function expectTabLeavesClues(page, lastClue) {
  await page.evaluate(() => {
    const b = document.createElement('input');
    b.id = 'tab-probe';
    document.body.append(b);
  });
  await lastClue.focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#tab-probe')).toBeFocused();
}

// ---- YAML mode and export ------------------------------------------------------

async function editAsYaml(page) {
  await page.locator('#btn-edit-yaml').click();
  await expect(page.locator('#yaml-editor')).toBeVisible();
}

// Loads the studio and opens the Spiral example in YAML mode, checked and ready.
async function openExampleAsYaml(page) {
  await openExample(page, 'spiral');
  await editAsYaml(page);
  await expectReady(page);
}

const yamlText = (page) => page.locator('#yaml-editor').inputValue();
const setYamlText = (page, text) => page.locator('#yaml-editor').fill(text);

async function openExport(page) {
  await page.locator('#btn-export').click();
  await expect(page.locator('#export-panel')).toBeVisible();
}

// Clicks `selector`, which starts a download: → { dl, text }, the Download and its text.
async function download(page, selector) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  return { dl, text: fs.readFileSync(await dl.path(), 'utf8') };
}

// ---- timing --------------------------------------------------------------------

// Resolves two animation frames on, by when Preact, which runs effects after paint, has
// run those of the last update.
const afterEffects = (page) => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

// Waits for the autosave to have stored a draft.
const draftSaved = (page) => page.waitForFunction(() => Object.keys(localStorage).some(k => k.startsWith('vp:studio:draft:')));

// The drafts index in localStorage, as the start screen lists it.
const draftIndex = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('vp:studio:drafts') || '[]'));

module.exports = {
  test, expect, KINDS, repoFile,
  openStudio, chooseExample, openExample, openFile, openSizePrompt, newPuzzle,
  showPhase, expectPhase, expectReady, jumpToProblem, typeBoard, caretMarks, inSideColumn, clickGapLine,
  cellMenuItem, openGrid, expectTabLeavesClues,
  editAsYaml, openExampleAsYaml, yamlText, setYamlText, openExport, download,
  afterEffects, draftSaved, draftIndex,
};
