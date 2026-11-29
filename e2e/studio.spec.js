'use strict';

// The studio's structured editors: what every editor does, and the chrome they share.
// A test loops over the kinds, over the EDITORS table, where each editor implements the
// behavior or wires it with arguments of its own, titled `[<kind>]` so `npm run
// test:e2e:tool` picks up each kind's share; a test of shared code alone runs on one kind
// (docs/TESTING.md → "An e2e loop over tools follows the code"). What one editor alone
// does is in studio-<kind>.spec.js, and the other screens have specs of their own
// (studio-drafts, -export, -history and -yaml).
const fs   = require('fs');
const yaml = require('js-yaml');
const { placeholderClue } = require('../studio/src/model/placeholderClues');
const {
  test, expect, KINDS, repoFile, openStudio, chooseExample, openExample, openFile, newPuzzle, showPhase, expectPhase,
  caretMarks, openGrid, expectTabLeavesClues, afterEffects, draftSaved,
} = require('./studio-helpers');

// Per kind, what the loops below need, as shared.spec.js's TOOLS is per tool:
//   cell      a cell of the example inside an entry (not its first cell), on a crossing entry
//   entries   how many entries the example's YAML has
//   newSize   a small new puzzle's size fields
//   largest   the largest board among examples/ and the kind's test/fixtures/ (by cell
//             count; a Crushword's by grid area), and a cell of it to click
//   cellMenu  what its Cell… menu offers. Crushword has no rebus mode, since a cell holds
//             several letters natively; Insert and Delete cell belong to the two kinds
//             whose cell count is edited here, and only in the Board phase.
//   grid      whether it has puzzle settings behind Grid…
const EDITORS = {
  spiral: {
    cell: '.sp-cell[data-index="6"]',
    entries: p => p.inward.length + p.outward.length,
    newSize: { cells: 40 },
    largest: { file: 'spiral/test/fixtures/test-122.yaml', cell: '.sp-cell[data-index="60"]' },
    cellMenu: ['btn-circle', 'btn-rebus', 'btn-insert-before', 'btn-insert-after', 'btn-delete-cell'],
    grid: false,
  },
  'snake-charmer': {
    cell: '.rc[data-k="1"]',
    entries: p => p.entries.length,
    newSize: { cells: 16 },
    largest: { file: 'snake-charmer/test/fixtures/double-turn-96.yaml', cell: '.rc[data-k="20"]' },
    cellMenu: ['btn-circle', 'btn-rebus', 'btn-insert-before', 'btn-insert-after', 'btn-delete-cell'],
    grid: false,
  },
  'marching-bands': {
    cell: 'rect.grid-cell[data-r="0"][data-c="3"]',
    entries: p => [...p.rows, ...p.bands].reduce((n, g) => n + g.entries.length, 0),
    newSize: { size: 5 },
    largest: { file: 'marching-bands/test/fixtures/mb-17.yaml', cell: 'rect.grid-cell[data-r="3"][data-c="3"]' },
    cellMenu: ['btn-circle', 'btn-rebus'],
    grid: true,
  },
  crushword: {
    cell: 'rect.grid-cell[data-r="0"][data-c="2"]',
    entries: p => Object.keys(p.across).length + Object.keys(p.down).length,
    newSize: { rows: 5, cols: 5 },
    largest: { file: 'examples/crushword.yaml', cell: 'rect.grid-cell[data-r="1"][data-c="1"]' },
    cellMenu: ['btn-circle', 'btn-block'],
    grid: true,
  },
};

