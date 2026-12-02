'use strict';

// What only the Spiral editor does, and shared editor code that one kind is enough to
// cover, each such test saying so (docs/TESTING.md → "The studio's tests").
const fs   = require('fs');
const yaml = require('js-yaml');
const { buildFromObject } = require('../shared/build/buildFromObject');
const { HOOKS } = require('../spiral/src/builder');
const { validate } = require('../spiral/src/validator');
const {
  test, expect, repoFile, openExample, openFile, openSizePrompt, newPuzzle, showPhase, expectPhase, expectReady,
  jumpToProblem, typeBoard: type, inSideColumn, cellMenuItem, openExport, download,
} = require('./studio-helpers');

const REBUS_40 = 'spiral/test/fixtures/rebus-40.yaml';

const newSpiral = (page) => newPuzzle(page, 'spiral', { cells: 40 });
const cell = (page, i) => page.locator(`.board-cell[data-index="${i}"]`);
const letter = (page, i) => page.locator(`.board-letter[data-index="${i}"]`);

// ---- new puzzles and typing -------------------------------------------------

test('a new Spiral asks for its size, then opens the structured editor', async ({ page }) => {
  await openSizePrompt(page, 'spiral');
  await expect(page.locator('#new-size-cells')).toHaveValue('78');
  await expect(page.locator('#size-preview')).toHaveCount(0);
  await page.locator('#new-size-cells').fill('40');
  await page.locator('#new-size-create').click();
  await expect(page.locator('.board-cell')).toHaveCount(40);
  await expect(page.locator('#problems-chip')).toContainText('problem');
  await page.locator('#problems-chip').click();
  const errors = page.locator('#diagnostics .diag-error');
  await expect(errors.filter({ hasText: 'Give the puzzle a title.' })).toHaveCount(1);
  await expect(errors.filter({ hasText: 'Cells 1–40 are empty.' })).toHaveCount(1);
  await expect(errors.filter({ hasText: /Inward 1 .* has no clue/ })).toHaveCount(1);
  await expect(errors.filter({ hasText: /Outward 1 .* has no clue/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('#btn-export').click();
  await expect(page.locator('#export-page')).toBeDisabled();
});

test('the size prompt rejects too few cells', async ({ page }) => {
  await openSizePrompt(page, 'spiral');
  await page.locator('#new-size-cells').fill('39');
  await page.locator('#new-size-create').click();
  await expect(page.locator('#new-size-error')).toBeVisible();
  await expect(page.locator('#board')).toHaveCount(0);
});

// useBoardInput is every structured editor's typing path, so one kind covers it.
test('typing fills cells and advances: an accented letter fills its base letter, and a digit fills like a letter', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 0).click();
  await type(page, 'ÑÉ2');
  for (const [i, ch] of ['N', 'E', '2'].entries()) await expect(letter(page, i)).toHaveText(ch);
  await expect(cell(page, 3)).toHaveClass(/caret/);
});

test('Enter composes a multi-letter cell', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 3).click();
  await page.locator('#board-input').focus();
  await page.keyboard.press('Enter');
  await type(page, 'HAR');
  await page.keyboard.press('Enter');
  await expect(letter(page, 3)).toHaveText('HAR');
  await expect(cell(page, 3)).toHaveClass(/caret/);
});

test('a space typed alone, as a soft keyboard sends it, also clears the cell and moves on', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 0).click();
  await type(page, 'a');
  await page.keyboard.press('ArrowLeft');
  await expect(letter(page, 0)).toHaveText('A');
  await page.locator('#board-input').fill(' ');   // an input event with no keydown
  await expect(letter(page, 0)).toHaveCount(0);
  await type(page, 'b');
  await expect(letter(page, 1)).toHaveText('B');
});

test('pasting a spaced answer fills its letters and skips its spaces', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 0).click();
  await page.locator('#board-input').fill('lie to');   // one input event, as a paste is
  for (const [i, ch] of [...'LIETO'].entries()) await expect(letter(page, i)).toHaveText(ch);
  await expect(letter(page, 5)).toHaveCount(0);
});

test('keys the editor does not use are left to the browser', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 3).click();
  await page.locator('#board-input').focus();
  const prevented = await page.evaluate(() => {
    const input = document.getElementById('board-input');
    return ['ArrowUp', 'ArrowDown', '#'].map(key => {
      const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      input.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
  });
  expect(prevented).toEqual([false, false, false]);
});

