'use strict';

// Behaviors the engines share, each test body written once over a per-tool adapter table
// (TOOLS). Which tools a test runs on: docs/TESTING.md → "An e2e loop over tools follows
// the code". REBUS_TOOLS are the three with rebus entry (docs/CROSS_TOOL_SPEC.md → "Enter
// / Rebus button — rebus entry"); Crushword's typing is tested in e2e/crushword.spec.js.
// Every title starts `[<tool>]` (docs/TESTING.md → "Writing an e2e test").

const { test, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const path = require('path');
const os   = require('os');
const fs   = require('fs');
const { buildPuzzleFile, puzzleDataOf } = require('../test/helpers');
const {
  answers, buildVariant, buildWithClues, cellIdAt, cellIndex, clickHelpRow, fillBoard, readSave,
  recordCompletions, rewriteSaveOnNextLoad,
} = require('./helpers');
const { sha256hex } = require('../shared/sha256hex.mjs');
const { buildEntryMaps } = require('../crushword/src/typing.mjs');

// ---- Per-tool adapters ----------------------------------------------------------------
// Each tool's fixtures and the cells its tests act on. A cell is named here, not
// computed, where the right one depends on the fixture's grid; unless a test says
// otherwise, it is a cell of the plain fixture.
//
//   board            the board SVG, which carries .solved
//   fixtures         basenames in <tool>/test/fixtures: a puzzle and its muddled YAML,
//                    and a puzzle with multi-letter cells and its muddled YAML
//   firstCellId      the first cell in typing order, active at load (Crushword: of the
//                    rebus fixture, since cw-9's first cell is a block)
//   markCellId       a cell to check or reveal
//   sameEntryCellId  another cell of markCellId's entry
//   switchCellId     a cell not active at load, with an entry each way, so a second
//                    click on it switches direction, mode or loop
//   explicitCommit   Crushword (docs/CROSS_TOOL_SPEC.md → "Crushword — explicit-commit
//                    typing")
//   hidesEntries     Marching Bands, which marks no clue item .correct or .filled
//                    (docs/CROSS_TOOL_SPEC.md → "Active-clue banner")

const TOOLS = [
  {
    name: 'spiral', board: '#puzzle-svg',
    fixtures: { plain: 'test-78', hashed: 'test-78.muddled', rebus: 'rebus-40', rebusHashed: 'rebus-40.muddled' },
    firstCellId: 'cell-1', markCellId: 'cell-1', sameEntryCellId: 'cell-2', switchCellId: 'cell-2',
  },
  {
    name: 'snake-charmer', board: '#puzzle-svg',
    fixtures: { plain: 'circle-8', hashed: 'circle-8.muddled', rebus: 'rebus-8', rebusHashed: 'rebus-8.muddled' },
    firstCellId: 'cell-0', markCellId: 'cell-0', sameEntryCellId: 'cell-1', switchCellId: 'cell-1',
  },
  {
    name: 'marching-bands', board: '#puzzle-svg', hidesEntries: true,
    fixtures: { plain: 'mb-5', hashed: 'mb-5.muddled', rebus: 'rebus-5', rebusHashed: 'rebus-5.muddled' },
    firstCellId: 'cell-1', markCellId: 'cell-1', sameEntryCellId: 'cell-2', switchCellId: 'cell-2',
  },
  {
    name: 'crushword', board: '#puzzle-svg', explicitCommit: true,
    fixtures: { plain: 'cw-9', hashed: 'cw-9.muddled', rebus: 'cw-rebus-5', rebusHashed: 'cw-rebus-5.muddled' },
    // cw-9's first open cell has no across entry (its row run is length 1), so the engine
    // auto-flips to down there, and cell-11 is the next cell of that down entry.
    firstCellId: 'cell-1', markCellId: 'cell-2', sameEntryCellId: 'cell-11', switchCellId: 'cell-6',
  },
];

const REBUS_TOOLS = TOOLS.filter(t => !t.explicitCommit);
const byName = name => TOOLS.find(t => t.name === name);

test.beforeAll(() => {
  for (const tool of TOOLS) {
    const fixDir = path.join(__dirname, '..', tool.name, 'test', 'fixtures');
    tool.yamlPath = name => path.join(fixDir, tool.fixtures[name] + '.yaml');
    tool.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `shared-${tool.name.slice(0, 4)}-`));
    tool.paths = {};
    for (const name of Object.keys(tool.fixtures)) {
      tool.paths[name] = path.join(tool.tmpDir, name + '.html');
      buildPuzzleFile(tool.yamlPath(name), tool.paths[name]);
    }
    // The rebus fixture's answers, for its hashed build, which ships none.
    tool.rebusAnswers = puzzleDataOf(fs.readFileSync(tool.paths.rebus, 'utf8')).letters;
  }
});

test.afterAll(() => {
  for (const tool of TOOLS) {
    if (tool.tmpDir) fs.rmSync(tool.tmpDir, { recursive: true, force: true });
  }
});

// The board's cells, and the letter element of a cell.
const cellsOf = tool => `${tool.board} .cell`;
const letterId = cellId => cellId.replace('cell-', 'letter-');

async function ready(tool, page) {
  await expect(page.locator(cellsOf(tool)).first()).toBeVisible();
  await page.evaluate(() => document.getElementById('hidden-input').focus());
}

// Moves the cursor to `cell`, a locator, unless it is already there: a click on the
// active cell would switch direction, mode or loop instead.
async function activateCell(page, cell) {
  if (!/\bactive-cell\b/.test(await cell.getAttribute('class'))) await cell.click();
}

const numOf = cellId => Number(cellId.slice('cell-'.length));
const activeCellNum = async (tool, page) => numOf(await page.locator(`${cellsOf(tool)}.active-cell`).getAttribute('id'));

// The answer of the cell `cellId`, as a solver types it, and a letter that is wrong
// there.
const answerOf = async (tool, page, cellId) => (await answers(page))[cellIndex(tool.name, cellId)].toUpperCase();
const wrongFor = answer => (answer.startsWith('Z') ? 'Q' : 'Z');

// Types `text` into the active cell and commits it (with Enter, on an `explicitCommit`
// tool), so the cell counts as filled.
async function typeCommitted(tool, page, text) {
  await page.locator('#hidden-input').fill(text);
  if (tool.explicitCommit) await page.keyboard.press('Enter');
}

// The answers with every cell wrong, or with only the first wrong. Either fills the board
// without solving it.
const allWrong = letters => letters.map(l => l && 'z');
function firstWrong(letters) {
  const i = letters.findIndex(l => l !== null);
  return letters.with(i, letters[i] === 'z' ? 'q' : 'z');
}

// Fills the board with its answers but for the first cell, typed wrong, which leaves the
// done-wrong banner showing; returns that cell's id.
async function fillFirstWrong(tool, page) {
  const letters = await answers(page);
  await fillBoard(page, firstWrong(letters));
  return cellIdAt(tool.name, letters.findIndex(l => l !== null));
}

// ---- The shortcuts dialog — shared code, one tool -------------------------------------
// setupKeysOverlay.

{
  const tool = byName('crushword');
  test(`[${tool.name}] ? and its button open the shortcuts dialog, which keeps keys off the puzzle until Esc or a click outside closes it`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const overlay = page.locator('#keys-overlay');
    const firstLetter = page.locator('#' + letterId(tool.firstCellId));
    await expect(overlay).toBeHidden();

    // Its button opens it, and then neither Tab nor a letter reaches the puzzle.
    await page.click('#keys-btn');
    await expect(page.locator('#keys-modal')).toBeVisible();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement.id), `Tab #${i + 1}`).not.toBe('hidden-input');
    }
    await page.keyboard.type('A');
    await expect(firstLetter).toHaveText('');

    // Escape closes it, and a letter lands again.
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();
    await page.keyboard.type('A');
    await expect(firstLetter).toHaveText('A');

    // ? opens it, and a click outside closes it.
    await page.keyboard.press('?');
    await expect(overlay).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(overlay).toBeHidden();
  });
}

// ---- Copy result — shared code, one tool ----------------------------------------------
// setupCongratsDialog.

{
  const tool = byName('spiral');
  const solveAndCopy = async (page, clipboard) => {
    await page.addInitScript(fake => {
      const value = fake && { writeText: t => { window.__copied = t; return Promise.resolve(); } };
      Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
    }, clipboard);
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await fillBoard(page);
    await page.locator('#congrats-copy-btn').click();
  };

  test(`[${tool.name}] Copy result says Copied! once the result is on the clipboard`, async ({ page }) => {
    await solveAndCopy(page, true);
    await expect(page.locator('#congrats-copy-btn')).toHaveText('Copied!');
    expect(await page.evaluate(() => window.__copied)).toMatch(/Solved in \d+:\d{2}$/);
  });

  test(`[${tool.name}] Copy result says it couldn't copy when there is no clipboard`, async ({ page }) => {
    await solveAndCopy(page, false);
    await expect(page.locator('#congrats-copy-btn')).toHaveText("Couldn't copy");
  });
}

// ---- The byline — shared code, one tool -----------------------------------------------
// renderByline.

{
  const tool = byName('spiral');

  test(`[${tool.name}] the byline shows the author and date`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await expect(page.locator('.byline')).toHaveText(/^by .+ · .+$/);
  });

  test(`[${tool.name}] a puzzle with no author or date hides the byline`, async ({ page }) => {
    const out = buildVariant(tool.yamlPath('plain'), p => { delete p.author; delete p.date; }, 'no-byline', tool.tmpDir);
    await page.goto('file://' + out);
    await ready(tool, page);
    // Not toBeHidden(): an empty byline is already 0px tall, yet its margin still
    // takes space. display:none is what removes the margin too.
    await expect(page.locator('.byline')).toHaveCSS('display', 'none');
  });
}

// ---- Narrowing the window — every tool ------------------------------------------------
// Nothing measured at load may pin a width the window can later shrink below (a window
// narrowed after load).
for (const tool of TOOLS) {
  test(`[${tool.name}] narrowing the window never makes the page scroll sideways`, async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 400 });
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.setViewportSize({ width: 360, height: 740 });
    const { scrollWidth, innerWidth } = await page.evaluate(
      () => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth }));
    expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
  });
}

// ---- Typing after a click outside the puzzle — every tool -----------------------------
// Clicking plain page content (the title, the instructions) moves focus to <body>. Keys
// still reach setupKeydown's document listener, but a letter arrives only as the hidden
// input's own input event, so it would be lost unless the engine refocuses the input.
for (const tool of TOOLS) {
  test(`[${tool.name}] a letter typed after clicking outside the puzzle lands in the active cell`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    await page.locator('#' + tool.firstCellId).click();
    await page.click('h1.title');
    await page.keyboard.type('Q');
    await expect(page.locator('#' + letterId(tool.firstCellId))).toHaveText('Q');
  });
}

// ---- A second click on the active cell — the rebus tools ------------------------------
// It switches direction, mode or loop, as the period key does (docs/CROSS_TOOL_SPEC.md →
// "Period key — direction/mode toggle"), read here from the toggle. Crushword has none;
// e2e/crushword.spec.js reads its switch from the clue columns.
for (const tool of REBUS_TOOLS) {
  test(`[${tool.name}] clicking the active cell again switches direction, mode or loop`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.sameEntryCellId);   // not active at load
    await cell.click();
    const before = await page.locator('.toggle-opt.active').textContent();
    await cell.click();
    await expect(page.locator('.toggle-opt.active')).not.toHaveText(before);
    await expect(cell).toHaveClass(/active-cell/);
  });
}

// ---- The period-key tip — each engine's wiring; its rules on one tool -----------------
// A switch made with the mouse tells the solver, once, that the period key does it too
// (docs/CROSS_TOOL_SPEC.md → "Period key — direction/mode toggle"). Each engine wires its
// re-click and its toggle to the shared tip, so each wiring is tested here; when the tip
// shows, and that "." stops it for good, is shared code, so it runs on one tool.

// Asserts the tip is beside `target` (within a small gap, above or below) and spans its
// center, so its arrow can point there.
async function expectTipBeside(page, target) {
  const tip = page.locator('.switch-tip');
  await expect(tip).toBeVisible();
  const [t, r] = [await tip.boundingBox(), await target.boundingBox()];
  const cx = r.x + r.width / 2;
  expect(t.x).toBeLessThan(cx);
  expect(t.x + t.width).toBeGreaterThan(cx);
  const gap = t.y >= r.y + r.height ? t.y - (r.y + r.height) : r.y - (t.y + t.height);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(20);
}

// How many tips are up, read once. A tip shows during the click that earns it, so there
// is nothing to wait for; and a retrying toHaveCount(0) would pass whatever the code
// does, since a tip leaves on its own. One fading out (no .shown) is on its way out.
function tipShowing(page) {
  return page.locator('.switch-tip.shown').count();
}