test('the studio page loads without errors', async ({ page }) => {
  const problems = [];
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  await page.goto('/');
  await expect(page.locator('#app')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the embedded legend font is available', async ({ page }) => {
  await openStudio(page);
  // load() resolves with the faces it matched, so an empty list means there's no Jost
  // face at all. check() would return true in that case too.
  const faces = await page.evaluate(async () =>
    (await document.fonts.load('500 12px Jost')).map(f => ({ family: f.family.replace(/["']/g, ''), status: f.status })));
  expect(faces).toEqual([{ family: 'Jost', status: 'loaded' }]);
});

// ---- every editor ------------------------------------------------------------

for (const kind of KINDS) {
  const { cell, entries, newSize, largest, cellMenu, grid } = EDITORS[kind];

  test(`[${kind}] the example opens with no notice and the board focused, so arrow keys work with no click`, async ({ page }) => {
    await openExample(page, kind);
    await expect(page.locator('#message')).toHaveCount(0);
    await expectPhase(page, 'board');
    await expect(page.locator('#board-input')).toBeFocused();
    const before = await caretMarks(page);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => caretMarks(page)).not.toBe(before);
  });

  test(`[${kind}] the Board phase lists and counts every entry, and a cell marks its entry and the crossing one`, async ({ page }) => {
    await openExample(page, kind);
    const n = entries(yaml.load(fs.readFileSync(repoFile(`examples/${kind}.yaml`), 'utf8')));
    await expect(page.locator('#word-list .word-row')).toHaveCount(n);
    // The checks count them too, in one meter or one per direction ("13 entries inward",
    // "26 row entries").
    const counted = await page.locator('#checks [id^="meter-"]').evaluateAll(meters => meters
      .map(m => /(\d+) (?:\w+ )?entries/.exec(m.textContent)).reduce((sum, hit) => sum + (hit ? Number(hit[1]) : 0), 0));
    expect(counted).toBe(n);
    await page.locator(cell).click();
    await expect(page.locator('.word-row.on')).toHaveCount(1);
    await expect(page.locator('.word-row.crossing')).toHaveCount(1);
  });

  test(`[${kind}] clicking the caret's cell again switches direction`, async ({ page }) => {
    await openExample(page, kind);
    const pressed = () => page.locator('#cut-toggle [aria-pressed="true"]').getAttribute('data-cut');
    await page.locator(cell).click();
    const first = await pressed();
    await page.locator(cell).click();
    await expect.poll(pressed).not.toBe(first);
  });

  test(`[${kind}] Tab past the last entry and Shift+Tab before the first leave the board`, async ({ page }) => {
    await openExample(page, kind);
    await expect(page.locator('#board-input')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#board-input'), 'Shift+Tab from the first entry').not.toBeFocused();
    await page.locator('#board-input').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('#board-input'), 'one Tab moves within the board').toBeFocused();
    let left = false;
    for (let i = 0; i < 80 && !left; i++) {
      await page.keyboard.press('Tab');
      left = await page.evaluate(() => document.activeElement.id !== 'board-input');
    }
    expect(left, 'Tab leaves after the last entry').toBe(true);
  });

  test(`[${kind}] Tab walks clue to clue and the board follows; Shift+Tab reaches the display-text control`, async ({ page, browserName }) => {
    await openExample(page, kind);
    await showPhase(page, 'clues');
    const inputs = page.locator('.clue-row .clue-input');
    await inputs.nth(0).focus();
    await page.keyboard.press('Tab');
    await expect(inputs.nth(1)).toBeFocused();
    await expect(page.locator('.clue-row.on .clue-input')).toBeFocused();   // the caret followed
    await page.keyboard.press('Shift+Tab');
    // WebKit on macOS skips buttons when Tabbing (a system setting), so the closed
    // "+ display text" is no stop there; WebKit on Linux stops on it.
    if (!(browserName === 'webkit' && process.platform === 'darwin')) {
      await expect(page.locator('.clue-row.on [data-display-text]')).toBeFocused();
      await page.keyboard.press('Shift+Tab');
    }
    await expect(inputs.nth(0)).toBeFocused();
    // The last clue's Tab leaves the list: no wrap, no trap.
    await expectTabLeavesClues(page, inputs.last());
  });

  test(`[${kind}] focusing the clue of the caret's entry leaves the caret, and another entry's clue moves it there`, async ({ page }) => {
    await openExample(page, kind);
    await page.locator(cell).click();   // inside its entry, so a move to the entry's start would show
    await showPhase(page, 'clues');
    const before = await caretMarks(page);
    await page.locator('.clue-row.on .clue-input').focus();
    await afterEffects(page);
    expect(await caretMarks(page)).toBe(before);
    // Another entry's clue moves the caret there, and the keys stay in the clue field.
    await page.locator('.clue-row:not(.on):not(.crossing) .clue-input').first().focus();
    await expect(page.locator('.clue-row.on .clue-input')).toBeFocused();
    await expect.poll(() => caretMarks(page)).not.toBe(before);
    await expect(page.locator('#board-input')).not.toBeFocused();
  });

  // Each kind's completeness lists its missing clues in the order of its clue fields, so
  // the k-th missing-clue problem must focus the k-th field.
  test(`[${kind}] a missing-clue problem opens Clues with that clue focused`, async ({ page }) => {
    await newPuzzle(page, kind, newSize);
    const jump = async (pick) => {
      await page.locator('#problems-chip').click();
      await pick(page.locator('#diagnostics .diag-jump', { hasText: /has no clue/ })).click();
      await expectPhase(page, 'clues');
      await expect(pick(page.locator('.clue-input'))).toBeFocused();
      await expect(page.locator('.clue-row.on .clue-input')).toBeFocused();
    };
    await jump(list => list.last());   // away from the caret
    await jump(list => list.first());
  });

  // Each editor passes its own fillClues.
  test(`[${kind}] Fill empty clues fills only the empty ones, as one undo step`, async ({ page }) => {
    await openExample(page, kind);
    await showPhase(page, 'clues');
    const inputs = page.locator('.clue-input');
    await expect(page.locator('#btn-fill-clues')).toBeDisabled();
    const kept = await inputs.nth(1).inputValue();
    await inputs.first().fill('');
    await expect(page.locator('#btn-fill-clues')).toBeEnabled();
    await page.locator('#btn-fill-clues').click();
    await expect(inputs.first()).toHaveValue(placeholderClue(0));
    await expect(inputs.nth(1)).toHaveValue(kept);
    await expect(page.locator('#btn-fill-clues')).toBeDisabled();
    await page.locator('#btn-undo').click();
    await expect(inputs.first()).toHaveValue('');
    await expect(inputs.nth(1)).toHaveValue(kept);
    await expect(page.locator('#btn-fill-clues')).toBeEnabled();
  });

  test(`[${kind}] the Cell… menu lists its cell actions`, async ({ page }) => {
    await openExample(page, kind);
    await page.locator('#btn-cell').click();
    await expect(page.locator('#cell-menu [role^="menuitem"]')).toHaveCount(cellMenu.length);
    for (const id of cellMenu) await expect(page.locator(`#cell-menu #${id}`)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#cell-menu')).toHaveCount(0);
  });

  test(`[${kind}] at 1280×800 the largest board and the selected clue are both on screen`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openFile(page, largest.file);
    await page.locator(largest.cell).click();
    const inside = (box) => box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280 && box.y + box.height <= 800;
    const fits = () => page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight);
    // The Board phase: the board fits at a usable size, and neither the page nor the edit
    // pane scrolls.
    const board = await page.locator('#board').boundingBox();
    expect(inside(board)).toBe(true);
    expect(board.height).toBeGreaterThan(300);
    expect(await fits()).toBe(true);
    expect(await page.locator('#edit-view').evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    // The Clues phase: the selected clue is on screen too. Its row scrolls into view in
    // the clue column after paint, so poll.
    await showPhase(page, 'clues');
    await expect(page.locator('.clue-row.on .clue-input')).toBeVisible();
    await expect.poll(async () => inside(await page.locator('.clue-row.on .clue-input').boundingBox())).toBe(true);
    expect(inside(await page.locator('#board').boundingBox())).toBe(true);
    expect(await fits()).toBe(true);
  });

  if (grid) test(`[${kind}] the Grid popover, its resize form open, stays inside the window at 1280×800`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openExample(page, kind);
    await openGrid(page);
    await page.locator('#puzzle-settings #btn-resize').click();
    await expect(page.locator('#resize-form')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const box = await page.locator('#grid-settings').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
  });
}

// ---- focus ----------------------------------------------------------------------

test('reloading into the board phase focuses the board; the Clues phase does not', async ({ page }) => {
  await openExample(page, 'crushword');
  await showPhase(page, 'clues');
  await showPhase(page, 'board');
  await draftSaved(page);
  await page.reload();
  await expectPhase(page, 'board');
  await expect(page.locator('#board-input')).toBeFocused();
  await showPhase(page, 'clues');
  await draftSaved(page);
  await page.reload();
  await expectPhase(page, 'clues');
  // The shell focuses the board in a mount effect; let it run first.
  await afterEffects(page);
  await expect(page.locator('#board-input')).not.toBeFocused();
});

// ---- popovers and the Cell… menu ---------------------------------------------------

test('opening one editor popover closes another', async ({ page }) => {
  await openExample(page);
  await page.locator('#btn-cell').click();
  await expect(page.locator('#cell-menu')).toBeVisible();
  await page.locator('#btn-keys').click();
  await expect(page.locator('#keys')).toBeVisible();
  await expect(page.locator('#cell-menu')).toHaveCount(0);
  await page.locator('#btn-cell').click();
  await expect(page.locator('#cell-menu')).toBeVisible();
  await expect(page.locator('#keys')).toHaveCount(0);
  await page.locator('#btn-home').click();
  await chooseExample(page, 'crushword');
  await page.locator('#btn-grid').click();
  await expect(page.locator('#grid-settings')).toBeVisible();
  await page.locator('#btn-keys').click();
  await expect(page.locator('#keys')).toBeVisible();
  await expect(page.locator('#grid-settings')).toHaveCount(0);
  await page.locator('#btn-grid').click();
  await expect(page.locator('#grid-settings')).toBeVisible();
  await expect(page.locator('#keys')).toHaveCount(0);
});

// By keyboard, the focus moving to another popover's button is the "outside", as there
// is no press to close the first one.
test('opening one editor popover by keyboard closes another', async ({ page }) => {
  await openExample(page);
  await page.locator('#btn-cell').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cell-menu')).toBeVisible();
  await page.locator('#btn-keys').focus();
  await expect(page.locator('#cell-menu')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('#keys')).toBeVisible();
});

test('an editor popover closes when the phase changes', async ({ page }) => {
  await openExample(page);
  await page.locator('#btn-keys').click();
  await expect(page.locator('#keys')).toBeVisible();
  await showPhase(page, 'clues');
  await expect(page.locator('#keys')).toHaveCount(0);
});

test('Grid… sits in the Board toolbar only, for kinds with settings', async ({ page }) => {
  await openExample(page, 'crushword');
  await expect(page.locator('#btn-grid')).toBeVisible();
  await showPhase(page, 'clues');
  await expect(page.locator('#btn-grid')).toHaveCount(0);
  await page.locator('#btn-home').click();
  await chooseExample(page, 'spiral');
  await expect(page.locator('#btn-grid')).toHaveCount(0);
});

test('the Cell… menu circles a cell, enters rebus mode, and hands focus back to the board', async ({ page }) => {
  await openExample(page, 'spiral');
  await page.locator('#btn-cell').click();
  const was = await page.locator('#cell-menu #btn-circle').getAttribute('aria-checked');
  await page.locator('#cell-menu #btn-circle').click();
  await expect(page.locator('#board-input')).toBeFocused();
  await page.locator('#btn-cell').click();
  await expect(page.locator('#cell-menu #btn-circle')).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true');
  await page.locator('#cell-menu #btn-rebus').click();
  await page.locator('#btn-cell').click();
  await expect(page.locator('#cell-menu #btn-rebus')).toHaveAttribute('aria-checked', 'true');
});

test('the Clues phase keeps a Cell… menu without the structural items', async ({ page }) => {
  await openExample(page, 'spiral');
  await showPhase(page, 'clues');
  await page.locator('#btn-cell').click();
  await expect(page.locator('#cell-menu #btn-circle')).toBeVisible();
  await expect(page.locator('#cell-menu #btn-insert-after')).toHaveCount(0);
});

// ---- latching keys and checks ------------------------------------------------------

test('a latching key toggles from anywhere on it and shows keyboard focus', async ({ page, browserName }) => {
  await openExample(page);
  await showPhase(page, 'test');
  const key = page.locator('label.latch-key').filter({ has: page.locator('#opt-phone') });
  const box = await key.boundingBox();
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);   // the key's far edge
  await expect(page.locator('#opt-phone')).toBeChecked();
  // WebKit doesn't treat a script focus as keyboard focus, and its Tab never reaches a
  // checkbox, so the ring can't be exercised there.
  if (browserName === 'webkit') {
    await page.locator('#opt-phone').focus();
  } else {
    await page.locator('#opt-hashed').focus();
    await page.keyboard.press('Tab');
  }
  await expect(page.locator('#opt-phone')).toBeFocused();
  if (browserName !== 'webkit') expect(await key.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
});

test('a locked latching key cannot be toggled', async ({ page }) => {
  await openStudio(page);
  await page.setInputFiles('#open-input', repoFile('spiral/test/fixtures/test-78.muddled.yaml'));
  const key = page.locator('label.latch-key').filter({ has: page.locator('#opt-hashed') });
  await key.click({ force: true });
  await expect(page.locator('#opt-hashed')).toBeChecked();
  await expect(page.locator('#opt-hashed')).toBeDisabled();
});

test('a direction latch presses one key and lights its LED', async ({ page }) => {
  await openExample(page);
  await page.locator('#cut-toggle [data-cut="outward"]').click();
  await expect(page.locator('#cut-toggle [data-cut="outward"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#cut-toggle [data-cut="inward"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#cut-toggle [data-cut="outward"] .led.ch2.lit')).toHaveCount(1);
});

test('a check shows its state as a mark, not only as an LED color', async ({ page }) => {
  await openExample(page, 'crushword');
  await expect(page.locator('#grid-check-sym .mark')).toHaveText('✓');
});

// ---- the side column and the Puzzle box ----------------------------------------------

test('the side column starts with the Puzzle box, the checks sit under the board, and long answers wrap', async ({ page }) => {
  await openExample(page, 'crushword');
  const side = page.locator('.phase-side-col');
  await expect(side.locator(':scope > *').first()).toHaveAttribute('id', 'puzzle-box');
  // The checks are outside the scrolling column, so a row reveal never scrolls them away.
  await expect(page.locator('.phase-board-col #checks')).toHaveCount(1);
  await expect(side.locator('#checks')).toHaveCount(0);
  const board = await page.locator('#board').boundingBox();
  expect((await page.locator('#checks').boundingBox()).y).toBeGreaterThan(board.y + board.height);
  for (const sheet of await page.locator('#word-list .sheet').all()) {
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await expect(page.locator('#word-list .list.ch1 .ch-tag')).toHaveText('CH 1');
});

test('the side column runs the full height beside the board column', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openExample(page, 'crushword');
  for (const view of ['board', 'clues']) {
    await showPhase(page, view);
    const side = await page.locator('.phase-side-col').boundingBox();
    const boardCol = await page.locator('.phase-board-col').boundingBox();
    expect(Math.abs(side.y - boardCol.y)).toBeLessThan(2);                     // level at the top
    expect(side.x).toBeGreaterThanOrEqual(boardCol.x + boardCol.width - 1);   // to its right
  }
});

// Selecting an entry that is already in view must not scroll the side column, and a
// crossing row far away must not drag the active row to an edge. The scroll is shared
// code (useKeepRowsInView), so one kind covers it, in each phase's list. The row picked
// is the last in view, below the middle, so a reveal that aligned it to the top or
// center would move it.
for (const view of ['board', 'clues']) {
  test(`selecting a visible entry in the ${view} phase leaves the side column where it is`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await openExample(page, 'spiral');
    await showPhase(page, view);
    const rowSel = view === 'clues' ? '.clue-row' : '.word-row';
    const pick = view === 'clues' ? '.clue-label' : '.word-pick';
    const col = page.locator('.phase-side-col');
    // The first rows that are fully inside the column right now.
    const visible = await page.locator(rowSel).evaluateAll(rows => {
      const c = document.querySelector('.phase-side-col').getBoundingClientRect();
      return rows.map((r, i) => [i, r.getBoundingClientRect()]).filter(([, b]) => b.top >= c.top + 4 && b.bottom <= c.bottom - 4).map(([i]) => i);
    });
    expect(visible.length).toBeGreaterThan(2);
    // A reveal that aligned rows to the top would scroll as far as the first row when the
    // document opens. Unless the column has more scroll room than that, nothing is left
    // for a selection to move, and the test passes whatever the code does, as it once did
    // at 1440×900.
    const { room, firstRow } = await col.evaluate((el, sel) => ({
      room: el.scrollHeight - el.clientHeight,
      firstRow: el.querySelector(sel).getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop,
    }), rowSel);
    expect(room, 'scroll room past the first row (a shorter window gives more)').toBeGreaterThan(firstRow);
    const before = await col.evaluate(el => el.scrollTop);
    await page.locator(rowSel).nth(visible.at(-1)).locator(pick).click();
    await afterEffects(page);
    expect(await col.evaluate(el => el.scrollTop)).toBe(before);
  });
}

test('the Puzzle box stacks the title, byline and instructions, in every phase', async ({ page }) => {
  await openExample(page);
  await page.locator('#header-title').fill('Short');
  const box = sel => page.locator(sel).evaluate(el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, b: r.bottom }; });
  for (const view of ['clues', 'board']) {
    await showPhase(page, view);
    await expect(page.locator('.phase-side-col > #puzzle-box')).toBeVisible();
    const title = await box('#header-title'), by = await box('.hs-byline'), ins = await box('.hs-instructions-wrap');
    expect(by.t).toBeGreaterThanOrEqual(title.b - 1);
    expect(ins.t).toBeGreaterThanOrEqual(by.b - 1);
    // One left edge: a column, not a ragged line.
    expect(Math.abs(by.l - title.l)).toBeLessThan(1);
  }
});

test('a long title wraps inside the Puzzle box at a smaller size, and every field has a limit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page);
  const title = page.locator('#header-title');
  const sizeOf = () => title.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  await title.fill('A');
  const short = await sizeOf();
  const oneLine = (await title.boundingBox()).height;
  // Up to the limit, the title stays inside the box, smaller and over more lines.
  await title.fill('W'.repeat(80));   // maxlength trims it
  expect(await title.inputValue()).toHaveLength(60);
  expect(await sizeOf()).toBeLessThan(short);
  expect((await title.boundingBox()).height).toBeGreaterThan(oneLine);
  const inner = await title.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1);
  expect(inner).toBe(true);
  const tb = await title.boundingBox(), pb = await page.locator('#puzzle-box').boundingBox();
  expect(tb.x + tb.width).toBeLessThanOrEqual(pb.x + pb.width + 1);
  expect(await page.locator('.ed.structured').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Author and date have limits too.
  await page.locator('#header-author').fill('x'.repeat(100));
  expect((await page.locator('#header-author').inputValue()).length).toBeLessThan(100);
  await page.locator('#header-date').fill('x'.repeat(100));
  expect((await page.locator('#header-date').inputValue()).length).toBeLessThan(30);
});

test('a long title never shrinks the instructions field away', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openExample(page);
  await page.locator('#header-instructions').fill('Read each clue twice.');
  await page.locator('#header-title').fill('An exceedingly long puzzle title that keeps on going and going '.repeat(2));
  expect((await page.locator('.hs-instructions-wrap').boundingBox()).width).toBeGreaterThan(280);
});

// ---- the toolbar ---------------------------------------------------------------------

test('the toolbar stays on one row at 1280×800, even with its longest status', async ({ page }) => {
  // Failing storage gives the widest save status ("Not saved: browser storage is
  // unavailable").
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, 'crushword');
  await expect(page.locator('#save-status')).toHaveClass(/failed/);
  const bar = await page.locator('#toolbar').boundingBox();
  // Centers, not tops: the phase keys carry pilot LEDs above them and are taller.
  const mids = await page.locator('#toolbar .step, #btn-export, #btn-home').evaluateAll(els =>
    els.map(e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }));
  expect(Math.max(...mids) - Math.min(...mids)).toBeLessThan(12);
  expect(bar.height).toBeLessThanOrEqual(80);
});