// ---- breaks, cells and direction --------------------------------------------

test('a boundary click splits an inward entry', async ({ page }) => {
  await newSpiral(page);
  await page.locator('.board-gap[data-gap="4"]').click();
  await expect(page.locator('#meter-inward')).toContainText('2 entries');
  const mark = page.locator('.board-break.ch1[data-gap="4"]');
  await expect(mark).toHaveCount(1);
  await expect(mark).not.toHaveClass(/weak/);
});

test('"." switches cuts and "|" breaks the outward cut', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 5).click();
  await page.locator('#board-input').focus();
  await page.keyboard.press('.');
  await cell(page, 10).click();
  await page.locator('#board-input').focus();
  await page.keyboard.press('|');
  await expect(page.locator('#meter-outward')).toContainText('2 entries');
  await expect(page.locator('.board-break.ch2[data-gap="11"]')).toHaveCount(1);
});

test('Insert cell after and before put a new empty cell on that side of the caret', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 0).click();
  await type(page, 'ABC');
  await cell(page, 1).click();
  await cellMenuItem(page, 'btn-insert-after');
  await expect(page.locator('.board-cell')).toHaveCount(41);
  await expect(page.locator('#meter-cells')).toContainText('41');
  await expect(letter(page, 1)).toHaveText('B');
  await expect(letter(page, 2)).toHaveCount(0);
  await expect(letter(page, 3)).toHaveText('C');
  await cellMenuItem(page, 'btn-insert-before');   // the caret is still on B
  await expect(letter(page, 1)).toHaveCount(0);
  await expect(letter(page, 2)).toHaveText('B');
});

// Opening the document focuses the board, but that focus isn't the author's (see
// focusBoardOnOpen in useBoardInput.js), so the first click on the caret cell selects.
test('clicking the selected cell again switches direction, but focus given by opening does not count', async ({ page }) => {
  await newSpiral(page);
  await expect(page.locator('#board-input')).toBeFocused();
  await page.locator('.board-cell.caret').click();
  await expect(page.locator('#cut-toggle [data-cut="inward"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.board-cell.caret').click();
  await expect(page.locator('#cut-toggle [data-cut="outward"]')).toHaveAttribute('aria-pressed', 'true');
});

test('after a click on a gap (no blur), the first click on the caret cell switches direction', async ({ page }) => {
  await newSpiral(page);
  await expect(page.locator('#board-input')).toBeFocused();
  await page.locator('.board-gap[data-gap="20"]').click();
  await page.locator('.board-cell.caret').click();
  await expect(page.locator('#cut-toggle [data-cut="outward"]')).toHaveAttribute('aria-pressed', 'true');
});

// ---- undo -------------------------------------------------------------------

test('undo restores a removed break', async ({ page }) => {
  await newSpiral(page);
  const gap = page.locator('.board-gap[data-gap="4"]');
  await gap.click();
  await expect(page.locator('#meter-inward')).toContainText('2 entries');
  await gap.click();
  await expect(page.locator('#meter-inward')).toContainText('1 entry');
  await page.locator('#btn-undo').click();
  await expect(page.locator('#meter-inward')).toContainText('2 entries');
});

test('undo steps back through typing runs separated by moving the cursor', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 3).click();
  await type(page, 'AB');
  await cell(page, 10).click();
  await type(page, 'C');
  await expect(letter(page, 10)).toHaveText('C');
  await page.locator('#btn-undo').click();
  await expect(letter(page, 10)).toHaveCount(0);
  await expect(letter(page, 3)).toHaveText('A');
  await page.locator('#btn-undo').click();
  await expect(letter(page, 3)).toHaveCount(0);
});

// The board handles its own undo keys, and StructuredShell's handler must leave them
// alone.
test('Ctrl+Z on the board undoes one run of typing, once', async ({ page }) => {
  await newSpiral(page);
  await page.locator('#board-input').focus();
  await page.keyboard.type('A');
  await page.keyboard.press('ArrowRight');   // ends the run
  await page.keyboard.type('B');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(letter(page, 2)).toHaveCount(0);
  await expect(letter(page, 0)).toHaveText('A');
});