for (const tool of TOOLS) {
  test(`[${tool.name}] a second click on the active cell shows the period tip at the cell, once`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.switchCellId);
    await cell.click();
    expect(await tipShowing(page)).toBe(0);   // a move is not a switch
    await cell.click();
    await expectTipBeside(page, cell);
    await expect(page.locator('.switch-tip')).toContainText('period');
    await cell.click();                                           // switch back
    expect(await tipShowing(page)).toBe(0);
  });
}

for (const tool of REBUS_TOOLS) {
  // Spiral's toggle sits under the board, near the window's bottom at the default size,
  // so its tip flips above it; the others' go below.
  test(`[${tool.name}] clicking the other toggle option shows the period tip at the toggle, on screen`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.locator('.puzzle-toggle .toggle-opt.active').click();   // no switch
    expect(await tipShowing(page)).toBe(0);
    await page.locator('.puzzle-toggle .toggle-opt:not(.active)').click();
    await expectTipBeside(page, page.locator('.puzzle-toggle'));
    const t = await page.locator('.switch-tip').boundingBox();
    expect(t.y).toBeGreaterThanOrEqual(0);
    expect(t.y + t.height).toBeLessThanOrEqual(page.viewportSize().height);
  });
}

{
  const tool = byName('spiral');
  // Space on a focused toggle option clicks it, and a keyboard user needs no tip about a
  // key. The mouse press first is what a stale "the last press was a mouse" would go by.
  test(`[${tool.name}] a switch made by Space on the toggle shows no tip`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.locator('.puzzle-toggle .toggle-opt.active').click();   // no switch
    const other = page.locator('.puzzle-toggle .toggle-opt:not(.active)');
    const label = await other.textContent();
    await other.focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.puzzle-toggle .toggle-opt.active')).toHaveText(label);
    expect(await tipShowing(page)).toBe(0);
  });

  test(`[${tool.name}] once the solver has pressed ".", a mouse switch shows no tip, on later visits too`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.switchCellId);
    await page.keyboard.press('.');
    await cell.click();
    await cell.click();
    await expect(cell).toHaveClass(/active-cell/);
    expect(await tipShowing(page)).toBe(0);
    await page.reload();
    await ready(tool, page);
    await cell.click();
    await cell.click();
    expect(await tipShowing(page)).toBe(0);
  });
}

// ---- A solve, and everything it leaves behind — every tool ----------------------------
// A single solve per tool asserts the completion payload, the congrats dialog, the
// board's painted state, the lock on editing keys, and that Tab still steps. Each part
// is a test.step; expect.soft only where later steps don't depend on the result, so one
// failure doesn't hide the rest. Solving a board is long under load, hence the timeout.
// The payload contract (kind, boardHash shape, solution hashes to it, timeMs, exactly one
// postMessage with solution stripped) is identical across the engines; the payload's
// title passthrough isn't a completion-event concern, and the postMessage repeats the
// event's own fields, so neither is asserted separately.

for (const tool of TOOLS) {
  test(`[${tool.name}] a solve fires one completion and locks the board; Tab still steps`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const textColor = () => page.locator('.clue-item .clue-text').first()
      .evaluate(el => getComputedStyle(el).color);
    const colorBefore = await textColor();

    await test.step('listen', async () => {
      await expect(page.locator('#congrats-dialog')).toBeHidden();
      await expect(page.locator(tool.board)).not.toHaveClass(/\bsolved\b/);
      await page.evaluate(() => {
        window.__vpEvents = [];
        window.__vpMsgs   = [];
        document.querySelector('.puzzle-main').addEventListener('varietypack:complete', e => {
          window.__vpEvents.push(JSON.parse(JSON.stringify(e.detail)));
        });
        window.addEventListener('message', e => {
          if (e.data?.type === 'varietypack:complete') window.__vpMsgs.push(e.data);
        });
        document.getElementById('hidden-input').focus();
      });
    });

    await test.step('solve', () => fillBoard(page));

    await test.step('completion', async () => {
      await page.waitForFunction(() => window.__vpMsgs.length > 0);
      const [events, msgs] = await page.evaluate(() => [window.__vpEvents, window.__vpMsgs]);

      assert.strictEqual(events.length, 1, 'exactly one varietypack:complete event');
      const detail = events[0];
      assert.ok(typeof detail.boardHash === 'string' && detail.boardHash.length === 64, 'boardHash is 64-char hex');
      assert.strictEqual(detail.kind, tool.name);
      assert.ok(typeof detail.timeMs === 'number' && detail.timeMs >= 0, 'timeMs is non-negative number');
      assert.ok(typeof detail.solution === 'string' && detail.solution.length > 0, 'solution is a non-empty string');

      const computedHash = sha256hex(detail.solution);
      assert.strictEqual(computedHash, detail.boardHash, 'sha256hex(solution) === boardHash');

      assert.strictEqual(msgs.length, 1, 'exactly one postMessage');
      assert.strictEqual(msgs[0].type, 'varietypack:complete');
      assert.strictEqual(msgs[0].solution, undefined, 'solution must be absent from postMessage');

      // A solve typed straight through used no help.
      assert.strictEqual(detail.checks, 0);
      assert.strictEqual(detail.reveals, 0);
      assert.strictEqual(msgs[0].checks, 0);
      assert.strictEqual(msgs[0].reveals, 0);
    });

    await test.step('dialog', async () => {
      await expect.soft(page.locator('#congrats-dialog')).toBeVisible();
      await expect.soft(page.locator('#congrats-time')).toBeVisible();
      expect.soft(await page.locator('#congrats-time').textContent()).toMatch(/^Solved in \d+:\d{2}$/);
      await expect.soft(page.locator('#congrats-copy-btn')).toBeVisible();
      await expect.soft(page.locator('#congrats-play-btn')).toBeVisible();
      // A button with no font rule of its own still takes the theme's (the page's, in
      // this theme) and not the browser's.
      const font = sel => page.locator(sel).evaluate(el => getComputedStyle(el).fontFamily);
      expect.soft(await font('#congrats-play-btn')).toBe(await font('body'));
    });

    await test.step('board', async () => {
      await expect.soft(page.locator(tool.board)).toHaveClass(/\bsolved\b/);
      await expect.soft(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(0);
      await expect.soft(page.locator('#check-btn')).toBeDisabled();
      // Marching Bands marks no clue item; the others mark every one correct and filled.
      const total = await page.locator('.clue-item').count();
      expect.soft(total).toBeGreaterThan(0);   // so a 0 below can't pass against an empty list
      const marked = tool.hidesEntries ? 0 : total;
      await expect.soft(page.locator('.clue-item.correct')).toHaveCount(marked);
      await expect.soft(page.locator('.clue-item.filled')).toHaveCount(marked);
      // Solving never restyles a clue's text.
      expect.soft(await textColor()).toBe(colorBefore);
      for (const text of await page.locator('.clue-item .clue-text').all()) {
        await expect.soft(text).toHaveCSS('text-decoration-line', 'none');
      }
    });

    await test.step('locked', async () => {
      // Close the dialog without Play again, so the board stays solved.
      await page.keyboard.press('Escape');
      await expect(page.locator('#congrats-dialog')).toBeHidden();

      // Two separate guards: typing is refused by the input handler's latch.solved check,
      // Backspace by the keydown handler's. Removing either one turns this red on its
      // own.
      const before = await page.locator('.cell-letter').allTextContents();
      await page.keyboard.type('ZZZZZ');
      await page.keyboard.press('Backspace');
      expect(await page.locator('.cell-letter').allTextContents()).toEqual(before);

      // "." does nothing on a solved board, so a mouse switch there earns no tip about
      // it. Crushword's solve clicks cells that are already active (fillBoard), which
      // spends its one tip before the board is solved, so it can't show this.
      if (!tool.explicitCommit) {
        await page.locator(cellsOf(tool) + '.active-cell').first().click();
        expect(await tipShowing(page)).toBe(0);
      }
    });

    await test.step('navigation', async () => {
      // Keys that edit are ignored once solved; Tab and Shift+Tab only move the cursor,
      // so they still step through the clues after View puzzle.
      const start = await activeCellNum(tool, page);
      await page.keyboard.press('Tab');
      const next = await activeCellNum(tool, page);
      expect(next).not.toBe(start);
      // Back lands on the first cell of the entry Tab left (not necessarily `start`), so
      // a second Tab returns to where the first one went.
      await page.keyboard.press('Shift+Tab');
      expect(await activeCellNum(tool, page)).not.toBe(next);
      await page.keyboard.press('Tab');
      expect(await activeCellNum(tool, page)).toBe(next);
    });
  });
}

// ---- Play again — every tool ----------------------------------------------------------
// Play again and Clear share clearBoard (resetAndRefocus). The solve here is Reveal
// puzzle, so the help counts are non-zero for Play again to zero.

for (const tool of TOOLS) {
  test(`[${tool.name}] Play again resets the board, clears .solved and the help counts, and takes input`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    await page.locator('#help-btn').click();
    await page.locator('#reveal-puzzle-btn').click(); // arms
    await page.locator('#reveal-puzzle-btn').click(); // confirms
    await expect(page.locator('#congrats-dialog')).toBeVisible();
    await expect(page.locator(tool.board)).toHaveClass(/\bsolved\b/);

    await page.click('#congrats-play-btn');
    await expect(page.locator('#congrats-dialog')).toBeHidden();
    await expect(page.locator(tool.board)).not.toHaveClass(/\bsolved\b/);

    const afterReset = await page.locator('.cell-letter').allTextContents();
    expect(afterReset.every(t => t === '')).toBe(true);

    await expect(page.locator('#hidden-input')).toBeFocused();
    // fill(): page.keyboard misses the page after a click in a <dialog> (e2e/helpers.js).
    await page.locator('#hidden-input').fill('A');
    const afterType = await page.locator('.cell-letter').allTextContents();
    expect(afterType.filter(t => t !== '').length).toBe(1);
    expect(afterType.some(t => t === 'A')).toBe(true);

    // The help counts restart: one reveal now is the only one. A cell other than the one
    // just typed in, so the reveal has something to do.
    await page.locator('#' + tool.sameEntryCellId).click();
    await clickHelpRow(page, '#reveal-btn');
    assert.deepEqual((await readSave(page)).help, { checks: 0, reveals: 1 });
  });
}

// ---- A solved board after a reload — every tool ---------------------------------------
// restoreAndSeal: the board comes back painted solved and its latch sealed, so the dialog
// stays shut and the board takes no edits. The solve marks no cell, so none comes back
// marked. Each tool solves its rebus fixture, composing its multi-letter cells.

for (const tool of TOOLS) {
  test(`[${tool.name}] a solved board restores solved and sealed`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    await fillBoard(page);
    await expect(page.locator('#congrats-dialog')).toBeVisible();

    const total = await page.locator('.clue-item').count();
    expect(total).toBeGreaterThan(0);
    const marked = tool.hidesEntries ? 0 : total;
    await expect(page.locator('.clue-item.correct')).toHaveCount(marked);

    await page.reload();
    await ready(tool, page);

    await expect(page.locator(tool.board)).toHaveClass(/\bsolved\b/);
    await expect(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(0);
    await expect(page.locator('.clue-item.correct')).toHaveCount(marked);
    // The restore's first focusCell does tell the latch the board is solved; the seal is
    // what keeps the dialog shut.
    await expect(page.locator('#congrats-dialog')).toBeHidden();

    // The sealed latch refuses edits as a fired one does. Letters are compared as well as
    // composition, since the composer alone would refuse Enter.
    const before = await page.locator('.cell-letter').allTextContents();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Backspace');
    await page.locator('#hidden-input').fill('Z');
    await page.keyboard.type('Z');
    await expect(page.locator('.cell.composing')).toHaveCount(0);
    expect(await page.locator('.cell-letter').allTextContents()).toEqual(before);

    // #rebus-btn reaches composition without going through setupKeydown, so it is
    // disabled on a solved board (setupRebusButton's canCompose).
    if (!tool.explicitCommit) await expect(page.locator('#rebus-btn')).toBeDisabled();
    await expect(page.locator('.cell.composing')).toHaveCount(0);
  });
}

// ---- The save, print and digits, from the first cell — every tool ---------------------
// The save timing contract (docs/CROSS_TOOL_SPEC.md → "localStorage key format"): a wrong
// check marks nothing and writes only the help count; a correct check writes the mark
// and the count. A save another board made is not restored.

