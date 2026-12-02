'use strict';

// Browser-engine behavior specific to Spiral: Tab within a direction, the
// engine-computed per-puzzle font sizes, and the menu button's place in the active-clue
// bar. What Spiral shares with the other engines is in e2e/shared.spec.js.

const { test, expect } = require('@playwright/test');
const path = require('path');
const os   = require('os');
const fs   = require('fs');
const { buildPuzzleFile } = require('../test/helpers');
const { buildVariant } = require('./helpers');
const { geometryFor, sizesFor } = require('../spiral/src/layout.mjs');
const { VALID_THEMES } = require('../shared/build/themeRegistry');

const FIX = path.join(__dirname, '..', 'spiral', 'test', 'fixtures');

let htmlPath, tmpDir;

test.beforeAll(() => {
  tmpDir     = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-e2e-'));
  htmlPath   = path.join(tmpDir, 'puzzle.html');
  buildPuzzleFile(path.join(FIX, 'test-78.yaml'),         htmlPath);
});

test.afterAll(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

// The active clue carries its direction and entry index in data attributes, so
// Tab navigation can be asserted at the contract level (which entry is active)
// without recomputing cell geometry.
async function activeClue(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.clue-item.active-clue');
    return el ? { dir: el.dataset.direction, idx: Number(el.dataset.entryIndex) } : null;
  });
}

async function ready(page) {
  await expect(page.locator('.cell').first()).toBeVisible();
  await page.evaluate(() => document.getElementById('hidden-input').focus());
}

test('Tab cycles entries within a direction (wrapping, Shift+Tab reverses) and never switches direction', async ({ page }) => {
  await page.goto('file://' + htmlPath);
  await ready(page);
  const inwardCount = await page.evaluate(() => window.PUZZLE_DATA.inward.length);

  // Starts inward on entry 0.
  expect(await activeClue(page)).toEqual({ dir: 'inward', idx: 0 });

  // Tab visits every inward entry in order and wraps — direction stays inward.
  for (let i = 1; i <= inwardCount; i++) {
    await page.keyboard.press('Tab');
    expect(await activeClue(page)).toEqual({ dir: 'inward', idx: i % inwardCount });
  }

  // Shift+Tab steps back from entry 0 to the last inward entry.
  await page.keyboard.press('Shift+Tab');
  expect(await activeClue(page)).toEqual({ dir: 'inward', idx: inwardCount - 1 });

  // Period toggles direction; Tab then cycles outward entries (still no cross-direction
  // jump).
  await page.keyboard.press('.');
  const outwardCount = await page.evaluate(() => window.PUZZLE_DATA.outward.length);
  const before = await activeClue(page);
  expect(before.dir).toBe('outward');
  await page.keyboard.press('Tab');
  expect(await activeClue(page)).toEqual({ dir: 'outward', idx: (before.idx + 1) % outwardCount });
});

// The engine sizes letters and numbers per puzzle (sizesFor: ∝ 1/N_TURNS). A rule in any
// theme that set them instead would freeze that scaling, so in every theme the letter
// and number take the puzzle's own sizes.
for (const theme of VALID_THEMES) {
  test(`in the ${theme} theme, letters and numbers take the puzzle's own sizes`, async ({ page }) => {
    const html = buildVariant(path.join(FIX, 'test-78.yaml'), p => { p.theme = theme; }, `theme-${theme}`, tmpDir);
    await page.goto('file://' + html);
    await ready(page);

    const totalCells = await page.evaluate(() => window.PUZZLE_DATA.inward.reduce((sum, e) => sum + e.length, 0));
    const { letterSize, numSize } = sizesFor(geometryFor(totalCells));
    const fontSize = id => page.locator(id).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(await fontSize('#letter-1')).toBeCloseTo(letterSize, 2);
    expect(await fontSize('#cellnum-1')).toBeCloseTo(numSize, 2);
  });
}

// The bar and #menu-btn's place in it are shared CSS (shared/base.css,
// theme-components.css), so one tool covers it.
test('the menu button sits within the active-clue bar, vertically centered against its height', async ({ page }) => {
  await page.goto('file://' + htmlPath);
  await ready(page);

  const [btn, bar] = await Promise.all([
    page.locator('#menu-btn').boundingBox(),
    page.locator('#active-clue-bar').boundingBox(),
  ]);
  // Inside the bar's own band, so it costs a narrow window no row of its own.
  expect(btn.y).toBeGreaterThanOrEqual(bar.y);
  expect(btn.y + btn.height).toBeLessThanOrEqual(bar.y + bar.height);
  expect(btn.y - bar.y).toBeCloseTo((bar.y + bar.height) - (btn.y + btn.height), 1); // centered
});