// Staying on one row at 1280 is the test above's; this one is the words and the fit.
test('Undo and Redo show their words when wide and keep their names when narrow, and the toolbar fits', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page);
  await expect(page.locator('#btn-undo')).toHaveText('↶ Undo');
  await expect(page.locator('#btn-redo')).toHaveText('↷ Redo');
  const noSideScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(await noSideScroll()).toBe(true);
  // Narrow: it may wrap onto more rows, but nothing scrolls sideways or is clipped.
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await noSideScroll()).toBe(true);
  expect(await page.evaluate(() => [...document.querySelectorAll('#toolbar button')].every(b => b.getBoundingClientRect().right <= innerWidth))).toBe(true);
  await expect(page.locator('#btn-undo')).toHaveAccessibleName('Undo');
  await expect(page.locator('#btn-redo')).toHaveAccessibleName('Redo');
  // The words take no room: removing them outright changes nothing about the layout.
  const height = () => page.evaluate(() => document.querySelector('#toolbar').getBoundingClientRect().height);
  const withClip = await height();
  await page.addStyleTag({ content: '.btn-word { display: none !important; }' });
  expect(withClip).toBe(await height());
});

test('the toolbar does not shift when the problems label changes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExample(page, 'crushword');
  await expect(page.locator('#problems-chip')).toContainText('Ready to export');
  const boxes = () => page.evaluate(() => ['#save-status', '#phase-steps', '#problems-chip', '#btn-undo', '#btn-export']
    .map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [s, Math.round(r.left), Math.round(r.width), Math.round(r.top)]; }));
  const before = await boxes();
  // Block a cell: the label changes, and so does the status text at the left.
  await page.locator('#board .grid-cell').nth(30).click();
  await page.keyboard.press('#');
  await expect(page.locator('#problems-chip')).not.toContainText('Ready to export');
  expect(await boxes()).toEqual(before);
});