for (const tool of TOOLS) {
  // Types `text` into the first cell, active at load, and returns the cursor there.
  async function enterFirstCell(page, text) {
    await typeCommitted(tool, page, text);
    await page.locator('#' + tool.firstCellId).click();
  }

  test(`[${tool.name}] Check Cell saves a wrong guess as wrong, then a retyped right one as checked, counting both`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const n = tool.firstCellId.replace('cell-', '');
    const answer = await answerOf(tool, page, tool.firstCellId);

    await enterFirstCell(page, wrongFor(answer));
    await page.evaluate(() => localStorage.clear());
    await clickHelpRow(page, '#check-btn');
    await expect(page.locator('#' + tool.firstCellId)).toHaveAttribute('data-mark', 'wrong');
    assert.equal(await page.evaluate(() => localStorage.length), 1);
    let saved = await readSave(page);
    assert.deepEqual(saved.help, { checks: 1, reveals: 0 });
    assert.deepEqual(saved.marks, { [n]: 'wrong' });

    // Clear the wrong letter (Crushword would otherwise append to it), then type the
    // right one.
    await page.keyboard.press('Backspace');
    await expect(page.locator('#' + letterId(tool.firstCellId))).toHaveText('');
    await enterFirstCell(page, answer);
    await page.evaluate(() => localStorage.clear());
    await clickHelpRow(page, '#check-btn');
    await expect(page.locator('#' + tool.firstCellId)).toHaveAttribute('data-mark', 'checked');
    assert.equal(await page.evaluate(() => localStorage.length), 1);
    saved = await readSave(page);
    assert.equal(saved.help.checks, 2);
    assert.deepEqual(saved.marks, { [n]: 'checked' });
  });

  test(`[${tool.name}] the check count survives a reload and keeps counting`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const wrong = wrongFor(await answerOf(tool, page, tool.firstCellId));

    await enterFirstCell(page, wrong);
    await clickHelpRow(page, '#check-btn');
    assert.equal((await readSave(page)).help.checks, 1);

    await page.reload();
    await ready(tool, page);
    // The slashed cell can't be checked again until it changes; right or wrong, the
    // check then counts.
    await enterFirstCell(page, wrong === 'Y' ? 'X' : 'Y');
    await clickHelpRow(page, '#check-btn');
    assert.equal((await readSave(page)).help.checks, 2);
  });

  // A save made for another board under the same storageKey (Crushword's hash leaves out
  // where the blocks are) names cells this one lacks; restoring it would write to them.
  test(`[${tool.name}] a save naming a cell the board lacks is ignored`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);

    await enterFirstCell(page, 'Z');
    await rewriteSaveOnNextLoad(page, s => { s.letters[99999] = 'q'; });
    await page.reload();
    await ready(tool, page);

    await expect(page.locator('#' + letterId(tool.firstCellId))).toHaveText('');
    expect(errors).toEqual([]);
  });

  test(`[${tool.name}] a filled letter is visible on screen and hidden under print media`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);

    await enterFirstCell(page, 'Z');
    const letter = page.locator('#' + letterId(tool.firstCellId));
    await expect(letter).toHaveText('Z');
    await expect(letter).toBeVisible();

    // Printing always yields a blank puzzle (docs/CROSS_TOOL_SPEC.md → "Print-mode state
    // erasure").
    await page.emulateMedia({ media: 'print' });
    await expect(letter).toBeHidden();
  });

  test(`[${tool.name}] a typed digit fills the cell like a letter`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);

    await enterFirstCell(page, '7');
    await expect(page.locator('#' + letterId(tool.firstCellId))).toHaveText('7');
  });
}

// ---- The Rebus button — the rebus tools -----------------------------------------------
// Each engine's syncUI resyncs the button, so each is tested; how the button behaves is
// setupRebusButton's, unit-tested in shared/test/engine-chrome.rebus-button.test.js.

for (const tool of REBUS_TOOLS) {
  test(`[${tool.name}] the rebus button label resyncs after Clear resets a composing cell`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);

    await page.locator('#rebus-btn').click();
    await expect(page.locator('#rebus-btn')).toHaveText('Done');

    await page.locator('#menu-btn').click();
    await page.locator('#clear-btn').click(); // arms
    await page.locator('#clear-btn').click(); // confirms
    await expect(page.locator('#rebus-btn')).toHaveText('Rebus');
    await expect(page.locator('#menu-panel')).toBeHidden(); // confirming Clear also closes the menu
  });

  // focusCell is where a move commits (docs/CROSS_TOOL_SPEC.md → "Focus management").
  test(`[${tool.name}] a cursor move commits the composing cell and resyncs the rebus button`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const first = page.locator('#' + tool.firstCellId);

    await page.locator('#rebus-btn').click();
    await expect(page.locator('#rebus-btn')).toHaveText('Done');
    for (const ch of 'BB') await page.locator('#hidden-input').fill(ch);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#rebus-btn')).toHaveText('Rebus');
    await expect(first).not.toHaveClass(/\bcomposing\b/);
    await expect(page.locator('#' + letterId(tool.firstCellId))).toHaveText('BB');
  });

  test(`[${tool.name}] the rebus button is present and enabled in hashed and non-hashed builds`, async ({ page }) => {
    for (const p of [tool.paths.rebus, tool.paths.rebusHashed]) {
      await page.goto('file://' + p);
      await ready(tool, page);
      await expect(page.locator('#rebus-btn')).toBeVisible();
      await expect(page.locator('#rebus-btn')).toBeEnabled();
    }
  });
}

// ---- A hashed solve from accented typing — every tool ---------------------------------
// The board string is the builder's boardHash preimage only if the engine joins the same
// cells in the same order (docs/CROSS_TOOL_SPEC.md → "The board string"), which only e2e
// covers (docs/TESTING.md → "End-to-end tests"). Each engine runs what the solver types
// through the shared normalize(), so accented typing fills the plain letters. A hashed
// page has no Check or Reveal, so the solve reports no help.

const ACCENTED = { A: 'Á', C: 'Ç', E: 'É', I: 'Í', N: 'Ñ', O: 'Ö', U: 'Ü' };
const accent = s => [...s.toUpperCase()].map(ch => ACCENTED[ch] ?? ch).join('');

for (const tool of TOOLS) {
  test(`[${tool.name}] a hashed rebus puzzle solves from accented typing: the solution hashes to boardHash, with no help used`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebusHashed);
    await ready(tool, page);
    const completions = await recordCompletions(page);

    const typed = tool.rebusAnswers.map(cell => cell && accent(cell));
    expect(typed.join('')).not.toBe(tool.rebusAnswers.join('').toUpperCase());   // some really are accented
    await fillBoard(page, typed);

    await expect.poll(async () => (await completions()).length).toBe(1);
    const [detail] = await completions();
    expect(detail.solution).toBe(tool.rebusAnswers.filter(cell => cell !== null).join('.'));
    expect(sha256hex(detail.solution)).toBe(detail.boardHash);
    expect(detail.checks).toBe(0);
    expect(detail.reveals).toBe(0);
  });
}

// ---- The done-wrong banner, and marks under print — every tool ------------------------

for (const tool of TOOLS) {
  test(`[${tool.name}] banners are state-derived and partial correctness stays hidden`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await expect(page.locator('#congrats')).toBeHidden();
    await expect(page.locator('#done-wrong')).toBeHidden();

    // Full but wrong: done-wrong shows, congrats does not, nothing marked correct.
    const firstId = await fillFirstWrong(tool, page);
    await expect(page.locator('#done-wrong')).toBeVisible();
    await expect(page.locator('#congrats')).toBeHidden();
    await expect(page.locator(`${cellsOf(tool)}[data-mark]`)).toHaveCount(0);

    // Clearing the wrong cell leaves the board unfull, so the banner must hide
    // immediately (state-derived, no timeout). The rebus tools' cursor has wrapped from
    // the last cell to the first.
    if (!tool.explicitCommit) await expect(page.locator('#' + firstId)).toHaveClass(/\bactive-cell\b/);
    await activateCell(page, page.locator('#' + firstId));
    await page.keyboard.press('Backspace');
    await expect(page.locator('#done-wrong')).toBeHidden();

    // Re-type the correct first letter → board full and entirely correct → congrats.
    await typeCommitted(tool, page, await answerOf(tool, page, firstId));
    await expect(page.locator('#congrats')).toBeVisible();
    await expect(page.locator('#done-wrong')).toBeHidden();
  });

  test(`[${tool.name}] marked cells print white and blank`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const checked = page.locator('#' + tool.markCellId);
    const revealed = page.locator('#' + tool.sameEntryCellId);

    // The solve marks no cell, so mark one with Check and another with Reveal.
    await activateCell(page, checked);
    await typeCommitted(tool, page, await answerOf(tool, page, tool.markCellId));
    await activateCell(page, checked);
    await clickHelpRow(page, '#check-btn');
    await revealed.click();
    await clickHelpRow(page, '#reveal-btn');
    await expect(checked).toHaveAttribute('data-mark', 'checked');
    await expect(revealed).toHaveAttribute('data-mark', 'revealed');

    const fillOf = id => page.evaluate(i => getComputedStyle(document.getElementById(i)).fill, id);

    // Under print every cell state resets to white (shared/themes/print-base.css).
    await page.emulateMedia({ media: 'print' });
    expect(await fillOf(tool.markCellId)).toBe('rgb(255, 255, 255)');
    expect(await fillOf(tool.sameEntryCellId)).toBe('rgb(255, 255, 255)');
    // Correct letters print blank too, not just their cells.
    expect(await page.locator('.cell-letter[data-mark]').count()).toBeGreaterThan(0);
    await expect(page.locator('.cell-letter[data-mark]:visible')).toHaveCount(0);
  });
}

// ---- A checked cell stays in the active-entry highlight — every tool ------------------
// docs/CROSS_TOOL_SPEC.md → "syncUI() contract". Each engine paints its own highlight.

for (const tool of TOOLS) {
  test(`[${tool.name}] a cell marked correct keeps the active-entry highlight`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const marked = page.locator(`#${tool.markCellId}`);

    await activateCell(page, marked);
    await typeCommitted(tool, page, await answerOf(tool, page, tool.markCellId));
    await marked.click();
    await clickHelpRow(page, '#check-btn');
    await expect(marked).toHaveAttribute('data-mark');

    // Move the cursor to another cell of the same entry, so the marked cell is part
    // of the active entry without being the active cell.
    await page.locator(`#${tool.sameEntryCellId}`).click();
    await expect(marked).toHaveAttribute('data-mark');
    await expect(marked).toHaveClass(/\bactive-entry\b/);
  });
}

// ---- A checked letter takes the checked color, under the cursor too — every tool ------
// A mark never touches the cell's fill (theme-components.css →
// .cell-letter[data-mark="checked"]).

for (const tool of TOOLS) {
  test(`[${tool.name}] a checked letter takes the checked color under the cursor`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    const marked = page.locator(`#${tool.markCellId}`);
    const letterEl = page.locator('#' + letterId(tool.markCellId));
    const other = page.locator(`#${tool.sameEntryCellId}`);
    const fill = loc => loc.evaluate(el => getComputedStyle(el).fill);
    const token = await page.evaluate(() => {
      const probe = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      probe.style.fill = 'var(--theme-color-checked-text)';
      document.querySelector('svg').appendChild(probe);
      const c = getComputedStyle(probe).fill;
      probe.remove();
      return c;
    });

    await activateCell(page, marked);
    await typeCommitted(tool, page, await answerOf(tool, page, tool.markCellId));
    await marked.click();
    await clickHelpRow(page, '#check-btn');
    await expect(marked).toHaveAttribute('data-mark', 'checked');
    await expect(marked).toHaveClass(/\bactive-cell\b/);
    expect(await fill(letterEl)).toBe(token);
    const markedUnderCursor = await fill(marked);

    // The cell's own fill is the cursor's, exactly as on an unmarked cell.
    await other.click();
    await expect(other).toHaveClass(/\bactive-cell\b/);
    expect(markedUnderCursor).toBe(await fill(other));
    expect(await fill(letterEl)).toBe(token);
  });
}

// ---- When Check cell is enabled — every tool ------------------------------------------

for (const tool of TOOLS) {
  test(`[${tool.name}] Check Cell is enabled only on a filled cell not yet marked correct`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    const marked = page.locator(`#${tool.markCellId}`);
    const check = page.locator('#check-btn');

    await activateCell(page, marked);
    await expect(check).toBeDisabled();

    await typeCommitted(tool, page, await answerOf(tool, page, tool.markCellId));
    await page.locator(`#${tool.sameEntryCellId}`).click();
    await marked.click();
    await expect(check).toBeEnabled();

    await clickHelpRow(page, '#check-btn');
    await expect(marked).toHaveAttribute('data-mark');
    await expect(check).toBeDisabled();
  });
}

// ---- The active cell paints above its neighbors — every tool --------------------------
// A stroke straddles the cell's outline, and SVG paints in document order, so a
// neighbor later in the cells layer would paint over the outer half of the active
// cell's border, leaving it thinner on those sides. Hit-testing follows paint order,
// so no point on the active cell's outline may find another cell-layer element on
// top. (On the board's outer edge a point may hit nothing at all; nothing covers it.)

