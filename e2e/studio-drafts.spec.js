'use strict';

// The start screen, and drafts: the ones autosaved in the browser, which it lists, and
// the draft files an unfinished puzzle exports.
const {
  test, expect, KINDS, openStudio, openExampleAsYaml, newPuzzle, expectReady, yamlText, setYamlText,
  openExport, download, draftIndex,
} = require('./studio-helpers');

// The Spiral example in YAML mode, retitled and autosaved under that title.
async function makeDraft(page, title) {
  await openExampleAsYaml(page);
  await setYamlText(page, (await yamlText(page)).replace(/^title:.*$/m, `title: "${title}"`));
  await expectReady(page);
  // Autosaved once edits pause; the index names the draft by its checked title.
  await expect.poll(async () => (await draftIndex(page)).map(e => e.title)).toContain(title);
}

// A new 40-cell Spiral with ABC typed (so unfinished), left on the open Export panel.
async function unfinishedSpiralInExport(page) {
  await newPuzzle(page, 'spiral', { cells: 40 });
  await page.locator('.board-cell[data-index="0"]').click();
  await page.locator('#board-input').focus();
  await page.keyboard.type('ABC');
  await openExport(page);
}

const draftRow = (page, title) => page.locator('tr.draft-item').filter({ hasText: title });

// ---- the start screen ------------------------------------------------------------

test('the start screen offers every kind and its example', async ({ page }) => {
  await openStudio(page);
  await expect(page.locator('#welcome .kind-card')).toHaveCount(KINDS.length);
  for (const kind of KINDS) {
    await expect(page.locator(`#welcome [data-kind="${kind}"]`)).toBeVisible();
    await expect(page.locator(`#welcome [data-template="${kind}"]`)).toBeVisible();
  }
});

test('a long drafts list scrolls inside its panel, and the drafts note is a tooltip on the title', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    const entries = Array.from({ length: 16 }, (_, i) => ({ id: `d${i}`, title: `Draft ${i + 1}`, kind: 'spiral', updatedAt: 1000 + i }));
    localStorage.setItem('vp:studio:drafts', JSON.stringify(entries));
  });
  await openStudio(page);
  await expect(page.locator('tr.draft-item')).toHaveCount(16);
  const scrolls = (sel) => page.locator(sel).evaluate(el => el.scrollHeight > el.clientHeight + 1);
  expect(await scrolls('.track-sheet-scroll')).toBe(true);     // the panel scrolls ...
  expect(await scrolls('#welcome')).toBe(false);      // ... and the page doesn't
  // The note is out of the way until the title is hovered or focused.
  const note = page.locator('#drafts-note');
  await expect(note).toBeHidden();
  await page.locator('.track-sheet-title').hover();
  await expect(note).toBeVisible();
  await expect(note).toContainText('Drafts save as you work');
  // It floats above the panel, so it never covers the drafts themselves.
  const tip = await note.boundingBox(), sheet = await page.locator('.track-sheet').boundingBox();
  expect(tip.y + tip.height).toBeLessThanOrEqual(sheet.y + 1);
  await page.mouse.move(2, 2);
  await expect(note).toBeHidden();
  await page.locator('.track-sheet-title').focus();
  await expect(note).toBeVisible();
});

