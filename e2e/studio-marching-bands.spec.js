'use strict';

// What only the Marching Bands editor does. What every editor does is in studio.spec.js,
// as one test per kind.
const fs   = require('fs');
const yaml = require('js-yaml');
const {
  test, expect, repoFile, openFile, openSizePrompt, newPuzzle, showPhase, typeBoard: type, clickGapLine, openGrid,
} = require('./studio-helpers');

const newGrid = (page, size = 5) => newPuzzle(page, 'marching-bands', { size });
const cell = (page, r, c) => page.locator(`rect.grid-cell[data-r="${r}"][data-c="${c}"]`);
const letter = (page, r, c) => page.locator(`text.grid-letter[data-r="${r}"][data-c="${c}"]`);
const mode = (page, m) => page.locator(`#cut-toggle [data-cut="${m}"]`);

test('the size prompt previews the grid', async ({ page }) => {
  await openSizePrompt(page, 'marching-bands');
  await expect(page.locator('#new-size-size')).toHaveValue('13');
  await expect(page.locator('#size-preview svg rect')).toHaveCount(169);
  await expect(page.locator('#size-preview svg rect.t-blk')).toHaveCount(1);
  await page.locator('#new-size-size').fill('12');
  await expect(page.locator('#size-preview svg rect')).toHaveCount(144);
  await expect(page.locator('#size-preview svg rect.t-blk')).toHaveCount(0);
  await expect(page.locator('#size-summary')).toContainText('12 × 12');
  await page.locator('#new-size-size').fill('30');
  await expect(page.locator('#size-preview svg')).toHaveCount(0);
  await expect(page.locator('#size-preview')).toContainText('Choose a whole number from 3 to 25.');
});

test('a new Marching Bands opens with a black center', async ({ page }) => {
  await newGrid(page, 5);
  await expect(page.locator('rect.grid-cell')).toHaveCount(24);
  await expect(page.locator('rect.grid-block')).toHaveCount(1);
});

test('typing in bands mode follows the clockwise path', async ({ page }) => {
  await newGrid(page, 5);
  await mode(page, 'bands').click();
  await type(page, 'ABCDE');
  for (const [c, ch] of ['A', 'B', 'C', 'D', 'E'].entries()) await expect(letter(page, 0, c)).toHaveText(ch);
  await type(page, 'F');
  await expect(letter(page, 1, 4)).toHaveText('F');
});

test('each entry is a loop', async ({ page }) => {
  await openFile(page, 'marching-bands/test/fixtures/mb-5.yaml');
  const src = yaml.load(fs.readFileSync(repoFile('marching-bands/test/fixtures/mb-5.yaml'), 'utf8'));
  const rowEntries = src.rows.reduce((n, r) => n + r.entries.length, 0);
  const bandEntries = src.bands.reduce((n, b) => n + b.entries.length, 0);
  await expect(page.locator('polyline.loop')).toHaveCount(rowEntries);
  await mode(page, 'bands').click();
  await expect(page.locator('polyline.loop')).toHaveCount(bandEntries);
});

test('clicking a boundary splits and joins', async ({ page }) => {
  await newGrid(page, 5);
  const hit = page.locator('line.split-hit[data-gap="rows:0:2"]');
  await clickGapLine(hit);
  await expect(page.locator('polyline.loop[data-group="rows"][data-g="0"]')).toHaveCount(2);
  await cell(page, 0, 3).click();
  await showPhase(page, 'clues');
  await page.locator('.clue-row.on .clue-input').fill('second entry clue');
  await clickGapLine(hit);
  await expect(page.locator('polyline.loop[data-group="rows"][data-g="0"]')).toHaveCount(1);
  await expect(page.locator('#orphan-tray .orphan')).toHaveCount(1);
});

test('resize says what it sets aside, and keeps the top-left letters', async ({ page }) => {
  await newGrid(page, 5);
  await page.locator('#board-input').fill('Q');
  await expect(letter(page, 0, 0)).toHaveText('Q');
  await openGrid(page);
  await page.locator('#puzzle-settings #btn-resize').click();
  await expect(page.locator('#resize-form')).toBeVisible();
  await page.locator('#resize-size').fill('7');
  await expect(page.locator('#resize-summary')).toBeVisible();
  await page.locator('#puzzle-settings #btn-resize').click();    // a second press closes the form
  await expect(page.locator('#resize-form')).toHaveCount(0);
  await expect(page.locator('rect.grid-cell')).toHaveCount(24);
  await openGrid(page);
  await page.locator('#puzzle-settings #btn-resize').click();
  await page.locator('#resize-size').fill('7');
  await page.locator('#resize-apply').click();
  await expect(letter(page, 0, 0)).toHaveText('Q');
  await expect(page.locator('rect.grid-cell')).toHaveCount(48);
});

test('shrinking the grid with the caret where the new center will be does not crash, and undo is safe', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await openFile(page, 'examples/marching-bands.yaml');
  await cell(page, 0, 12).click();                       // flat index 12: the center of a 5 × 5
  await openGrid(page);
  await page.locator('#puzzle-settings #btn-resize').click();
  await page.locator('#resize-size').fill('5');
  await page.locator('#resize-apply').click();
  await expect(page.locator('rect.grid-cell')).toHaveCount(24);
  await expect(page.locator('#board')).toBeVisible();
  await mode(page, 'bands').click();
  await showPhase(page, 'clues');
  await expect(page.locator('.clue-row.on .clue-input')).toBeVisible();
  await page.locator('#btn-undo').click();
  await expect(page.locator('rect.grid-cell')).toHaveCount(168);
  await expect(page.locator('.clue-row.on .clue-input')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Backspace on an empty first cell of a band does not erase the band\'s last cell', async ({ page }) => {
  await newGrid(page, 5);
  await mode(page, 'bands').click();
  await type(page, 'ABCDEFGHIJKLMNOP');                  // fills band A all the way round (16 cells)
  await expect(letter(page, 1, 0)).toHaveText('P');      // the band's last cell: (2, 1)
  await cell(page, 0, 0).click();
  await page.locator('#board-input').focus();
  await page.keyboard.press('Backspace');                // clears (1,1)
  await page.keyboard.press('Backspace');                // empty first cell: nothing before it
  await expect(letter(page, 0, 0)).toHaveCount(0);
  await expect(letter(page, 1, 0)).toHaveText('P');
});