for (const tool of TOOLS) {
  test(`[${tool.name}] the active cell's border is not painted over by its neighbors`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    // A cell from the middle of the cells layer, so neighbors follow it in the DOM.
    const midId = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('.cell')];
      return cells[Math.floor(cells.length / 2)].id;
    });
    await page.locator(`#${midId}`).click();
    await expect(page.locator(`#${midId}`)).toHaveClass(/\bactive-cell\b/);

    const covered = await page.evaluate(() => {
      const active = document.querySelector('.cell.active-cell');
      const layer = active.parentNode;
      const ctm = active.getScreenCTM();
      const total = active.getTotalLength();
      const hits = [];
      for (let i = 0; i < 64; i++) {
        const { x, y } = active.getPointAtLength((i + 0.5) * total / 64);
        const pt = new DOMPoint(x, y).matrixTransform(ctm);
        const top = document.elementsFromPoint(pt.x, pt.y).find(el => el.parentNode === layer);
        if (top && top !== active) hits.push(top.id || top.getAttribute('class'));
      }
      return hits;
    });
    expect(covered).toEqual([]);
  });
}

// ---- Clue clicks — every tool ---------------------------------------------------------
// The last clue, so the click has to move the cursor. Marching Bands' clickable unit is
// the row or band group, which hides where its entries split.

for (const tool of TOOLS) {
  test(`[${tool.name}] clicking a clue makes it the active clue`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const clue = page.locator(tool.name === 'marching-bands' ? '.clue-group' : '.clue-item').last();
    await expect(clue).not.toHaveClass(/\bactive-clue\b/);
    await clue.click();
    await expect(clue).toHaveClass(/\bactive-clue\b/);
  });
}

// ---- Clue markdown — every tool -------------------------------------------------------
// Each engine writes its clue list through setClueHtml, so the HTML the build renders
// from a clue's markdown shows as formatting. The markdown itself is
// shared/test/renderMarkdown.test.js's.

for (const tool of TOOLS) {
  test(`[${tool.name}] a clue's markdown shows as formatting, not literal syntax`, async ({ page }) => {
    const out = buildWithClues(tool.yamlPath('plain'), n => `**Bold** clue ${n}`, 'markdown', tool.tmpDir);
    await page.goto('file://' + out);
    await ready(tool, page);
    const text = page.locator('.clue-item .clue-text').first();
    await expect(text.locator('strong')).toHaveText('Bold');
    await expect(text).toHaveText('Bold clue 1');
  });
}

// ---- Typing and rebus entry — the rebus tools -----------------------------------------
// Each engine's keydown and input handlers are its own. Cell numbers differ by tool
// (docs/CROSS_TOOL_SPEC.md → "Engine bootstrap & structure"), so a test counts from its
// tool's firstCellId.

for (const tool of REBUS_TOOLS) {
  test(`[${tool.name}] Backspace clears a filled cell in place, then retreats and clears the previous cell when empty`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const first = numOf(tool.firstCellId);

    // Fill the first three cells; the cursor advances past them. Step back onto 'B'.
    await page.keyboard.type('ABC');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    expect(await activeCellNum(tool, page)).toBe(first + 1);
    await expect(page.locator(`#letter-${first + 1}`)).toHaveText('B');

    // Backspace on a filled cell clears it; the cursor stays put.
    await page.keyboard.press('Backspace');
    await expect(page.locator(`#letter-${first + 1}`)).toHaveText('');
    expect(await activeCellNum(tool, page)).toBe(first + 1);

    // Backspace again on the now-empty cell retreats to the previous cell and clears it.
    await page.keyboard.press('Backspace');
    expect(await activeCellNum(tool, page)).toBe(first);
    await expect(page.locator(`#letter-${first}`)).toHaveText('');
  });

  test(`[${tool.name}] Backspace deletes one letter at a time while composing`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const letter = page.locator('#' + letterId(tool.firstCellId));

    await page.keyboard.press('Enter');
    for (const ch of 'DDD') await page.locator('#hidden-input').fill(ch);
    await expect(letter).toHaveText('DDD');
    await expect(letter).toHaveClass(/\blen-3\b/);

    await page.keyboard.press('Backspace');
    await expect(letter).toHaveText('DD');
    await expect(letter).toHaveClass(/\blen-2\b/);
    await expect(page.locator('#' + tool.firstCellId)).toHaveClass(/\bcomposing\b/);
  });

  test(`[${tool.name}] hashed mode advances the cursor on every keystroke, independent of the board-complete check`, async ({ page }) => {
    await page.goto('file://' + tool.paths.hashed);
    await ready(tool, page);
    const first = numOf(tool.firstCellId);
    expect(await activeCellNum(tool, page)).toBe(first);

    // A single, non-final keystroke moves the cursor immediately: the engine advances
    // before, and regardless of, the hash check. No correctness is revealed until the
    // whole board is filled, and hashed mode never shows the Check Cell button.
    await page.keyboard.type('Z');
    expect(await activeCellNum(tool, page)).toBe(first + 1);
    await expect(page.locator(`${cellsOf(tool)}[data-mark]`)).toHaveCount(0);
    await expect(page.locator('#congrats')).toBeHidden();
    await expect(page.locator('#done-wrong')).toBeHidden();
    await expect(page.locator('#check-btn')).toHaveCount(0);
  });

  test(`[${tool.name}] Enter opens a multi-letter cell; a second Enter commits without advancing`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const cell = page.locator('#' + tool.firstCellId);
    const letter = page.locator('#' + letterId(tool.firstCellId));

    await page.keyboard.press('Enter');
    await expect(cell).toHaveClass(/\bcomposing\b/);
    for (const ch of 'BB') await page.locator('#hidden-input').fill(ch);
    await expect(letter).toHaveText('BB');
    await expect(letter).toHaveClass(/\blen-2\b/);
    // Capacity must never auto-advance (docs/CROSS_TOOL_SPEC.md → "Enter / Rebus button
    // — rebus entry").
    await expect(cell).toHaveClass(/\bactive-cell\b/);

    await page.keyboard.press('Enter');
    await expect(cell).not.toHaveClass(/\bcomposing\b/);
    await expect(cell).toHaveClass(/\bactive-cell\b/);
  });

  // docs/CROSS_TOOL_SPEC.md → "Filled excludes composing cells".
  test(`[${tool.name}] a composing prefix that would complete the board does not fire completion`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebusHashed);
    await ready(tool, page);
    const completions = await recordCompletions(page);
    const last = tool.rebusAnswers.findLastIndex(cell => cell !== null);
    await fillBoard(page, tool.rebusAnswers.with(last, null));

    // The last cell (a single letter) entered as a rebus and left composing: every cell
    // now holds its answer, but the board must not read as solved.
    await page.keyboard.press('Enter');
    await page.locator('#hidden-input').fill(tool.rebusAnswers[last].toUpperCase());
    expect(await completions()).toHaveLength(0);
    await expect(page.locator('#congrats-dialog')).not.toHaveJSProperty('open', true);

    // Committing the same content completes the board, so what held it back was the
    // composing state, not wrong content.
    await page.keyboard.press('Enter');
    await expect(page.locator('#congrats-dialog')).toHaveJSProperty('open', true);
    expect(await completions()).toHaveLength(1);
  });

  // docs/CROSS_TOOL_SPEC.md → "Composition is saved state", which each engine implements.
  test(`[${tool.name}] a half-composed cell restores from autosave still composing`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);

    const cell = await activeCellNum(tool, page);
    await page.keyboard.press('Enter');
    for (const ch of ['B', 'B']) await page.locator('#hidden-input').fill(ch);
    await expect(page.locator(`#cell-${cell}`)).toHaveClass(/composing/);

    await page.reload();
    await ready(tool, page);

    await expect(page.locator(`#letter-${cell}`)).toHaveText('BB');
    await expect(page.locator(`#letter-${cell}`)).toHaveClass(/len-2/);
    await expect(page.locator(`#cell-${cell}`)).toHaveClass(/composing/);
    await expect(page.locator(`#cell-${cell}`)).toHaveClass(/active-cell/);
    await expect(page.locator('#rebus-btn')).toHaveText('Done');

    // Still composing means still not filled: typing appends rather than replacing.
    await page.locator('#hidden-input').fill('C');
    await expect(page.locator(`#letter-${cell}`)).toHaveText('BBC');
  });

  test(`[${tool.name}] the rebus button opens and commits composition without a keydown`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const cell = page.locator('#' + tool.firstCellId);

    await expect(page.locator('#rebus-btn')).toHaveText('Rebus');
    await page.locator('#rebus-btn').click();
    await expect(page.locator('.cell.composing')).toHaveCount(1);
    await expect(cell).toHaveClass(/\bcomposing\b/);
    await expect(page.locator('#rebus-btn')).toHaveText('Done');

    // Letters must still reach the composing cell: the click preserves hidden-input
    // focus.
    for (const ch of 'HAR') await page.locator('#hidden-input').fill(ch);
    await expect(page.locator('#' + letterId(tool.firstCellId))).toHaveText('HAR');

    await page.locator('#rebus-btn').click();
    await expect(page.locator('.cell.composing')).toHaveCount(0);
    await expect(page.locator('#rebus-btn')).toHaveText('Rebus');
    await expect(cell).toHaveClass(/\bactive-cell\b/);   // commit doesn't advance
  });
}

// ---- Filled clues — the tools that show their entries ---------------------------------
// docs/CROSS_TOOL_SPEC.md → "Filled clues"; each engine derives `.filled` in its own
// syncUI(). Marching Bands marks none, which the solve test above checks.

for (const tool of TOOLS.filter(t => !t.hidesEntries)) {
  test(`[${tool.name}] a clue is .filled once its cells hold content — wrong or right — and loses it on delete`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    const total = await page.locator('.clue-item').count();
    await expect(page.locator('.clue-item.filled')).toHaveCount(0);

    await fillBoard(page, allWrong(await answers(page)));
    await expect(page.locator('.clue-item.filled')).toHaveCount(total);
    await expect(page.locator('.clue-item.correct')).toHaveCount(0);

    await page.locator('#' + tool.markCellId).click();
    await page.keyboard.press('Backspace');
    const after = await page.locator('.clue-item.filled').count();
    expect(after).toBeLessThan(total);
    expect(after).toBeGreaterThan(0);
  });
}

// ---- Themes — shared CSS, one tool ----------------------------------------------------
// The theme tokens and the print reset are shared stylesheets, in cascade layers a tool's
// own CSS cannot override (docs/ARCHITECTURE.md → "Cascade layers"), so one tool covers
// them: Spiral, which has every element these read (clue headings, a toggle).

{
  const tool = byName('spiral');
  const built = {};
  const buildIn = theme => {
    if (!built[theme]) {
      built[theme] = path.join(tool.tmpDir, theme + '.html');
      buildPuzzleFile(tool.yamlPath('plain'), built[theme], { theme });
    }
    return built[theme];
  };

  test(`[${tool.name}] broadsheet dims a filled clue on screen but prints it undimmed`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    await fillBoard(page, allWrong(await answers(page)));
    const text = page.locator('.clue-item.filled .clue-text').first();
    await expect(text).toHaveCSS('opacity', '0.5');
    await expect(text).toHaveCSS('text-decoration-line', 'none');

    await page.emulateMedia({ media: 'print' });
    await expect(text).toHaveCSS('opacity', '1');
    await expect(text).toHaveCSS('text-decoration-line', 'none');
  });

  test(`[${tool.name}] a theme that does not opt in leaves a filled clue undimmed`, async ({ page }) => {
    await page.goto('file://' + buildIn('skeleton'));
    await ready(tool, page);

    await fillBoard(page, allWrong(await answers(page)));
    await expect(page.locator('.clue-item.filled').first()).toBeVisible();
    await expect(page.locator('.clue-item.filled .clue-text').first()).toHaveCSS('opacity', '1');
  });

  // The masthead-alignment, title-size and corner-radius tokens reach their rules, and
  // print-base.css's title size still wins over a theme's.
  test(`[${tool.name}] swiss sets the masthead flush left and squares the buttons; print keeps its own title size`, async ({ page }) => {
    await page.goto('file://' + buildIn('swiss'));
    await ready(tool, page);

    await expect(page.locator('.puzzle-header')).toHaveCSS('text-align', 'left');
    await expect(page.locator('#menu-btn')).toHaveCSS('border-top-left-radius', '0px');
    await expect(page.locator('#help-btn')).toHaveCSS('border-top-left-radius', '0px');
    const titleSize = () => page.locator('h1.title').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    expect(await titleSize()).toBeCloseTo(3.2 * rem, 1);

    await page.emulateMedia({ media: 'print' });
    expect(await titleSize()).toBeCloseTo(1.4 * rem, 1);
  });

  // A dark theme's light text and page color must not reach paper (print-base.css).
  test(`[${tool.name}] skeleton prints dark ink on white, not its light text`, async ({ page }) => {
    await page.goto('file://' + buildIn('skeleton'));
    await ready(tool, page);

    await page.emulateMedia({ media: 'print' });
    for (const sel of ['body', 'h1.title', '.clue-section h2']) {
      await expect(page.locator(sel).first(), sel).toHaveCSS('color', 'rgb(0, 0, 0)');
    }
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  });

  test(`[${tool.name}] broadsheet keeps the centered masthead and round icon buttons`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    await expect(page.locator('.puzzle-header')).toHaveCSS('text-align', 'center');
    await expect(page.locator('#menu-btn')).toHaveCSS('border-top-left-radius', '50%');
    await expect(page.locator('#keys-btn')).toHaveCSS('border-top-left-radius', '50%');
    // A toggle's options are buttons, but square inside its rounded frame.
    const toggle = page.locator('.puzzle-toggle');
    await expect(toggle).toHaveCSS('border-top-left-radius', '4px');
    await expect(toggle.locator('.toggle-opt').first()).toHaveCSS('border-top-left-radius', '0px');
  });
}

