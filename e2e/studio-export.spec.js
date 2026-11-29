'use strict';

// The Export panel, and the build-only screen an answers-hidden file opens in.
const fs   = require('fs');
const yaml = require('js-yaml');
const {
  test, expect, repoFile, openStudio, openExample, showPhase, expectReady, editAsYaml, openExampleAsYaml,
  yamlText, setYamlText, openExport, download,
} = require('./studio-helpers');

const CHECK_DELAY_MS = 300;   // the diagnostics debounce in studio/src/ui/App.jsx
const MUDDLED = 'spiral/test/fixtures/test-78.muddled.yaml';

async function openMuddled(page) {
  await openStudio(page);
  await page.setInputFiles('#open-input', repoFile(MUDDLED));
  await expect(page.locator('#muddled-panel')).toBeVisible();
}

test('yaml export works while the puzzle has problems; the page and Hide answers do not', async ({ page }) => {
  await openExampleAsYaml(page);
  await setYamlText(page, (await yamlText(page)).replace(/^kind: .*$/m, 'kind: nope'));
  await expect(page.locator('#problems-chip')).toContainText('problem');
  const typed = await yamlText(page);
  await openExport(page);
  await expect(page.locator('#export-page')).toBeDisabled();
  await expect(page.locator('.export-hide')).toBeHidden();
  await expect(page.locator('#export-yaml')).toBeEnabled();
  const { text } = await download(page, '#export-yaml');
  expect(text).toBe(typed);
});

test('a page with Hide answers on ships no answers; with it off it does', async ({ page }) => {
  await openExampleAsYaml(page);
  await openExport(page);
  await expect(page.locator('#export-answers [data-value="hidden"]')).toHaveAttribute('aria-pressed', 'false');
  const plain = await download(page, '#export-page');
  expect(plain.text).toMatch(/"letters":/);
  await page.locator('#export-answers [data-value="hidden"]').click();
  const hidden = await download(page, '#export-page');
  expect(hidden.text).toContain('"hashed": true');
  expect(hidden.text).not.toMatch(/"letters":/);
});

test('the font choice appears only for a theme with its own font', async ({ page }) => {
  await openExampleAsYaml(page);
  await openExport(page);
  await expect(page.locator('#export-font')).toHaveCount(0);
  await page.locator('#export-theme').selectOption('skeleton');
  await expect(page.locator('#export-font')).toBeVisible();
  await page.locator('#export-font [data-value="link"]').click();
  const { text } = await download(page, '#export-page');
  expect(text).toContain('fonts.googleapis.com');
});

test('export starts from the preview theme each time it opens, and the yaml carries the export theme', async ({ page }) => {
  await openExample(page);
  await showPhase(page, 'test');
  await page.locator('#opt-theme').selectOption('skeleton');
  await openExport(page);
  await expect(page.locator('#export-theme')).toHaveValue('skeleton');
  await page.locator('#export-theme').selectOption('swiss');   // not the default, which the yaml leaves out
  const { text } = await download(page, '#export-yaml');
  expect(yaml.load(text).theme).toBe('swiss');
  await page.locator('#export-close').click();
  await openExport(page);
  await expect(page.locator('#export-theme')).toHaveValue('skeleton');
  await page.locator('#export-close').click();
  await expect(page.locator('#opt-theme')).toHaveValue('skeleton');
});

test('export opened while a check is pending: page and Hide answers wait, yaml saves, checkmark kept', async ({ page }) => {
  await page.clock.install();
  await openExample(page);
  await showPhase(page, 'test');
  await page.locator('#opt-hashed').check();
  await editAsYaml(page);
  await expectReady(page);
  // Freeze time so the edit's check cannot land: the puzzle stays valid, only pending.
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const edited = (await yamlText(page)).replace(/^title:.*$/m, 'title: "Pending Title"');
  await setYamlText(page, edited);
  // Preact runs effects (the check's timer, the dialog's showModal) on animation frames,
  // which the paused clock holds back; a short run lets them through, well inside the
  // debounce.
  await page.clock.runFor(50);
  await page.locator('#btn-export').click();
  await page.clock.runFor(50);
  await expect(page.locator('#export-panel')).toBeVisible();
  await expect(page.locator('#export-page')).toBeDisabled();
  await expect(page.locator('.export-hide')).toBeVisible();
  await expect(page.locator('#export-answers [data-value="hidden"]')).toBeDisabled();
  await expect(page.locator('#export-answers [data-value="hidden"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#export-answers-note')).not.toContainText('already has its answers hidden');
  await expect(page.locator('#export-theme')).toBeEnabled();
  // The yaml button saves the text as typed; the download needs no clock tick.
  const { text } = await download(page, '#export-yaml');
  expect(text).toBe(edited);
  // The check lands: both come back and the checkmark was kept.
  await page.clock.runFor(CHECK_DELAY_MS + 50);
  await expect(page.locator('#export-page')).toBeEnabled();
  await expect(page.locator('#export-answers [data-value="hidden"]')).toBeEnabled();
  await expect(page.locator('#export-answers [data-value="hidden"]')).toHaveAttribute('aria-pressed', 'true');
});

