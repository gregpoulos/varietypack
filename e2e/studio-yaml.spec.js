'use strict';

// YAML mode, the problems the diagnostics loop reports, and the Test-solve preview.
const { placeholderClue } = require('../studio/src/model/placeholderClues');
const {
  test, expect, openExample, chooseExample, openFile, newPuzzle, showPhase, expectPhase, expectReady,
  editAsYaml, openExampleAsYaml, yamlText, setYamlText, download, draftIndex,
} = require('./studio-helpers');

// ---- Edit as YAML ----------------------------------------------------------------

test('Edit as YAML is disabled while the puzzle is incomplete, and says why when clicked', async ({ page }) => {
  await newPuzzle(page, 'spiral', { cells: 40 });
  // aria-disabled, not disabled: a disabled button shows no tooltip in Firefox.
  const yamlBtn = page.locator('#btn-edit-yaml');
  await expect(yamlBtn).toHaveAttribute('aria-disabled', 'true');
  await expect(yamlBtn).not.toHaveAttribute('disabled');
  await expect(yamlBtn).toHaveAttribute('title', /resolve.*problems.*YAML/i);
  await yamlBtn.click({ force: true });   // Playwright treats aria-disabled as not enabled
  await expect(page.locator('#board')).toBeVisible();
  await expectPhase(page, 'board');
  await expect(page.locator('#message')).toContainText(/resolve.*problems.*YAML/i);
});

test('YAML mode shows YAML › Test-solve', async ({ page }) => {
  await openExample(page);
  await editAsYaml(page);
  await expect(page.locator('#phase-steps [data-view="board"]')).toHaveText('YAML');
  await expect(page.locator('#phase-steps [data-view="clues"]')).toHaveCount(0);
});

test('Edit as YAML and Back to the editor share one slot, and YAML mode has no kind name', async ({ page }) => {
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await openExample(page);
    const toolbarH = () => page.evaluate(() => document.querySelector('#toolbar').getBoundingClientRect().height);
    const boxOf = (sel) => page.locator(sel).boundingBox();
    const editBox = await boxOf('#btn-edit-yaml');
    const hBefore = await toolbarH();
    await editAsYaml(page);
    await expect(page.locator('#btn-edit-yaml')).toHaveCount(0);
    const back = page.locator('#btn-back-to-editor');
    await expect(back).toBeVisible();
    await expect(back).toHaveClass('btn');
    await expect(page.locator('#toolbar #btn-back-to-editor')).toHaveCount(1);
    await expect(page.locator('#doc-title')).toHaveCount(0);
    await expect(page.locator('#doc-meta')).toHaveCount(0);
    await expect(page.locator('#btn-export')).toBeVisible();
    // Same slot: the button before Export, and the toolbar gains no row.
    const backBox = await boxOf('#btn-back-to-editor');
    const exportBox = await boxOf('#btn-export');
    expect(backBox.x + backBox.width).toBeLessThanOrEqual(exportBox.x + 1);
    if (width === 1280) expect(Math.abs(backBox.y - editBox.y)).toBeLessThanOrEqual(2);
    expect(await toolbarH()).toBeLessThanOrEqual(hBefore + 1);
    await back.click();
    await expect(page.locator('#board')).toBeVisible();
    await expect(page.locator('#btn-edit-yaml')).toBeVisible();
  }
});

// ---- the problems chip -------------------------------------------------------------

test('Edit as YAML: the problems chip settles on the real state, not Checking…', async ({ page }) => {
  await openExample(page);
  await expectReady(page);
  await editAsYaml(page);
  await expectReady(page);
  const original = await yamlText(page);
  await setYamlText(page, 'kind: spiral\n');
  await expect(page.locator('#problems-chip')).toContainText(/problem|error/i);
  // And back: the (restored) text is checked again.
  await setYamlText(page, original);
  await expectReady(page);
  await page.locator('#btn-back-to-editor').click();
  await expect(page.locator('#board')).toBeVisible();
  await expectReady(page);
});

test('two drafts with identical text: switching between them by address settles the chip', async ({ page }) => {
  await openExample(page);
  await expect.poll(async () => (await draftIndex(page)).length).toBe(1);   // autosaved
  const first = await page.evaluate(() => location.hash);
  await page.locator('#btn-home').click();
  await chooseExample(page);
  await expectReady(page);
  await expect.poll(async () => (await draftIndex(page)).length).toBe(2);
  await page.evaluate((h) => { location.hash = h; }, first);
  await expect(page.locator('#board')).toBeVisible();
  await expectReady(page);
});