// ---- Clue rows under print — every tool -----------------------------------------------

for (const tool of TOOLS) {
  // Each tool's print.css tightens its clue rows to fit the page. A screen rule that
  // outranks it on specificity silently undoes that, so print must actually differ.
  test(`[${tool.name}] clue rows print with tighter padding than on screen`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    const paddingTop = () => page.locator('.clue-item').first()
      .evaluate(el => parseFloat(getComputedStyle(el).paddingTop));
    const screen = await paddingTop();
    await page.emulateMedia({ media: 'print' });
    expect(await paddingTop()).toBeLessThan(screen);
  });
}

// ---- A doubled circle draws once — every tool -----------------------------------------
// docs/CROSS_TOOL_SPEC.md → "Cell styles". Every entry covering a circled cell lists the
// circle, so two entries name the same cell; the engines must still draw one circle per
// cell. The rebus fixtures already double one, except Crushword's, so both of its
// entries through cell (0,0) get one here.

for (const tool of TOOLS) {
  test(`[${tool.name}] no cell carries two circles (doubled styles draw once)`, async ({ page }) => {
    const out = buildVariant(tool.yamlPath('rebus'), puzzle => {
      if (tool.name !== 'crushword') return;
      puzzle.across[1].styles = { circle: [0] };
      puzzle.down[1].styles = { circle: [0] };
    }, 'doubled-circle', tool.tmpDir);
    await page.goto('file://' + out);
    await ready(tool, page);

    const centers = await page.$$eval('.style-circle', els => els.map(e => `${e.getAttribute('cx')},${e.getAttribute('cy')}`));
    // The fixture must really double a circle, or the dedupe path never runs and
    // this test passes without it: more positions are listed than circles drawn.
    const listed = await page.evaluate(() => {
      let n = 0;
      (function walk(v) {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') {
          if (v.styles && Array.isArray(v.styles.circle)) n += v.styles.circle.length;
          Object.values(v).forEach(walk);
        }
      })(window.PUZZLE_DATA);
      return n;
    });
    expect(centers.length).toBeGreaterThan(0);
    expect(listed).toBeGreaterThan(centers.length);
    expect(new Set(centers).size).toBe(centers.length);
  });
}

// ---- No phone layout on a desktop — shared code, one tool -----------------------------
// The other side of e2e/phone.spec.js: a desktop browser (not touch-first) gets no phone
// layout.

{
  const tool = byName('crushword');
  test(`[${tool.name}] a desktop browser gets no drawn keyboard, and the native one is left alone`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await expect(page.locator('#drawn-kb')).toHaveCount(0);
    await expect(page.locator('#hidden-input')).not.toHaveAttribute('inputmode', /.*/);
  });
}

// ---- Multi-letter cells stay centered — every tool ------------------------------------
// A multi-letter cell's text is drawn smaller (.len-* in shared/base.css; Crushword fits
// its own) and must stay on its cell as it shrinks. Each tool places its own letter
// elements, so each is looped. Measured by property — the letter's center inside its
// cell — not by recomputing a size.

for (const tool of TOOLS) {
  test(`[${tool.name}] a multi-letter cell's text stays centered in its cell while typing`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);

    // A cell away from the drawing's origin, where text shrinking toward it shows most.
    const cellId = await page.evaluate(() => {
      const letters = [...document.querySelectorAll('[id^="letter-"]')];
      return letters[Math.floor(letters.length / 2)].id.replace('letter-', 'cell-');
    });
    await page.locator('#' + cellId).click();
    const cap = tool.explicitCommit ? Math.min(3, await page.evaluate(() => window.PUZZLE_DATA.maxCellLetters)) : 3;
    if (!tool.explicitCommit) await page.keyboard.press('Enter');

    // Cells are tens of pixels wide; a letter shrinking toward the wrong point lands
    // tens of pixels from its cell.
    const TOLERANCE = 2;
    for (let n = 1; n <= cap; n++) {
      await page.locator('#hidden-input').fill('ABC'[n - 1]);
      const { cell, letter } = await page.evaluate(([c, l]) => {
        const box = id => document.getElementById(id).getBoundingClientRect();
        return { cell: box(c), letter: box(l) };
      }, [cellId, letterId(cellId)]);
      const cx = letter.x + letter.width / 2, cy = letter.y + letter.height / 2;
      const where = `after ${n} letters`;
      expect(cx, `letter center x ${where}`).toBeGreaterThan(cell.x - TOLERANCE);
      expect(cx, `letter center x ${where}`).toBeLessThan(cell.x + cell.width + TOLERANCE);
      expect(cy, `letter center y ${where}`).toBeGreaterThan(cell.y - TOLERANCE);
      expect(cy, `letter center y ${where}`).toBeLessThan(cell.y + cell.height + TOLERANCE);
    }
  });
}

// ---- Multi-letter cells shrink as drawn — every tool but Crushword -------------------
// The more letters a cell holds, the smaller its text (.len-* in shared/base.css), and it
// is drawn at that size. Measured as rendered, not as computed font-size: a browser's
// minimum font size clamps only what it draws, and a .len-long letter is a few user
// units. Firefox's rendered text box isn't in proportion to font-size, so the reference
// is the same text at the full size, scaled down to the computed one by a transform,
// which no minimum font size reaches. Crushword fits its letters to the cell
// instead (e2e/crushword.spec.js).

for (const tool of REBUS_TOOLS) {
  test(`[${tool.name}] a multi-letter cell's text is drawn smaller, at its computed size`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const cellId = await page.evaluate(() => {
      const letters = [...document.querySelectorAll('[id^="letter-"]')];
      return letters[Math.floor(letters.length / 2)].id.replace('letter-', 'cell-');
    });
    await page.locator('#' + cellId).click();
    await page.keyboard.press('Enter');
    const letter = page.locator('#' + letterId(cellId));

    await page.locator('#hidden-input').fill('A');
    const full = await letter.evaluate(el => getComputedStyle(el).fontSize);
    let previous = await letter.evaluate(el => el.getBoundingClientRect().height);
    for (const ch of 'BCD') {
      await page.locator('#hidden-input').fill(ch);
      const { height, reference } = await letter.evaluate((el, fullSize) => {
        const ref = el.cloneNode(true);
        ref.removeAttribute('id');
        ref.classList.remove('len-2', 'len-3', 'len-long');
        ref.style.fontSize = fullSize;
        ref.style.transform = `scale(${parseFloat(getComputedStyle(el).fontSize) / parseFloat(fullSize)})`;
        el.after(ref);
        const drawn = { height: el.getBoundingClientRect().height, reference: ref.getBoundingClientRect().height };
        ref.remove();
        return drawn;
      }, full);
      const where = `with ${(await letter.textContent()).length} letters`;
      expect(height, `drawn smaller ${where}`).toBeLessThan(previous);
      expect(Math.abs(height - reference), `drawn at its computed size ${where}`).toBeLessThan(0.5);
      previous = height;
    }
  });
}

// ---- Tab skips complete entries — every tool ------------------------------------------
// Tab lands on the next entry (Marching Bands: row) that still has an empty cell, at its
// first empty cell. docs/CROSS_TOOL_SPEC.md → "Tab / Shift+Tab entry navigation". Each
// adapter lists the cells of every entry in Tab order, as cell numbers; the entries it
// names share no cells, so filling one never fills another.

const TAB_ENTRIES = {
  spiral: d => { let n = 1; return d.inward.map(e => Array.from({ length: e.length }, () => n++)); },
  // Entries run consecutively round the ring, so a start is the running total mod N; the
  // entries of the second loop reuse loop 0's cells, so only E0..E2 are used here.
  'snake-charmer': d => {
    let p = 0;
    const N = d.entries.reduce((sum, e) => sum + e.length, 0) / 2;   // the ring's size: two loops
    return d.entries.map(e => Array.from({ length: e.length }, () => p++ % N));
  },
  'marching-bands': d => Array.from({ length: d.size }, (_, r) =>
    Array.from({ length: d.size }, (_, c) => r * d.size + c + 1).filter(n => d.letters[n - 1] !== null)),
  crushword: d => { const { order, cellsOf: cells } = buildEntryMaps(d.grid).across; return order.map(n => cells[n]); },
};

for (const tool of TOOLS) {
  test(`[${tool.name}] Tab and Shift+Tab skip complete entries and land on the first empty cell`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const [e0, e1, e2] = TAB_ENTRIES[tool.name](await page.evaluate(() => window.PUZZLE_DATA));
    const cell = n => page.locator(`#cell-${n}`);

    for (const n of [...e1, e2[0]]) {
      await activateCell(page, cell(n));
      await typeCommitted(tool, page, 'Z');
    }
    // The cursor on E0's first cell, reading the entries' way: Crushword opens down, and
    // a click keeps the direction, so it takes a "." to read across.
    await activateCell(page, cell(e0[0]));
    if (tool.explicitCommit && !await page.locator('#across-clues .clue-item.active-clue').count()) {
      await page.keyboard.press('.');
    }

    // E1 is complete, so Tab passes it; E2's first cell is filled, so it lands past it.
    await page.keyboard.press('Tab');
    expect(await activeCellNum(tool, page)).toBe(e2[1]);

    // Going back passes E1 too, to E0's first empty cell.
    await page.keyboard.press('Shift+Tab');
    expect(await activeCellNum(tool, page)).toBe(e0[0]);
  });
}

// ---- The help menu — every tool -------------------------------------------------------
// Check and Reveal for the cell, the clue and the puzzle (docs/CROSS_TOOL_SPEC.md → "Help
// menu and help record"). Where its button sits depends on each tool's layout, and each
// engine says whether its build is hashed.

for (const tool of TOOLS) {
  test(`[${tool.name}] #help-btn sits immediately left of #menu-btn and its panel opens below it`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    const help = await page.locator('#help-btn').boundingBox();
    const menu = await page.locator('#menu-btn').boundingBox();
    expect(help.x + help.width).toBeLessThanOrEqual(menu.x);
    expect(menu.x - (help.x + help.width)).toBeLessThanOrEqual(16);
    expect(Math.abs(help.y - menu.y)).toBeLessThanOrEqual(1);

    await page.locator('#help-btn').click();
    const panel = await page.locator('#help-panel').boundingBox();
    expect(panel.y).toBeGreaterThanOrEqual(help.y + help.height);
    await expect(page.locator('#help-btn')).toHaveAttribute('aria-expanded', 'true');
  });

  test(`[${tool.name}] a hashed build has no help menu and no Check cell`, async ({ page }) => {
    await page.goto('file://' + tool.paths.hashed);
    await ready(tool, page);

    await expect(page.locator('#help-btn')).toHaveCount(0);
    await expect(page.locator('#help-panel')).toHaveCount(0);
    await expect(page.locator('#check-btn')).toHaveCount(0);
  });
}

// ---- The menus — shared code, one tool ------------------------------------------------
// setupControls builds both menus the same way in every engine, and setupPopupMenu opens
// and closes them, so one tool covers their labels and how they open and close. The clue
// rows' noun is Marching Bands' own ("Check row"), which its spec covers.