// StructuredShell's key handler, shared by every editor: the browser's text undo would
// commit its result as a new step and so clear redo. Only the document's undo can reach
// another field's edit, or leave redo standing.
test('Ctrl+Z in a clue steps the document back, past the clue\'s own edits', async ({ page }) => {
  await newSpiral(page);
  await showPhase(page, 'clues');
  const inputs = page.locator('.clue-input');
  await inputs.first().fill('First clue');
  await inputs.nth(1).fill('Second clue');   // a different key, so undo steps back one clue
  await inputs.nth(1).press('ControlOrMeta+z');
  await expect(inputs.nth(1)).toHaveValue('');
  await inputs.nth(1).press('ControlOrMeta+z');
  await expect(inputs.first()).toHaveValue('');
  await expect(page.locator('#btn-redo')).toBeEnabled();
  await inputs.nth(1).press('ControlOrMeta+Shift+z');
  await expect(inputs.first()).toHaveValue('First clue');
});

// ---- the Puzzle box ---------------------------------------------------------

test('typing in the instructions grows the field, and undo restores it', async ({ page }) => {
  await newSpiral(page);
  const field = page.locator('#header-instructions');
  await field.fill('First line.');
  const one = (await field.boundingBox()).height;
  await page.locator('#header-title').fill('A title');   // a different key, so undo steps back one edit
  await field.fill('First paragraph.\n\nSecond paragraph.');
  expect((await field.boundingBox()).height).toBeGreaterThan(one);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(field).toHaveValue('First line.');
});

test('the title wraps but never takes a line break', async ({ page }) => {
  await newSpiral(page);
  const title = page.locator('#header-title');
  await title.fill('One\nTwo');
  await expect(title).toHaveValue('One Two');
  await title.press('End');
  await title.press('Enter');
  await expect(title).toHaveValue('One Two');
});

test('long instructions show as a few clipped lines until the field is focused', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newSpiral(page);
  const line = page.locator('.puzzle-box-instructions-line');
  const field = page.locator('#header-instructions');
  await expect(line).toHaveText('Add instructions');
  await field.fill('A long instruction. '.repeat(30));
  await page.locator('#header-title').click();
  await expect(line).toBeVisible();
  // Clamped to a few lines, with the rest clipped.
  expect(await line.evaluate(el => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflow === 'hidden')).toBe(true);
  // The field lies over the display, so a press lands on it, and it then shows in full.
  const clamped = (await line.boundingBox()).height;
  await field.click();
  await expect(field).toBeFocused();
  await expect(line).toBeHidden();
  expect((await field.boundingBox()).height).toBeGreaterThan(clamped);
});

// ---- import and export ------------------------------------------------------

// Each kind's fromYaml and toYaml are checked byte for byte by model-roundtrip.test.js;
// opening a file and exporting it are shared code, so one kind covers them.
test('a Spiral fixture round-trips through the editor', async ({ page }) => {
  await openFile(page, REBUS_40);
  await expectReady(page);
  await openExport(page);
  const exported = yaml.load((await download(page, '#export-yaml')).text);
  const original = yaml.load(fs.readFileSync(repoFile(REBUS_40), 'utf8'));
  expect(buildFromObject(exported, {}, HOOKS).html).toBe(buildFromObject(original, {}, HOOKS).html);
});

test('a complete puzzle exports YAML that validates', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 0).click();
  await type(page, 'ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMN');
  await page.locator('.board-gap[data-gap="20"]').click();
  await page.locator('#cut-toggle [data-cut="outward"]').click();
  await page.locator('.board-gap[data-gap="20"]').click();
  await page.locator('#header-title').fill('Made In The Studio');
  await showPhase(page, 'clues');
  const inputs = page.locator('.clue-input');
  await expect(inputs).toHaveCount(4);
  for (let i = 0; i < 4; i++) await inputs.nth(i).fill(`Clue number ${i + 1}`);
  await expectReady(page);
  await openExport(page);
  const puzzle = yaml.load((await download(page, '#export-yaml')).text);
  expect(puzzle.title).toBe('Made In The Studio');
  expect(validate(puzzle).errors).toEqual([]);
});

// ---- the Board phase ----------------------------------------------------------

