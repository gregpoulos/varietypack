'use strict';

// What only the Crushword editor does. What every editor does is in studio.spec.js, as
// one test per kind. Its keyboard rules are pure functions (model/crushwordEditing.js)
// with unit tests, so these cover the editor's wiring of them, not each rule again.
const geometry = require('../studio/src/ui/editors/gridGeometry');
const {
  test, expect, openExample, openSizePrompt, newPuzzle, showPhase, typeBoard: type,
  openGrid, editAsYaml, cellMenuItem,
} = require('./studio-helpers');

// Cells are (row, column), 1-based.
const newGrid = (page, rows = 5, cols = 5) => newPuzzle(page, 'crushword', { rows, cols });
const cell = (page, r, c) => page.locator(`rect.grid-cell[data-r="${r - 1}"][data-c="${c - 1}"]`);
const block = (page, r, c) => page.locator(`rect.grid-block[data-r="${r - 1}"][data-c="${c - 1}"]`);
const letter = (page, r, c) => page.locator(`text.grid-letter[data-r="${r - 1}"][data-c="${c - 1}"]`);
// The caret's position, read from where the caret outline sits (GridBoard insets it 1.5).
async function caretAt(page) {
  const box = await page.locator('rect.grid-caret').evaluate(el => ({ x: +el.getAttribute('x'), y: +el.getAttribute('y') }));
  return { r: Math.round((box.y - 1.5 - geometry.PAD) / geometry.CELL) + 1, c: Math.round((box.x - 1.5 - geometry.GUTTER) / geometry.CELL) + 1 };
}

test('the size prompt previews an empty grid', async ({ page }) => {
  await openSizePrompt(page, 'crushword');
  await expect(page.locator('#new-size-rows')).toHaveValue('15');
  await expect(page.locator('#new-size-cols')).toHaveValue('15');
  await expect(page.locator('#size-preview svg rect')).toHaveCount(225);
  await expect(page.locator('#size-summary')).toContainText('15 × 15: 225 open cells. Make the block pattern next, with #.');
  await page.locator('#new-size-rows').fill('9');
  await page.locator('#new-size-cols').fill('17');
  await expect(page.locator('#size-preview svg rect')).toHaveCount(153);
  await page.locator('#new-size-create').click();
  await expect(page.locator('rect.grid-cell')).toHaveCount(153);
  await expect(page.locator('text.grid-num')).toHaveCount(17 + 8);          // across row 1 and down column 1 share (1,1)
});

test('the size prompt explains an out-of-range size', async ({ page }) => {
  await openSizePrompt(page, 'crushword');
  await page.locator('#new-size-rows').fill('30');
  await expect(page.locator('#size-preview svg')).toHaveCount(0);
  await expect(page.locator('#size-summary')).toContainText('Rows and columns must be whole numbers from 3 to 25.');
});

test('typing works as on the puzzle page', async ({ page }) => {
  await newGrid(page, 5, 5);
  await cell(page, 1, 1).click();
  await type(page, 'abc');
  await expect(letter(page, 1, 1)).toHaveText('ABC');
  expect(await caretAt(page)).toEqual({ r: 1, c: 2 });
  await type(page, 'd');
  await page.keyboard.press(' ');
  await expect(letter(page, 1, 2)).toHaveText('D');
  expect(await caretAt(page)).toEqual({ r: 1, c: 3 });
  await type(page, 'ef');
  await page.keyboard.press('Enter');
  expect(await caretAt(page)).toEqual({ r: 1, c: 4 });
  await page.keyboard.press('Backspace');
  await expect(letter(page, 1, 3)).toHaveText('E');
});

test('pasting fills one cell and advances once, as on the puzzle page', async ({ page }) => {
  await newGrid(page, 5, 5);
  await cell(page, 1, 1).click();
  await page.locator('#board-input').fill('abcdef');   // one input event, as a paste is
  await expect(letter(page, 1, 1)).toHaveText('ABC');
  await expect(letter(page, 1, 2)).toHaveCount(0);
  expect(await caretAt(page)).toEqual({ r: 1, c: 2 });
});

test('"#" blocks the cell, moves the caret on and renumbers', async ({ page }) => {
  await newGrid(page, 5, 5);
  await cell(page, 1, 1).click();
  await page.keyboard.press('#');
  await expect(block(page, 1, 1)).toHaveCount(1);
  await expect(page.locator('rect.grid-block')).toHaveCount(1);
  expect(await caretAt(page)).toEqual({ r: 1, c: 2 });
  await expect(page.locator('#meter-blocks')).toContainText('1 block');
  await expect(page.locator('text.grid-num').first()).toHaveText('1');        // numbering follows the new pattern
});

test('a block can be selected: a letter typed there says how to open it, and "#" does', async ({ page }) => {
  await newGrid(page, 5, 5);
  await cell(page, 1, 1).click();
  await page.keyboard.press('#');
  await block(page, 1, 1).click();
  expect(await caretAt(page)).toEqual({ r: 1, c: 1 });
  await page.locator('#board-input').focus();
  await type(page, 'a');
  await expect(page.locator('#message')).toContainText('This cell is a block. Press # to open it.');
  await page.keyboard.press('#');
  await expect(page.locator('rect.grid-block')).toHaveCount(0);
  await expect(cell(page, 1, 1)).toHaveCount(1);
});