{
  const tool = byName('crushword');
  const helpPanel = page => page.locator('#help-panel');
  const menuPanel = page => page.locator('#menu-panel');

  test(`[${tool.name}] the help rows read Check and Reveal cell, clue and puzzle, and the options menu holds only Clear puzzle`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await expect(helpPanel(page).locator('button')).toHaveText([
      'Check cell', 'Reveal cell', 'Check clue', 'Reveal clue', 'Check puzzle', 'Reveal puzzle',
    ]);
    await expect(menuPanel(page).locator('button')).toHaveText(['Clear puzzle']);
    await expect(menuPanel(page).locator('.menu-toggle')).toHaveCount(0);
  });

  test(`[${tool.name}] the help and options menus close each other, and typing closes the help menu`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    // Opening the options menu closes the help menu.
    await page.locator('#help-btn').click();
    await expect(helpPanel(page)).toBeVisible();
    await expect(page.locator('#hidden-input')).toBeFocused(); // a pointer open keeps focus on the puzzle
    await page.locator('#menu-btn').click();
    await expect(helpPanel(page)).toBeHidden();
    await expect(menuPanel(page)).toBeVisible();

    // Opening the help menu closes the options menu.
    await page.locator('#help-btn').click();
    await expect(menuPanel(page)).toBeHidden();
    await expect(helpPanel(page)).toBeVisible();

    // Typing closes the help menu.
    await page.keyboard.press('KeyA');
    await expect(helpPanel(page)).toBeHidden();
  });

  test(`[${tool.name}] the options menu closes on a click outside it, on Escape, and once Clear is confirmed`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const firstLetter = page.locator('#' + letterId(tool.firstCellId));

    // A click outside, at a viewport corner, clear of #menu-btn (top right) and the panel
    // below it. It leaves focus on the puzzle, so typing lands.
    await page.click('#menu-btn');
    await expect(menuPanel(page)).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(menuPanel(page)).toBeHidden();
    await page.keyboard.type('A');
    await expect(firstLetter).toHaveText('A');

    // Escape.
    await page.click('#menu-btn');
    await page.keyboard.press('Escape');
    await expect(menuPanel(page)).toBeHidden();

    // A confirmed Clear.
    await page.click('#menu-btn');
    await page.locator('#clear-btn').click();   // arms
    await page.locator('#clear-btn').click();   // confirms
    await expect(menuPanel(page)).toBeHidden();
  });

  test(`[${tool.name}] typing with the options menu open types into the puzzle and closes the menu`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const firstLetter = page.locator('#' + letterId(tool.firstCellId));

    // Typing on a menu just opened, after a bare modifier, which is not typing.
    await page.click('#menu-btn');
    await page.keyboard.press('Shift');
    await expect(menuPanel(page)).toBeVisible();
    await page.keyboard.type('A');
    await expect(firstLetter).toHaveText('A');
    await expect(menuPanel(page)).toBeHidden();

    // Typing after a click inside the panel, on no row.
    await page.click('#menu-btn');
    await menuPanel(page).click({ position: { x: 2, y: 2 } });
    await page.keyboard.type('B');
    await expect(firstLetter).toHaveText('AB');
    await expect(menuPanel(page)).toBeHidden();
  });

  // The label reservation in shared/base.css (`[data-reserve]::after`).
  test(`[${tool.name}] arming Clear or Reveal puzzle leaves its menu the same size`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    for (const [button, row, panel] of [['#menu-btn', '#clear-btn', '#menu-panel'], ['#help-btn', '#reveal-puzzle-btn', '#help-panel']]) {
      await page.locator(button).click();
      const before = await page.locator(panel).boundingBox();
      await page.locator(row).click();
      await expect(page.locator(row)).toHaveText('Are you sure?');
      expect(await page.locator(panel).boundingBox(), row).toEqual(before);
      await page.keyboard.press('Escape');
    }
  });
}

// ---- Locked cells — every tool, and Backspace and Enter on the rebus tools ------------
// docs/CROSS_TOOL_SPEC.md → "Locked cells". makeCellStore's isLocked holds the rule, and
// each engine's key handlers consult it.

for (const tool of TOOLS) {
  const letterOf = cellId => '#' + letterId(cellId);

  test(`[${tool.name}] typing on a revealed cell keeps its letter and advances`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#reveal-btn');
    const answer = await page.locator(letterOf(tool.markCellId)).textContent();
    await page.keyboard.press(answer === 'Q' ? 'KeyZ' : 'KeyQ');
    await expect(page.locator(letterOf(tool.markCellId))).toHaveText(answer);
    await expect(page.locator('#' + tool.markCellId)).toHaveAttribute('data-mark', 'revealed');
    await expect(page.locator('#' + tool.markCellId)).not.toHaveClass(/\bactive-cell\b/);
    // The letter is dropped, not carried on into the next cell.
    const next = await page.locator(`${cellsOf(tool)}.active-cell`).getAttribute('id');
    await expect(page.locator(letterOf(next))).toHaveText('');
  });

  test(`[${tool.name}] a checked cell is locked too`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const answer = await answerOf(tool, page, tool.markCellId);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await typeCommitted(tool, page, answer);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#check-btn');
    await expect(page.locator('#' + tool.markCellId)).toHaveAttribute('data-mark', 'checked');
    await page.keyboard.press(answer === 'Q' ? 'KeyZ' : 'KeyQ');
    await expect(page.locator(letterOf(tool.markCellId))).toHaveText(answer);
    await expect(page.locator('#' + tool.markCellId)).toHaveAttribute('data-mark', 'checked');
  });

  test(`[${tool.name}] Space on a locked cell advances without clearing it`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#reveal-btn');
    const answer = await page.locator(letterOf(tool.markCellId)).textContent();
    await page.keyboard.press('Space');
    await expect(page.locator(letterOf(tool.markCellId))).toHaveText(answer);
    await expect(page.locator('#' + tool.markCellId)).toHaveAttribute('data-mark', 'revealed');
    await expect(page.locator('.mark-layer .mark-revealed')).toHaveCount(1);
    await expect(page.locator('#' + tool.markCellId)).not.toHaveClass(/\bactive-cell\b/);
  });

  test(`[${tool.name}] Clear still empties a locked cell and removes its flag`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#reveal-btn');
    await page.click('#menu-btn');
    await page.click('#clear-btn');
    await page.click('#clear-btn'); // second click confirms
    await expect(page.locator(letterOf(tool.markCellId))).toHaveText('');
    await expect(page.locator('#' + tool.markCellId)).not.toHaveAttribute('data-mark');
    await expect(page.locator('.mark-layer .mark-shape')).toHaveCount(0);
  });
}

for (const tool of REBUS_TOOLS) {
  // Type five cells, reveal the second, then Backspace from the fifth: each press clears
  // and steps back, except over the locked cell.
  test(`[${tool.name}] Backspace walks back over a revealed cell without clearing it`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const f = numOf(tool.firstCellId);
    const letter = n => page.locator(`#letter-${n}`);
    await page.keyboard.type('STONE');
    await page.locator(`#cell-${f + 1}`).click();
    await clickHelpRow(page, '#reveal-btn');
    const t = await letter(f + 1).textContent();
    await page.locator(`#cell-${f + 4}`).click();

    const steps = [
      { at: f + 4, cleared: f + 4 },
      { at: f + 3, cleared: f + 3 },
      { at: f + 2, cleared: f + 2 },
      { at: f + 1, cleared: null },
      { at: f,     cleared: f },
    ];
    for (const { at, cleared } of steps) {
      await page.keyboard.press('Backspace');
      expect(await activeCellNum(tool, page)).toBe(at);
      if (cleared !== null) await expect(letter(cleared)).toHaveText('');
      await expect(letter(f + 1)).toHaveText(t);
    }
    await expect(page.locator(`#cell-${f + 1}`)).toHaveAttribute('data-mark', 'revealed');
  });

  test(`[${tool.name}] Backspace passes two adjacent locked cells`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const f = numOf(tool.firstCellId);
    await page.keyboard.type('ABCD');
    for (const n of [f + 1, f + 2]) {
      await page.locator(`#cell-${n}`).click();
      await clickHelpRow(page, '#reveal-btn');
    }
    await page.locator(`#cell-${f + 3}`).click();
    await page.keyboard.press('Backspace'); // clears D in place
    for (const at of [f + 2, f + 1, f]) {
      await page.keyboard.press('Backspace');
      expect(await activeCellNum(tool, page)).toBe(at);
    }
    await expect(page.locator(`#letter-${f}`)).toHaveText('');
    for (const n of [f + 1, f + 2]) {
      await expect(page.locator(`#cell-${n}`)).toHaveAttribute('data-mark', 'revealed');
    }
  });

  test(`[${tool.name}] Enter does nothing on a locked cell, and #rebus-btn is disabled there`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#reveal-btn');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cell.composing')).toHaveCount(0);
    await expect(page.locator('#rebus-btn')).toBeDisabled();
    await expect(page.locator('#rebus-btn')).toHaveText('Rebus');
    // Moving to an unlocked cell enables it again.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#rebus-btn')).toBeEnabled();
  });
}

// ---- Wrong marks: a slash until the cell is edited — every tool -----------------------
// docs/CROSS_TOOL_SPEC.md → "Cell marks"

for (const tool of TOOLS) {
  const slashes = page => page.locator('.mark-layer .mark-wrong');
  // Types a wrong letter into the mark cell and checks it, leaving the cursor there.
  async function checkWrong(page) {
    await activateCell(page, page.locator('#' + tool.markCellId));
    await typeCommitted(tool, page, wrongFor(await answerOf(tool, page, tool.markCellId)));
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#check-btn');
    await expect(page.locator('#' + tool.markCellId)).toHaveAttribute('data-mark', 'wrong');
  }

  test(`[${tool.name}] Check on a wrong cell draws a slash that survives moving away and a reload`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await checkWrong(page);
    await expect(slashes(page)).toHaveCount(1);
    await page.locator('#' + tool.sameEntryCellId).click();
    await expect(slashes(page)).toHaveCount(1);
    await page.reload();
    await ready(tool, page);
    await expect(page.locator('#' + tool.markCellId)).toHaveAttribute('data-mark', 'wrong');
    await expect(slashes(page)).toHaveCount(1);
  });

  test(`[${tool.name}] typing in a slashed cell removes the slash`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await checkWrong(page);
    await page.keyboard.press('KeyX');
    await expect(page.locator('#' + tool.markCellId)).not.toHaveAttribute('data-mark');
    await expect(slashes(page)).toHaveCount(0);
  });

  test(`[${tool.name}] Check cell is disabled on a slashed cell; Reveal turns it into a flag`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await checkWrong(page);
    await expect(page.locator('#check-btn')).toBeDisabled();
    await expect(page.locator('#reveal-btn')).toBeEnabled();
    await clickHelpRow(page, '#reveal-btn');
    await expect(page.locator('#' + tool.markCellId)).toHaveAttribute('data-mark', 'revealed');
    await expect(slashes(page)).toHaveCount(0);
    await expect(page.locator('.mark-layer .mark-revealed')).toHaveCount(1);
  });
}

// ---- Reveal cell — every tool ---------------------------------------------------------
// Fills the active cell with its answer (unless it already holds it) and marks it
// revealed, which locks it. It is a row of the help menu beside Check cell and
// counts one reveal per use (docs/CROSS_TOOL_SPEC.md → "Help menu and help record").