test('a YAML error shows in the problems list and leaves the preview marked stale', async ({ page }) => {
  await openExampleAsYaml(page);
  await setYamlText(page, (await yamlText(page)) + '\nfoo: [unclosed');
  await expect(page.locator('#problems-chip')).toHaveText('YAML error');
  await page.locator('#problems-chip').click();
  await expect(page.locator('#diagnostics .diag-parse')).toBeVisible();
  await showPhase(page, 'test');
  await expect(page.locator('#preview-stale')).toBeVisible();
  await expect(page.frameLocator('#preview').locator('.cell').first()).toBeVisible();
});

// ---- Test-solve ----------------------------------------------------------------------

test('switching views keeps a test-solve in progress', async ({ page }) => {
  await openExampleAsYaml(page);
  await showPhase(page, 'test');
  const frame = page.frameLocator('#preview');
  await expect(frame.locator('.cell').first()).toBeVisible();
  await frame.locator('#hidden-input').fill('A');
  await expect(frame.locator('#letter-1')).toHaveText('A');
  await showPhase(page, 'board');
  await showPhase(page, 'test');
  await expect(frame.locator('#letter-1')).toHaveText('A');
});

test('the preview reports a solve', async ({ page }) => {
  await openFile(page, 'snake-charmer/test/fixtures/circle-8.yaml');
  await editAsYaml(page);     // a Snake Charmer file opens in its editor; this test drives the page
  await expectReady(page);
  await showPhase(page, 'test');
  await expect(page.frameLocator('#preview').locator('.cell').first()).toBeVisible();
  const frame = page.frames().find(f => f.url() === 'about:srcdoc');
  const letters = await frame.evaluate(() => window.PUZZLE_DATA.letters.filter(l => l !== null));
  for (const l of letters) await frame.locator('#hidden-input').fill(l.toUpperCase());
  await expect(page.locator('#preview-solved')).toBeVisible();
});

test('the test-solve theme picker restyles the preview and survives a reload', async ({ page }) => {
  await openExample(page);
  await showPhase(page, 'test');
  // Re-resolved on every assertion: the preview frame is replaced when the page rebuilds.
  const body = () => page.frameLocator('#preview').locator('body');
  await expect(page.frameLocator('#preview').locator('.cell').first()).toBeVisible();
  await expect(body()).not.toHaveCSS('font-family', /Outfit/);
  await page.locator('#opt-theme').selectOption('skeleton');
  // Skeleton's body font is Outfit; broadsheet's is not.
  await expect(body()).toHaveCSS('font-family', /Outfit/);
  await page.waitForFunction(() => Object.entries(localStorage)
    .some(([k, v]) => k.startsWith('vp:studio:draft:') && JSON.parse(v).doc.options.previewTheme === 'skeleton'));
  await page.reload();
  await showPhase(page, 'test');
  await expect(page.locator('#opt-theme')).toHaveValue('skeleton');
});

test('a draft saved before the theme picker reads its preview theme from the file', async ({ page }) => {
  await openExampleAsYaml(page);
  await setYamlText(page, 'theme: skeleton\n' + (await yamlText(page)));
  await page.waitForFunction(() => Object.entries(localStorage)
    .some(([k, v]) => k.startsWith('vp:studio:draft:') && /theme: skeleton/.test(JSON.parse(v).doc.yaml)));
  // An older draft has no previewTheme option at all.
  await page.evaluate(() => {
    for (const [k, v] of Object.entries(localStorage)) {
      if (!k.startsWith('vp:studio:draft:')) continue;
      const rec = JSON.parse(v);
      delete rec.doc.options.previewTheme;
      localStorage.setItem(k, JSON.stringify(rec));
    }
  });
  await page.reload();
  await showPhase(page, 'test');
  await expect(page.locator('#opt-theme')).toHaveValue('skeleton');
  await expect(page.frameLocator('#preview').locator('body')).toHaveCSS('font-family', /Outfit/);
});

// One kind: past each kind's mapEntries (unit-tested per kind), the preview is shared
// code.
test('an unclued entry shows placeholder text in Test-solve only', async ({ page }) => {
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  await page.locator('.clue-input').first().fill('');
  await expect(page.locator('#problems-chip')).toContainText('problem');
  await showPhase(page, 'test');
  await expect(page.locator('#preview-placeholders')).toBeVisible();
  await expect(page.locator('#preview-stale')).toHaveCount(0);
  await expect(page.frameLocator('#preview').locator('body')).toContainText(placeholderClue(0));
  // Nothing reached the document: Export offers the draft, which has no placeholder.
  await page.locator('#btn-export').click();
  await expect(page.locator('#export-page')).toBeDisabled();
  const { text: draft } = await download(page, '#export-yaml');
  expect(draft).not.toContain(placeholderClue(0));
  await page.keyboard.press('Escape');
  // Real clues everywhere: no note.
  await showPhase(page, 'clues');
  await page.locator('#btn-fill-clues').click();
  await showPhase(page, 'test');
  await expect(page.locator('#preview-placeholders')).toBeHidden();
});