test('the Cell… menu blocks the cell', async ({ page }) => {
  await openExample(page, 'crushword');
  const blocks = () => page.locator('#board .grid-block').count();
  const before = await blocks();
  await cellMenuItem(page, 'btn-block');
  expect(await blocks()).not.toBe(before);
});

test('grid checks follow the grid', async ({ page }) => {
  await openExample(page, 'crushword');
  await expect(page.locator('#checks [id^="grid-check-"].ok')).toHaveCount(2);
  await expect(page.locator('#checks [id^="grid-check-"].bad, #checks [id^="grid-check-"].warn')).toHaveCount(0);
  await cell(page, 5, 9).click();
  await page.keyboard.press('#');
  await expect(page.locator('#checks [id^="grid-check-"].warn')).toContainText('2 cells are crossed only once');
  await expect(page.locator('path.check-uncrossed')).toHaveCount(2);
  await showPhase(page, 'clues');
  await expect(page.locator('#orphan-tray .orphan')).toHaveCount(1);
  await showPhase(page, 'board');
  await page.locator('#show-checks').uncheck();
  await expect(page.locator('path.check-uncrossed')).toHaveCount(0);
  await expect(page.locator('#checks [id^="grid-check-"].warn')).toContainText('2 cells are crossed only once');
});

test('Escape closes the Grid popover, and undo inside it reaches the model', async ({ page }) => {
  await openExample(page, 'crushword');
  await openGrid(page);
  await page.locator('#puzzle-settings #max-cell-letters').fill('2');
  await expect(page.locator('#checks [id^="grid-check-"].bad')).toContainText('more than 2 letters');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#checks [id^="grid-check-"].bad')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#grid-settings')).toBeHidden();
});

// Sliding onto the default (3) stores nothing, so the YAML matches an untouched puzzle's.
for (const [value, stored] of [['5', /maxCellLetters: 5/], ['3', /^(?![\s\S]*maxCellLetters)/]]) {
  test(`the letters-per-cell fader at ${value} writes ${value === '3' ? 'no maxCellLetters' : 'maxCellLetters'}`, async ({ page }) => {
    await openExample(page, 'crushword');
    await openGrid(page);
    const fader = page.locator('#puzzle-settings #max-cell-letters');
    await expect(fader).toHaveValue('3');
    await fader.fill('4');                       // away from the default and back
    await fader.fill(value);
    await expect(page.locator('#puzzle-settings .fader-ladder .led.lit')).toHaveCount(Number(value));
    await page.keyboard.press('Escape');
    await editAsYaml(page);
    await expect(page.locator('#yaml-editor')).toHaveValue(stored);
  });
}

test('a lower letters-per-cell limit flags full cells and moves typing on sooner', async ({ page }) => {
  await openExample(page, 'crushword');
  await openGrid(page);
  await page.locator('#puzzle-settings #max-cell-letters').fill('2');
  await expect(page.locator('#checks [id^="grid-check-"].bad')).toContainText('more than 2 letters');
  await cell(page, 1, 1).click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');   // empty the [SNO] cell
  await type(page, 'ab');
  expect(await caretAt(page)).toEqual({ r: 1, c: 2 });
});

test('resize says what it sets aside, and moves the lost clues to the tray', async ({ page }) => {
  await openExample(page, 'crushword');
  await openGrid(page);
  await page.locator('#puzzle-settings #btn-resize').click();
  await page.locator('#resize-rows').fill('7');
  await expect(page.locator('#resize-summary')).toContainText('Removes the bottom 2 rows.');
  await expect(page.locator('#resize-summary')).toContainText('11 clues lose their entry and move to Unattached clues.');
  await page.locator('#puzzle-settings #btn-resize').click();    // a second press closes the form
  await expect(page.locator('#resize-form')).toHaveCount(0);
  await expect(page.locator('rect.grid-cell, rect.grid-block')).toHaveCount(9 * 17);
  await openGrid(page);
  await page.locator('#puzzle-settings #btn-resize').click();
  await page.locator('#resize-rows').fill('7');
  await page.locator('#resize-apply').click();
  await expect(page.locator('rect.grid-cell, rect.grid-block')).toHaveCount(7 * 17);
  await showPhase(page, 'clues');
  await expect(page.locator('#orphan-tray .orphan')).toHaveCount(11);
});

test('the display text is edited on the selected row and reports its match', async ({ page }) => {
  await openExample(page, 'crushword');
  await showPhase(page, 'clues');
  await page.locator('.clue-row .clue-input').first().focus();
  await expect(page.locator('#entry-display')).toHaveCount(0);   // only the quiet control, until opened
  await page.locator('.clue-row.on .display-add').click();
  await expect(page.locator('#entry-display')).toBeFocused();
  // The first entry is [SNO][UTT]OT[AIL]; a hyphen changes how it reads, not what it is.
  await page.locator('#entry-display').fill('[SNO]-[UTT]OT[AIL]');
  await expect(page.locator('#entry-display-status')).toHaveCount(0);
  await page.locator('#entry-display').fill('[SNO]-[UTX]OT[AIL]');
  await expect(page.locator('#entry-display-status')).toContainText('Doesn’t match');
});

test('a clue field is named by its direction and number', async ({ page }) => {
  await openExample(page, 'crushword');
  await showPhase(page, 'clues');
  await expect(page.locator('.clue-row[data-cut="across"] .clue-input').first()).toHaveAccessibleName('Clue for Across 1');
  await expect(page.locator('.clue-row[data-cut="down"] .clue-input').first()).toHaveAccessibleName(/^Clue for Down \d+$/);
});