for (const tool of TOOLS) {
  const letterEl = page => page.locator('#' + letterId(tool.markCellId));

  test(`[${tool.name}] Reveal cell fills an empty cell, marks it correct, and is then disabled`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.markCellId);
    const expected = await answerOf(tool, page, tool.markCellId);

    await activateCell(page, cell);
    await expect(page.locator('#reveal-btn')).toBeEnabled();

    await clickHelpRow(page, '#reveal-btn');
    await expect(letterEl(page)).toHaveText(expected);
    await expect(cell).toHaveAttribute('data-mark', 'revealed');
    await expect(letterEl(page)).toHaveAttribute('data-mark', 'revealed');
    await expect(page.locator('#reveal-btn')).toBeDisabled();
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  test(`[${tool.name}] Reveal cell replaces a wrong letter`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.markCellId);
    const expected = await answerOf(tool, page, tool.markCellId);
    const wrong = wrongFor(expected);

    await activateCell(page, cell);
    await typeCommitted(tool, page, wrong);
    await cell.click();
    await expect(letterEl(page)).toHaveText(wrong);

    await clickHelpRow(page, '#reveal-btn');
    await expect(letterEl(page)).toHaveText(expected);
    await expect(cell).toHaveAttribute('data-mark');
  });

  test(`[${tool.name}] Reveal cell fills a rebus cell with every letter of its answer`, async ({ page }) => {
    await page.goto('file://' + tool.paths.rebus);
    await ready(tool, page);
    const i = tool.rebusAnswers.findIndex(cell => cell !== null && cell.length > 1);
    const id = cellIdAt(tool.name, i);

    await page.locator('#' + id).click();
    await clickHelpRow(page, '#reveal-btn');
    await expect(page.locator('#' + letterId(id))).toHaveText(tool.rebusAnswers[i].toUpperCase());
    await expect(page.locator('#' + id)).toHaveAttribute('data-mark');
  });

  test(`[${tool.name}] a reveal is counted, saved with the cell, and survives a reload`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.markCellId);
    const other = page.locator('#' + tool.sameEntryCellId);

    // One cell checked, another revealed: both marks and both counts are saved.
    await activateCell(page, cell);
    await typeCommitted(tool, page, await answerOf(tool, page, tool.markCellId));
    await activateCell(page, cell);
    await clickHelpRow(page, '#check-btn');
    await other.click();
    await clickHelpRow(page, '#reveal-btn');
    await expect(cell).toHaveAttribute('data-mark', 'checked');
    await expect(other).toHaveAttribute('data-mark', 'revealed');
    const saved = await readSave(page);
    assert.deepEqual(saved.help, { checks: 1, reveals: 1 });
    assert.equal(Object.keys(saved.marks).length, 2);

    await page.reload();
    await ready(tool, page);
    await expect(cell).toHaveAttribute('data-mark', 'checked');
    await expect(other).toHaveAttribute('data-mark', 'revealed');
    assert.deepEqual((await readSave(page)).help, { checks: 1, reveals: 1 });
  });

  test(`[${tool.name}] Clear puzzle zeroes the reveal count`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.markCellId);

    await activateCell(page, cell);
    await clickHelpRow(page, '#reveal-btn');
    await page.click('#menu-btn');
    await page.click('#clear-btn');
    await page.click('#clear-btn'); // second click confirms
    await expect(cell).not.toHaveAttribute('data-mark');

    await activateCell(page, cell);
    await clickHelpRow(page, '#reveal-btn');
    assert.deepEqual((await readSave(page)).help, { checks: 0, reveals: 1 });
  });

  // The commonest way to finish with Reveal: fill the board, get the done-wrong banner,
  // then reveal the wrong cell, which completes the board through makeHelpActions'
  // revealSet.
  test(`[${tool.name}] a board finished by Reveal cell reloads solved, and completes only once`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const completions = await recordCompletions(page);

    const firstId = await fillFirstWrong(tool, page);
    await expect(page.locator('#done-wrong')).toBeVisible();

    await page.locator('#' + firstId).click();
    await clickHelpRow(page, '#reveal-btn');
    await expect.poll(async () => (await completions()).length).toBe(1);

    await page.reload();
    await ready(tool, page);
    await expect(page.locator('#done-wrong')).toBeHidden();
    await expect(page.locator(tool.board)).toHaveClass(/\bsolved\b/);
    await expect(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(1);
    await expect(page.locator('#' + firstId)).toHaveAttribute('data-mark', 'revealed');

    // The latch is sealed on reload, so typing on the solved board announces nothing.
    await page.keyboard.press('KeyA');
    expect(await completions()).toEqual([]);
    await expect(page.locator('#congrats-dialog')).toBeHidden();
  });

  // Reveal on a cell just typed right, with no Enter, so that in Crushword it is still
  // composing (revealCells).
  test(`[${tool.name}] Reveal cell on a cell just typed right marks it revealed and keeps its letter`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.markCellId);
    const answer = await answerOf(tool, page, tool.markCellId);

    await activateCell(page, cell);
    await page.locator('#hidden-input').fill(answer);
    await activateCell(page, cell);   // the rebus tools advance past it; Crushword stays
    await clickHelpRow(page, '#reveal-btn');
    await expect(cell).toHaveAttribute('data-mark', 'revealed');
    await expect(letterEl(page)).toHaveText(answer);
  });

  test(`[${tool.name}] Reveal puzzle keeps checked and revealed apart`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.markCellId);
    const other = page.locator('#' + tool.sameEntryCellId);

    await activateCell(page, cell);
    await typeCommitted(tool, page, await answerOf(tool, page, tool.markCellId));
    await activateCell(page, cell);
    await clickHelpRow(page, '#check-btn');
    await other.click();
    await clickHelpRow(page, '#reveal-btn');
    await page.locator('#help-btn').click();
    await page.locator('#reveal-puzzle-btn').click(); // arms
    await page.locator('#reveal-puzzle-btn').click(); // confirms
    await expect(cell).toHaveAttribute('data-mark', 'checked');
    await expect(other).toHaveAttribute('data-mark', 'revealed');
    await expect(page.locator(cellsOf(tool) + ':not([data-mark])')).toHaveCount(0);
  });

  // The flag is drawn by the mark layer (setupMarkLayer), clipped to the cell it marks.
  const flags = page => page.locator('.mark-layer .mark-revealed');

  test(`[${tool.name}] Reveal cell draws one flag clipped to that cell`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const cell = page.locator('#' + tool.markCellId);
    await activateCell(page, cell);
    await expect(flags(page)).toHaveCount(0);
    await clickHelpRow(page, '#reveal-btn');
    await expect(flags(page)).toHaveCount(1);
    const n = tool.markCellId.replace('cell-', '');
    await expect(flags(page)).toHaveAttribute('clip-path', `url(#mark-clip-${n})`);
    await expect(flags(page).locator('.mark-flag')).toBeVisible();
    // A checked cell draws no shape: its mark is the letter's color.
    await expect(page.locator('.mark-layer .mark-shape')).toHaveCount(1);
  });

  test(`[${tool.name}] Clear removes every flag`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#reveal-btn');
    await page.locator('#' + tool.sameEntryCellId).click();
    await clickHelpRow(page, '#reveal-btn');
    await expect(flags(page)).toHaveCount(2);

    await page.click('#menu-btn');
    await page.click('#clear-btn');
    await page.click('#clear-btn'); // second click confirms
    await expect(flags(page)).toHaveCount(0);
  });

  test(`[${tool.name}] the flag is hidden in print`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await activateCell(page, page.locator('#' + tool.markCellId));
    await clickHelpRow(page, '#reveal-btn');
    await expect(flags(page)).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.mark-layer')).toBeHidden();
  });
}

// Revealing every cell by hand, one Reveal each, completes the board once. The rule is
// the shared completion path's, so one board covers it, the smallest: Snake Charmer's
// circle-8. Each engine's own reveal-to-completion wiring is covered by "a board finished
// by Reveal cell reloads solved" above.
{
  const tool = byName('snake-charmer');
  test(`[${tool.name}] revealing every cell completes the puzzle once, reporting the reveals`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const completions = await recordCompletions(page);
    const ids = await page.locator(cellsOf(tool)).evaluateAll(els => els.map(e => e.id));

    for (const id of ids) {
      await page.locator('#' + id).click();
      await clickHelpRow(page, '#reveal-btn');
    }

    await expect.poll(async () => (await completions()).length).toBe(1);
    const [detail] = await completions();
    expect(detail.reveals).toBe(ids.length);
    expect(detail.checks).toBe(0);
    await expect(page.locator('#congrats-dialog')).toBeVisible();
  });

  // A save from before a solve stopped marking every cell checked must still restore
  // solved, and sealed.
  test(`[${tool.name}] a save whose cells are all checked restores solved`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await fillBoard(page);
    await expect(page.locator(tool.board)).toHaveClass(/\bsolved\b/);
    await rewriteSaveOnNextLoad(page, saved => {
      saved.marks = Object.fromEntries(Object.keys(saved.letters).map(k => [k, 'checked']));
    });
    const completions = await recordCompletions(page);
    await page.reload();
    await ready(tool, page);
    const total = await page.locator(cellsOf(tool)).count();
    await expect(page.locator(tool.board)).toHaveClass(/\bsolved\b/);
    await expect(page.locator(cellsOf(tool) + '[data-mark="checked"]')).toHaveCount(total);
    await expect(page.locator('#done-wrong')).toBeHidden();
    for (const id of ['#check-btn', '#reveal-btn', '#check-puzzle-btn', '#reveal-puzzle-btn']) {
      await expect(page.locator(id)).toBeDisabled();
    }
    const letter = page.locator('#' + letterId(tool.markCellId));
    const before = await letter.textContent();
    await page.keyboard.press('KeyQ');
    await expect(letter).toHaveText(before);
    expect(await completions()).toEqual([]);
  });
}

// ---- Check clue and Reveal clue — every tool ------------------------------------------
// They act on the active clue's cells: its entry, or in Marching Bands its row or band
// (whose entry boundaries stay hidden). Each counts one check or one reveal, and only if
// something ran (docs/CROSS_TOOL_SPEC.md → "Help menu and help record").

for (const tool of TOOLS) {
  // The active clue's cells: the highlighted entry plus the active cell, which some
  // engines leave out of the highlight.
  const clueIds = page => page.evaluate(sel => Array.from(document.querySelectorAll(
    `${sel}.active-entry, ${sel}.active-cell`)).map(e => e.id), cellsOf(tool));

  test(`[${tool.name}] Reveal clue fills and marks every cell of the active clue, and no other`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const ids = await clueIds(page);
    expect(ids.length).toBeGreaterThan(1);

    await clickHelpRow(page, '#reveal-clue-btn');

    for (const id of ids) await expect(page.locator('#' + id)).toHaveAttribute('data-mark');
    await expect(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(ids.length);
    assert.deepEqual((await readSave(page)).help, { checks: 0, reveals: 1 });
    await expect(page.locator('#reveal-clue-btn')).toBeDisabled();
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  test(`[${tool.name}] Check clue marks the clue's right cells checked and the wrong one wrong, flashes it, and counts one check`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const firstId = await fillFirstWrong(tool, page);
    await page.locator('#' + firstId).click();
    const ids = await clueIds(page);
    expect(ids).toContain(firstId);
    await page.evaluate(() => localStorage.clear());

    await clickHelpRow(page, '#check-clue-btn');

    await expect(page.locator('#' + firstId)).toHaveAttribute('data-mark', 'wrong');
    await expect(page.locator(cellsOf(tool) + '[data-mark="checked"]')).toHaveCount(ids.length - 1);
    for (const id of ids.filter(i => i !== firstId)) {
      await expect(page.locator('#' + id)).toHaveAttribute('data-mark', 'checked');
    }
    await expect(page.locator('.flash-wrong-overlay').first()).toBeAttached();
    const saved = await readSave(page);
    assert.deepEqual(saved.help, { checks: 1, reveals: 0 });
    assert.equal(Object.keys(saved.marks).length, ids.length);
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  test(`[${tool.name}] Reveal clue that finishes the board saves it solved and completes once`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const completions = await recordCompletions(page);
    const total = await page.locator(cellsOf(tool)).count();
    const firstId = await fillFirstWrong(tool, page);
    await page.locator('#' + firstId).click();

    await clickHelpRow(page, '#reveal-clue-btn');
    await expect.poll(async () => (await completions()).length).toBe(1);
    expect((await completions())[0].reveals).toBe(1);

    await page.reload();
    await ready(tool, page);
    await expect(page.locator('#done-wrong')).toBeHidden();
    await expect(page.locator(tool.board)).toHaveClass(/\bsolved\b/);
    // Only the clue's cells were revealed; the rest were typed and stay unmarked.
    const revealed = await page.locator(cellsOf(tool) + '[data-mark="revealed"]').count();
    expect(revealed).toBeGreaterThan(0);
    expect(revealed).toBeLessThan(total);
  });
}

// ---- Check puzzle and Reveal puzzle — every tool --------------------------------------
// They act on every cell. Reveal puzzle discards the solver's effort, so it arms on the
// first click ("Are you sure?", as Clear puzzle does) and acts on the second.

for (const tool of TOOLS) {
  test(`[${tool.name}] on an empty board the Check rows are disabled, the Reveal rows are not, and nothing is saved`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await expect(page.locator('#check-clue-btn')).toBeDisabled();
    await expect(page.locator('#reveal-clue-btn')).toBeEnabled();
    await expect(page.locator('#check-puzzle-btn')).toBeDisabled();
    await expect(page.locator('#reveal-puzzle-btn')).toBeEnabled();
    assert.equal(await page.evaluate(() => localStorage.length), 0);
  });

  test(`[${tool.name}] Check puzzle checks every right cell, slashes and flashes the wrong one, and counts one check`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const total = await page.locator(cellsOf(tool)).count();
    const firstId = await fillFirstWrong(tool, page);
    await expect(page.locator('#check-puzzle-btn')).toBeEnabled();
    await page.evaluate(() => localStorage.clear());

    await clickHelpRow(page, '#check-puzzle-btn');

    await expect(page.locator(cellsOf(tool) + '[data-mark="checked"]')).toHaveCount(total - 1);
    await expect(page.locator('#' + firstId)).toHaveAttribute('data-mark', 'wrong');
    await expect(page.locator('.mark-layer .mark-wrong')).toHaveCount(1);
    await expect(page.locator('.flash-wrong-overlay').first()).toBeAttached();
    assert.deepEqual((await readSave(page)).help, { checks: 1, reveals: 0 });
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  test(`[${tool.name}] confirming Reveal puzzle completes the puzzle once, saved solved`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    const completions = await recordCompletions(page);
    const total = await page.locator(cellsOf(tool)).count();

    await page.locator('#help-btn').click();
    await page.locator('#reveal-puzzle-btn').click(); // arms
    await page.locator('#reveal-puzzle-btn').click(); // confirms

    await expect.poll(async () => (await completions()).length).toBe(1);
    const [detail] = await completions();
    expect(detail.reveals).toBe(1);
    expect(detail.checks).toBe(0);
    await expect(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(total);
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#reveal-puzzle-btn')).toBeDisabled();
    await expect(page.locator('#check-puzzle-btn')).toBeDisabled();

    await page.reload();
    await ready(tool, page);
    await expect(page.locator('#done-wrong')).toBeHidden();
    await expect(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(total);
  });
}

// ---- Armed rows and menu focus — shared code, one tool --------------------------------
// setupArmedButton arms Clear and Reveal puzzle, and setupControls disarms each when its
// menu closes (setupArmedButton says why). The label checks use a short timeout because
// the arm also lapses by itself, which a default-length retry would wait out.

{
  const tool = byName('crushword');

  test(`[${tool.name}] Reveal puzzle arms on the first click, changes nothing, and lapses`, async ({ page }) => {
    // A fake clock, paused once the page is ready, so the 3s lapse happens only when
    // fast-forwarded below, not waited out. Nothing else here depends on time.
    await page.clock.install();
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    await page.locator('#help-btn').click();
    await page.locator('#reveal-puzzle-btn').click();

    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Are you sure?');
    await expect(page.locator('#help-panel')).toBeVisible(); // arming keeps the menu open
    await expect(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(0);
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    // The unit test in shared/test/engine-chrome.armed-button.test.js pins the 3s; this
    // checks the wiring.
    await page.clock.fastForward(3000);
    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Reveal puzzle');
  });

  test(`[${tool.name}] Reveal puzzle disarms when the help menu closes`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    await page.locator('#help-btn').click();
    await page.locator('#reveal-puzzle-btn').click();
    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Are you sure?');
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-panel')).toBeHidden();

    await page.locator('#help-btn').click();
    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Reveal puzzle', { timeout: 1000 });
    await page.locator('#reveal-puzzle-btn').click(); // one click arms again, nothing more
    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Are you sure?');
    await expect(page.locator(cellsOf(tool) + '[data-mark]')).toHaveCount(0);
  });

  test(`[${tool.name}] Reveal puzzle disarms when another row is used`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    await page.locator('#help-btn').click();
    await page.locator('#reveal-puzzle-btn').click();
    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Are you sure?');
    await page.locator('#reveal-btn').click(); // Reveal cell, which closes the panel

    await page.locator('#help-btn').click();
    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Reveal puzzle', { timeout: 1000 });
  });

  test(`[${tool.name}] Clear puzzle disarms when the options menu closes`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    await page.locator('#menu-btn').click();
    await page.locator('#clear-btn').click();
    await expect(page.locator('#clear-btn')).toHaveText('Are you sure?');
    await page.keyboard.press('Escape');
    await expect(page.locator('#menu-panel')).toBeHidden();

    await page.locator('#menu-btn').click();
    await expect(page.locator('#clear-btn')).toHaveText('Clear puzzle', { timeout: 1000 });
  });

  // A click on a disabled row, or on the panel's padding, lands on no control. It must
  // not take focus from the puzzle: typing straight afterwards has to reach it.
  test(`[${tool.name}] clicking a disabled row or the panel's padding keeps focus on the puzzle`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);

    await page.locator('#help-btn').click();
    await expect(page.locator('#check-puzzle-btn')).toBeDisabled(); // an empty board
    await page.locator('#check-puzzle-btn').click({ force: true });
    await expect(page.locator('#hidden-input')).toBeFocused();
    await page.locator('#help-panel').click({ position: { x: 2, y: 2 } });
    await expect(page.locator('#hidden-input')).toBeFocused();
    await expect(page.locator('#help-panel')).toBeVisible(); // neither click closes it

    await page.locator('#menu-btn').click();
    await page.locator('#menu-panel').click({ position: { x: 2, y: 2 } });
    await expect(page.locator('#hidden-input')).toBeFocused();
  });
}