test('the Board phase shows the key strip, and Keys… opens the full list', async ({ page }) => {
  await openExample(page, 'spiral');
  await expect(page.locator('#key-strip')).toBeVisible();
  await expect(page.locator('#keys')).toHaveCount(0);
  await page.locator('#btn-keys').click();
  await expect(page.locator('#keys')).toContainText('Clicking the selected cell again');
});

test('a word-list row moves the caret to its entry', async ({ page }) => {
  await openExample(page, 'spiral');
  await page.locator('.word-row[data-cut="outward"][data-entry="2"]').click();
  await expect(page.locator('.word-row.on')).toHaveAttribute('data-cut', 'outward');
  await expect(page.locator('.word-row.on')).toHaveAttribute('data-entry', '2');
  await expect(page.locator('#cut-toggle [data-cut="outward"]')).toHaveAttribute('aria-pressed', 'true');
});

test('switching phase keeps the caret and board focus', async ({ page }) => {
  await newSpiral(page);
  await cell(page, 7).click();
  await showPhase(page, 'clues');
  await showPhase(page, 'board');
  await type(page, 'Q');
  await expect(letter(page, 7)).toHaveText('Q');
});

// The scroll runs in an effect after paint, so these poll for it.
test('the word-list row at the caret scrolls into view in the side column', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, 'spiral');
  await cell(page, 0).click();
  await page.locator('#cut-toggle [data-cut="outward"]').click();   // the last outward row sits below the fold
  // The active row wins over the crossing one, which can sit too far away to share the
  // column's view.
  await expect.poll(() => inSideColumn(page, '.word-row.on')).toBe(true);
});

test('a Board-phase edit that orphans a clue shows the loose-clue notice in view, and Show in Clues brings the tray into view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, 'spiral');
  await expect(page.locator('#loose-clues-notice')).toBeHidden();
  // JAM is the last inward entry; deleting its cells leaves its clue loose.
  await page.locator('.word-row[data-cut="inward"][data-entry="12"] button').click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Delete');
  await expect(page.locator('#loose-clues-notice')).toContainText('1 clue');
  await expect.poll(() => inSideColumn(page, '#loose-clues-notice')).toBe(true);
  await page.locator('#loose-clues-notice button').click();
  await expectPhase(page, 'clues');
  await expect(page.locator('#orphan-tray')).toBeVisible();
  await expect.poll(() => inSideColumn(page, '#orphan-tray')).toBe(true);
});

// ---- the Clues phase ----------------------------------------------------------

test('the selected clue row follows the cursor and the crossing one is tinted', async ({ page }) => {
  await openFile(page, REBUS_40);
  await showPhase(page, 'clues');
  await cell(page, 5).click();
  await expect(page.locator('.clue-row.on')).toHaveAttribute('data-cut', 'inward');
  await expect(page.locator('.clue-row.on .clue-label')).toContainText('6');
  await expect(page.locator('.clue-row.crossing')).toBeVisible();
  await page.locator('.clue-row.on .clue-input').fill('my own clue');
  await expect(page.locator('.clue-row[data-cut="inward"][data-entry="1"] .clue-input')).toHaveValue('my own clue');
});

test('clicking a cell selects its row and tints the crossing one, both in view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  await cell(page, 60).click();
  await expect(page.locator('.clue-row.on')).toHaveCount(1);
  await expect(page.locator('.clue-row.crossing')).toHaveCount(1);
  // Both rows share the column here.
  await expect.poll(async () => [await inSideColumn(page, '.clue-row.on'), await inSideColumn(page, '.clue-row.crossing')]).toEqual([true, true]);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
});

