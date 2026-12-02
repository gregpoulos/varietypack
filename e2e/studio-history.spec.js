'use strict';

// The address: Back and Forward, reloads, and links to a puzzle (the URL hash, from
// model/route.js).
const {
  test, expect, openExample, newPuzzle, showPhase, expectPhase, editAsYaml, yamlText, openExport, draftSaved,
} = require('./studio-helpers');

test('Back and Forward step between the start screen, a puzzle and its phases', async ({ page }) => {
  await openExample(page);
  await expect(page).toHaveURL(/#\/d\/[^/]+\/board$/);
  const title = await page.locator('#header-title').inputValue();
  await showPhase(page, 'clues');
  await showPhase(page, 'test');
  await expectPhase(page, 'test');
  await page.goBack();
  await expectPhase(page, 'clues');
  await page.goBack();
  await expectPhase(page, 'board');
  await page.goBack();
  await expect(page.locator('#welcome')).toBeVisible();
  await page.goForward();
  await expectPhase(page, 'board');
  await expect(page.locator('#header-title')).toHaveValue(title);
});

test('reload returns to the same puzzle and phase', async ({ page }) => {
  await openExample(page);
  const title = await page.locator('#header-title').inputValue();
  await showPhase(page, 'clues');
  await draftSaved(page);
  await page.reload();
  await expectPhase(page, 'clues');
  await expect(page.locator('#header-title')).toHaveValue(title);
});

test('Back right after creating a puzzle still restores it on Forward', async ({ page }) => {
  await newPuzzle(page, 'spiral', { cells: 40 });
  await page.locator('.board-cell[data-index="0"]').click();
  await page.locator('#board-input').focus();
  await page.keyboard.type('ABC');
  await page.goBack();
  await expect(page.locator('#welcome')).toBeVisible();
  await page.goForward();
  await expect(page.locator('#board')).toBeVisible();
  for (const [i, ch] of ['A', 'B', 'C'].entries()) {
    await expect(page.locator(`.board-letter[data-index="${i}"]`)).toHaveText(ch);
  }
});

test('Back across Edit as YAML lands in the current mode', async ({ page }) => {
  await openExample(page);
  await showPhase(page, 'clues');
  await editAsYaml(page);
  const text = await yamlText(page);
  await page.goBack();
  await expect(page.locator('#yaml-editor')).toBeVisible();
  expect(await yamlText(page)).toBe(text);
  await expect(page).toHaveURL(/\/yaml$/);
});

test('Back closes the Export dialog with the screen', async ({ page }) => {
  await openExample(page);
  await showPhase(page, 'clues');
  await openExport(page);
  await page.goBack();
  await expect(page.locator('#export-panel')).toHaveCount(0);
});

test('an address for a puzzle not in this browser lands on the start screen with a note', async ({ page }) => {
  await page.goto('/');
  await page.goto('/?boot#/d/nope/clues');   // a new document, so this is a boot
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#message')).toContainText('isn’t saved in this browser');
  // The bad address was rewritten, not added to: Back returns to the earlier page.
  await expect(page).toHaveURL(/#\/$/);
  await page.goBack();
  await expect(page).not.toHaveURL(/\?boot/);
});

test('⌘← and ⌘→ in the board step browser history, which a text field would otherwise eat', async ({ page }) => {
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  await page.locator('#board-input').focus();
  await page.keyboard.press('Meta+ArrowLeft');
  await expectPhase(page, 'board');
  await page.locator('#board-input').focus();
  await page.keyboard.press('Meta+ArrowRight');
  await expectPhase(page, 'clues');
});