// ---- The clue bar's gutter — Spiral and Snake Charmer ---------------------------------
// The clue bar reserves its right gutter for the buttons that share its band: ☰ alone
// (60px), or ☰ and the help button (100px). A hashed page has no help button, so it keeps
// the narrower gutter and its clues wrap no earlier than they must. Marching Bands has no
// bar, and Crushword's shows only in the phone layout.
for (const tool of [byName('spiral'), byName('snake-charmer')]) {
  test(`[${tool.name}] the clue bar's right gutter fits the help button only when there is one`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await expect(page.locator('#active-clue-bar')).toHaveCSS('padding-right', '100px');

    await page.goto('file://' + tool.paths.hashed);
    await ready(tool, page);
    await expect(page.locator('#active-clue-bar')).toHaveCSS('padding-right', '60px');
  });
}

// ---- Keyboard route to the menus ------------------------------------------------------
// Escape steps out of the puzzle onto the page's buttons, where native Tab works
// (docs/CROSS_TOOL_SPEC.md → "Escape — leaving the puzzle"). It is shared code
// (setupKeydown, setupPopupMenu), so it runs on Crushword; only each engine's shortcuts
// table, its own list, is checked on every tool.

for (const tool of TOOLS) {
  test(`[${tool.name}] the shortcuts table lists Esc`, async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.locator('#keys-btn').click();
    const row = page.locator('#keys-overlay tr').filter({ has: page.locator('kbd', { hasText: /^Esc$/ }) });
    await expect(row.locator('td').nth(1)).toHaveText('Go to the menus');
  });
}

// Playwright's WebKit on macOS honors Safari's "Press Tab to highlight each item" setting
// and so skips buttons on Tab; on Linux it tabs to them.
const MAC_WEBKIT_NO_TAB = 'macOS WebKit does not Tab to buttons';

{
  const tool = byName('crushword');

  test('[crushword] Escape moves focus from the puzzle to the help button, and Escape again returns it', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-btn')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  test('[crushword] in a hashed build Escape lands on the options button', async ({ page }) => {
    await page.goto('file://' + tool.paths.hashed);
    await ready(tool, page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#menu-btn')).toBeFocused();
  });

  test('[crushword] Tab from the help button reaches the options button, then the shortcuts button', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit' && process.platform === 'darwin', MAC_WEBKIT_NO_TAB);
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await expect(page.locator('#menu-btn')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#keys-btn')).toBeFocused();
  });

  test('[crushword] Escape with a mouse-opened menu closes it and leaves focus on the puzzle', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.locator('#help-btn').click();
    await expect(page.locator('#help-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#hidden-input')).toBeFocused();
    await expect(page.locator('#help-btn')).not.toBeFocused();
  });

  test('[crushword] Escape in the shortcuts dialog closes it and leaves focus on the puzzle', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.locator('#keys-btn').click();
    await expect(page.locator('#keys-overlay')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#keys-overlay')).toBeHidden();
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  // On a fresh board Check cell and Check clue are disabled; the Reveal rows are not.
  async function openHelpByKeyboard(page) {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await expect(page.locator('#help-panel')).toBeVisible();
  }

  test('[crushword] Enter on the help button opens the menu with focus on its first enabled row', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await expect(page.locator('#reveal-btn')).toBeFocused();
    await expect(page.locator('#help-btn')).toHaveAttribute('aria-expanded', 'true');
  });

  test('[crushword] arrow keys move between enabled rows and wrap; Home and End jump', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#reveal-clue-btn')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('#reveal-btn')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('#reveal-puzzle-btn')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(page.locator('#reveal-btn')).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.locator('#reveal-puzzle-btn')).toBeFocused();
  });

  test('[crushword] ArrowDown on the help button opens the menu too', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#help-panel')).toBeVisible();
    await expect(page.locator('#reveal-btn')).toBeFocused();
  });

  test('[crushword] Escape in an open menu closes it and focuses its button', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#help-btn')).toBeFocused();
  });

  test('[crushword] Tab in an open menu closes it and moves focus on', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit' && process.platform === 'darwin', MAC_WEBKIT_NO_TAB);
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.keyboard.press('Tab');
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#menu-btn')).toBeFocused();
  });

  test('[crushword] Enter on a row acts, closes the menu and returns focus to the puzzle', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.keyboard.press('Enter');
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#hidden-input')).toBeFocused();
    await expect(page.locator('.cell-letter').filter({ hasText: /./ })).toHaveCount(1);
  });

  test('[crushword] a letter typed in an open menu neither closes it nor reaches the grid', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    const before = await page.evaluate(() => document.getElementById('hidden-input').value);
    await page.keyboard.press('KeyQ');
    await expect(page.locator('#help-panel')).toBeVisible();
    await expect(page.locator('#reveal-btn')).toBeFocused();
    expect(await page.evaluate(() => document.getElementById('hidden-input').value)).toBe(before);
    await expect(page.locator('.cell-letter').filter({ hasText: /./ })).toHaveCount(0);
  });

  test('[crushword] menu rows carry menu-item roles', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await expect(page.locator('#reveal-btn')).toHaveAttribute('role', 'menuitem');
    await expect(page.locator('#clear-btn')).toHaveAttribute('role', 'menuitem');
  });

  test('[crushword] Clear from the keyboard: Enter arms and keeps focus, Enter again clears and returns focus to the puzzle', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit' && process.platform === 'darwin', MAC_WEBKIT_NO_TAB);
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.keyboard.press('KeyA');
    await expect(page.locator('.cell-letter').filter({ hasText: /./ })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await expect(page.locator('#menu-btn')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#clear-btn')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#clear-btn')).toHaveText('Are you sure?');
    await expect(page.locator('#clear-btn')).toBeFocused();
    await expect(page.locator('#menu-panel')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#menu-panel')).toBeHidden();
    await expect(page.locator('#hidden-input')).toBeFocused();
    await expect(page.locator('.cell-letter').filter({ hasText: /./ })).toHaveCount(0);
  });

  test('[crushword] Reveal puzzle from the keyboard arms, then reveals', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.keyboard.press('End');
    await expect(page.locator('#reveal-puzzle-btn')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#reveal-puzzle-btn')).toHaveText('Are you sure?');
    await expect(page.locator('#reveal-puzzle-btn')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#help-panel')).toBeHidden();
    const cells = await page.locator('.cell-letter').count();
    await expect(page.locator('.cell-letter').filter({ hasText: /./ })).toHaveCount(cells);
  });

  test('[crushword] Escape with a modifier, or one that ends IME composition, leaves focus on the puzzle', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    for (const chord of ['Shift+Escape', 'Alt+Escape', 'Control+Escape']) {
      await page.keyboard.press(chord);
      await expect(page.locator('#hidden-input'), chord).toBeFocused();
    }
    await page.evaluate(() => document.getElementById('hidden-input').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })));
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  test('[crushword] a keyboard open of the help menu does nothing while every row is disabled', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // Reveal puzzle: confirmed, so every cell is correct
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#congrats-dialog')).toBeVisible(); // a revealed finish still celebrates
    await page.keyboard.press('Escape');
    await expect(page.locator('#congrats-dialog')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-btn')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#help-panel')).toBeHidden();
    await expect(page.locator('#help-btn')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#help-btn')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  // Closing a dialog can restore focus to the row that opened it, after its menu has
  // closed; the browser drops focus from a hidden element only at its next frame.
  test('[crushword] keys pressed while focus is still on a row of a closed menu act as if on the puzzle', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.evaluate(() => {
      const row = document.activeElement;
      document.getElementById('help-panel').hidden = true;
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await expect(page.locator('#help-btn')).toBeFocused();
  });

  test('[crushword] a letter typed while focus is still on a row of a closed menu reaches the grid', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await openHelpByKeyboard(page);
    await page.evaluate(() => {
      const row = document.activeElement;
      document.getElementById('help-panel').hidden = true;
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    await expect(page.locator('#hidden-input')).toBeFocused();
  });

  test('[crushword] Escape while focus is still on a button of a just-closed dialog goes to the menus', async ({ page }) => {
    await page.goto('file://' + tool.paths.plain);
    await ready(tool, page);
    await page.evaluate(() => {
      const dialog = document.getElementById('keys-overlay');
      const btn = document.getElementById('keys-close');
      dialog.show(); // non-modal, so the page stays live behind it
      btn.focus();
      dialog.removeAttribute('open'); // hidden, but the browser drops focus only next frame
      btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await expect(page.locator('#help-btn')).toBeFocused();
  });
}