test('the drafts sheet numbers its rows and wraps long titles', async ({ page }) => {
  // One unbroken word: a title with spaces wraps without overflow-wrap: anywhere.
  await makeDraft(page, 'Supercalifragilisticexpialidocious'.repeat(4));
  await page.locator('#btn-home').click();
  await expect(page.locator('tr.draft-item').first().locator('td.no')).toHaveText('01');
  await expect(page.locator('.track-sheet tr.blank')).toHaveCount(4);
  expect(await page.locator('.track-sheet').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('the drafts sheet shows a kind as its icon alone', async ({ page }) => {
  await makeDraft(page, 'Kind Check');
  await page.locator('#btn-home').click();
  const row = draftRow(page, 'Kind Check');
  // The kind is a name for assistive tech and a tooltip, never visible text.
  await expect(row.locator('td.kind')).toHaveAttribute('title', /\w/);
  await expect(row.locator('td.kind .sr-only')).toHaveCount(1);
  expect(await row.locator('td.kind').evaluate(el => el.getBoundingClientRect().width)).toBeLessThan(80);
});

test('clicking a draft\'s title opens it, and Delete is a key', async ({ page }) => {
  await makeDraft(page, 'Open By Title');
  await page.locator('#btn-home').click();
  const row = draftRow(page, 'Open By Title');
  await expect(row.locator('.draft-open')).toHaveText('Open By Title');
  await expect(row.locator('.btn.draft-delete')).toBeVisible();
  await expect(row.locator('.btn.quiet')).toHaveCount(0);
  await row.locator('.draft-open').click();
  await expect(page.locator('#yaml-editor')).toBeVisible();   // makeDraft saves a YAML-mode draft
  await expect(page.locator('#yaml-editor')).toHaveValue(/title: "?Open By Title/);
});

test('deleting a draft asks first', async ({ page }) => {
  await makeDraft(page, 'Doomed Draft');
  await page.locator('#btn-home').click();
  const item = draftRow(page, 'Doomed Draft');
  await item.locator('.draft-delete').click();
  await expect(item.locator('.draft-confirm')).toBeVisible();
  await item.locator('.draft-delete-no').click();
  await expect(item).toBeVisible();
  await item.locator('.draft-delete').click();
  await item.locator('.draft-delete-yes').click();
  await expect(draftRow(page, 'Doomed Draft')).toHaveCount(0);
});

test('deleting a draft keeps keyboard focus on a key of its row', async ({ page }) => {
  await makeDraft(page, 'Focus Keeper');
  await page.locator('#btn-home').click();
  const row = draftRow(page, 'Focus Keeper');
  await row.locator('.draft-delete').focus();
  await page.keyboard.press('Enter');
  await expect(row.locator('.draft-delete-no')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row.locator('.draft-delete')).toBeFocused();
});

// ---- drafts in the browser --------------------------------------------------------

test('drafts survive a reload', async ({ page }) => {
  await makeDraft(page, 'My Edited Title');
  await page.reload();
  // A reload returns to the open puzzle, not the start screen.
  await expect(page.locator('#yaml-editor')).toHaveValue(/title: "My Edited Title"/);
  // The title shown after a reload is the checked one; the export's file name carries it.
  await expectReady(page);
  await openExport(page);
  const { dl } = await download(page, '#export-yaml');
  expect(dl.suggestedFilename()).toMatch(/my-edited-title/i);
  await page.locator('#export-close').click();
  await page.locator('#btn-home').click();
  await expect(draftRow(page, 'My Edited Title')).toBeVisible();
});

test('leaving right after a reload keeps the draft\'s title in the list', async ({ page }) => {
  await makeDraft(page, 'Quick Leave');
  await page.reload();
  await page.locator('#btn-home').click();
  await expect(draftRow(page, 'Quick Leave')).toBeVisible();
});

test('a failed index write leaves the previous draft intact, not a half-saved one', async ({ page }) => {
  await makeDraft(page, 'First Title');
  const draftBody = () => page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('vp:studio:draft:'));
    return k ? localStorage.getItem(k) : null;
  });
  const before = await draftBody();
  expect(before).toContain('First Title');
  // Storage fills up between the draft body and the index.
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'vp:studio:drafts') throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, k, v);
    };
  });
  await setYamlText(page, (await yamlText(page)).replace(/^title:.*$/m, 'title: "Second Title"'));
  await expect(page.locator('#save-status')).toHaveClass(/failed/, { timeout: 5000 });
  expect(await draftBody()).toBe(before);
});

// ---- draft files -----------------------------------------------------------------

test('an unfinished puzzle saves a draft that reopens', async ({ page }) => {
  await unfinishedSpiralInExport(page);
  await expect(page.locator('#export-page')).toBeDisabled();
  await expect(page.locator('#export-page-note')).toContainText('Finish the puzzle first');
  await expect(page.locator('#export-theme')).toBeDisabled();
  await expect(page.locator('#export-theme-reason')).toHaveCount(0);
  await expect(page.locator('.export-hide')).toBeHidden();
  const { dl } = await download(page, '#export-yaml');
  expect(dl.suggestedFilename()).toMatch(/\.json$/);
  const file = test.info().outputPath('draft.json');
  await dl.saveAs(file);
  await page.locator('#export-close').click();
  await page.goto('/');
  await page.setInputFiles('#open-input', file);
  await expect(page.locator('#board')).toBeVisible();
  for (const [i, ch] of ['A', 'B', 'C'].entries()) {
    await expect(page.locator(`.board-letter[data-index="${i}"]`)).toHaveText(ch);
  }
});

test('opening a draft file does not overwrite the draft it was saved from', async ({ page }) => {
  await unfinishedSpiralInExport(page);
  const { dl } = await download(page, '#export-yaml');
  const saved = test.info().outputPath('old.json');
  await dl.saveAs(saved);
  await page.locator('#export-close').click();
  await page.locator('#board-input').focus();
  await page.keyboard.type('D');
  await expect(page.locator('.board-letter[data-index="3"]')).toHaveText('D');
  await page.locator('#btn-home').click();
  await expect(page.locator('.draft-item')).toHaveCount(1);
  await page.setInputFiles('#open-input', saved);
  await expect(page.locator('.board-letter[data-index="2"]')).toHaveText('C');
  await expect(page.locator('.board-letter[data-index="3"]')).toHaveCount(0);
  await page.locator('#btn-home').click();
  await expect(page.locator('.draft-item')).toHaveCount(2);
});