test('export while the YAML does not parse: theme locked with a reason before and after the check, yaml saves as typed', async ({ page }) => {
  await page.clock.install();
  await openExampleAsYaml(page);
  // Opened while the check is pending, with the clock held as in 'export opened while a
  // check is pending'.
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const broken = 'kind: [\n';
  await setYamlText(page, broken);
  await page.clock.runFor(50);
  await page.locator('#btn-export').click();
  await page.clock.runFor(50);
  await expect(page.locator('#export-panel')).toBeVisible();
  await expect(page.locator('#export-theme')).toBeDisabled();
  await expect(page.locator('#export-theme-reason')).toContainText('doesn’t parse');
  // The check lands: still locked, and the yaml saves as typed.
  await page.clock.runFor(CHECK_DELAY_MS + 50);
  await expect(page.locator('#problems-chip')).toHaveText('YAML error');
  await expect(page.locator('#export-theme')).toBeDisabled();
  await expect(page.locator('#export-theme-reason')).toContainText('doesn’t parse');
  await expect(page.locator('#export-yaml-note')).toContainText('Saved as it stands, problems included.');
  const { text } = await download(page, '#export-yaml');
  expect(text).toBe(broken);
});

test('a YAML-mode file exports its text verbatim, comments included, and reopens', async ({ page }) => {
  await openExample(page);
  await editAsYaml(page);
  await setYamlText(page, '# keep me\n' + (await yamlText(page)));
  await expectReady(page);
  const typed = await yamlText(page);
  await openExport(page);
  const { dl, text } = await download(page, '#export-yaml');
  expect(text).toBe(typed);
  const saved = test.info().outputPath(dl.suggestedFilename());
  await dl.saveAs(saved);
  await page.locator('#export-close').click();
  await page.locator('#btn-home').click();
  await page.setInputFiles('#open-input', saved);
  // A Spiral file reopens in its structured editor, which does not keep comments.
  await expect(page.locator('#board')).toBeVisible();
});

test('opening Export causes no horizontal page scroll at 1280x800', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page);
  await openExport(page);
  await page.locator('#export-theme').selectOption('skeleton');
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(fits).toBe(true);
});

// ---- answers-hidden files ----------------------------------------------------------

test('an answers-hidden file opens in build-only mode, and says so, never "muddled"', async ({ page }) => {
  await openMuddled(page);
  await expect(page.locator('#preview')).toBeVisible();
  await expect(page.locator('#phase-steps')).toHaveCount(0);
  await expect(page.locator('#doc-meta')).toContainText('Answers hidden');
  await expect(page.locator('#studio')).not.toHaveText(/muddl/i);
  await expect(page.locator('#muddled-panel')).not.toHaveAttribute('aria-label', /muddl/i);
  await openExport(page);
  await expect(page.locator('#export-answers [data-value="hidden"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#export-answers [data-value="hidden"]')).toBeDisabled();
  await expect(page.locator('#export-page')).toBeEnabled();
  // Only the download's `.muddled.yaml` suffix may say it: the file-type name from
  // exportFileName (filenames.js), matching the CLI's muddle output.
  const text = (await page.locator('#studio').innerText()).replaceAll('.muddled.yaml', '');
  expect(text).not.toMatch(/muddl/i);
});

test('an answers-hidden file\'s theme can be changed and exported', async ({ page }) => {
  const original = yaml.load(fs.readFileSync(repoFile(MUDDLED), 'utf8'));
  await openMuddled(page);
  await openExport(page);
  await page.locator('#export-theme').selectOption('skeleton');
  await expect(page.locator('#export-yaml')).toBeEnabled();
  const out = yaml.load((await download(page, '#export-yaml')).text);
  expect(out.theme).toBe('skeleton');
  expect(out.boardHash).toBe(original.boardHash);
});