test('keys typed in a clue stay in the clue', async ({ page }) => {
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  const board = () => page.evaluate(() => ({
    letters: [...document.querySelectorAll('.board-letter')].map(e => e.textContent).join(''),
    breaks: document.querySelectorAll('.board-break').length,
  }));
  const before = await board();
  const direction = () => page.locator('#cut-toggle [aria-pressed="true"]').getAttribute('data-cut');
  const dirBefore = await direction();
  const input = page.locator('.clue-row[data-cut="inward"][data-entry="2"] .clue-input');
  await input.focus();
  await page.keyboard.press('End');
  await page.keyboard.type('a.b|c #');
  await page.keyboard.press('Space');
  await page.keyboard.press('Delete');
  await expect(input).toHaveValue(/a\.b\|c #/);
  await expect(input).toBeFocused();
  expect(await board()).toEqual(before);
  expect(await direction()).toBe(dirBefore);   // the typed `.` did not switch direction
});

test('the display text is edited on the selected row and reports its match', async ({ page }) => {
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  await page.locator('.clue-row[data-cut="inward"][data-entry="2"] .clue-input').focus();
  await expect(page.locator('#entry-display')).toHaveCount(1);
  await expect(page.locator('#entry-display')).toHaveValue('WAH-WAH');
  await expect(page.locator('#entry-display-status')).toHaveCount(0);
  await page.locator('#entry-display').fill('WAH WAHS');
  await expect(page.locator('#entry-display-status')).toContainText('Doesn’t match');
  // Clearing the text to retype it keeps the field open and focused.
  await page.locator('#entry-display').fill('');
  await expect(page.locator('#entry-display')).toBeFocused();
  await page.keyboard.type('WAH WAH');
  await expect(page.locator('#entry-display')).toHaveValue('WAH WAH');
  await expect(page.locator('#entry-display-status')).toHaveCount(0);
  await page.locator('.clue-row[data-cut="inward"][data-entry="3"] .clue-input').focus();
  // An entry with no display text shows only the quiet control until it's opened.
  await expect(page.locator('#entry-display')).toHaveCount(0);
  await page.locator('.clue-row[data-entry="3"] .display-add').click();
  await expect(page.locator('.clue-row[data-entry="3"] #entry-display')).toBeFocused();
  await page.locator('#entry-display').blur();
  await expect(page.locator('.clue-row[data-entry="3"] .display-add')).toBeVisible();
});

test('a removed break\'s clue goes to the orphan tray and can be reattached', async ({ page }) => {
  await newSpiral(page);
  await showPhase(page, 'clues');
  await page.locator('.board-gap[data-gap="4"]').click();
  await cell(page, 10).click();
  await page.locator('.clue-row.on .clue-input').fill('second entry clue');
  await page.locator('.board-gap[data-gap="4"]').click();
  await expect(page.locator('#orphan-tray .orphan')).toHaveCount(1);
  await page.locator('#orphan-tray .orphan-target').selectOption('inward:0');
  await page.locator('#orphan-tray .orphan-attach').click();
  await expect(page.locator('#orphan-tray')).toHaveCount(0);
  await expect(page.locator('.clue-row.on .clue-input')).toHaveValue('second entry clue');
});

test('a Clues-phase board edit that orphans a clue scrolls the tray into view, and focus stays on the board', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  await expect(page.locator('#orphan-tray')).toHaveCount(0);
  // JAM is the last inward entry, so selecting it scrolls the column down.
  await page.locator('.clue-row[data-cut="inward"][data-entry="12"] .clue-answer').click();
  await expect.poll(() => page.locator('.phase-side-col').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Delete');
  await expect(page.locator('#orphan-tray .orphan')).toContainText('Phish hook?');
  await expect.poll(() => inSideColumn(page, '#orphan-tray')).toBe(true);
  await expect(page.locator('#board-input')).toBeFocused();
});

// ---- problem jumps (shared code: one kind covers them) ------------------------

test('a clue jump reveals the focused clue in the scrolling column', async ({ page }) => {
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  // Blank the last Inward clue and scroll the column up; the jump must scroll it back.
  await page.locator('.clue-row[data-cut="inward"] .clue-input').last().fill('');
  await page.locator('.phase-side-col').evaluate(el => { el.scrollTop = 0; });
  await jumpToProblem(page, /Inward \d+ .* has no clue/);
  await expect(page.locator('.clue-row.on .clue-input')).toBeFocused();
  expect(await inSideColumn(page, '.clue-row.on .clue-input')).toBe(true);
});

test('an empty-cells problem opens Board', async ({ page }) => {
  await newSpiral(page);
  await showPhase(page, 'clues');
  await jumpToProblem(page, 'Cells 1–40 are empty.');
  await expectPhase(page, 'board');
  await expect(page.locator('#board-input')).toBeFocused();
});

test('the title problem focuses the title from Test-solve', async ({ page }) => {
  await newSpiral(page);
  await showPhase(page, 'test');
  await jumpToProblem(page, 'Give the puzzle a title.');
  await expectPhase(page, 'board');
  await expect(page.locator('#header-title')).toBeFocused();
});
