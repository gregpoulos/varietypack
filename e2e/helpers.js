'use strict';

// What the puzzle pages' specs share: driving a page, and building the puzzles they open.
// The studio's specs have their own, in studio-helpers.js.
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { buildPuzzleFile } = require('../test/helpers');
const { uncrossedCells } = require('../crushword/src/grid.mjs');
const { buildEntryMaps } = require('../crushword/src/typing.mjs');

// ---- puzzle pages ----------------------------------------------------------

// Letters go in through `page.locator('#hidden-input').fill(ch)`, which fires the `input`
// event the engines read. `page.keyboard` works too, and takes the keydown path on the
// way, but after a click inside a native <dialog> its keys stop reaching the page (focus
// restoration races CDP's key injection).

// The page's answers, one per cell in board order (Snake Charmer's ring positions,
// Spiral's inward cells, the grid row by row in Marching Bands and Crushword), null where
// the grid has no cell. A hashed page ships none: take them from the plain build of the
// same puzzle (puzzleDataOf in test/helpers.js).
const answers = page => page.evaluate(() => window.PUZZLE_DATA.letters);

// The id of the cell `answers(page)[i]` belongs to, and back (docs/CROSS_TOOL_SPEC.md →
// "Engine bootstrap & structure").
const cellIdAt = (kind, i) => `cell-${kind === 'snake-charmer' ? i : i + 1}`;
const cellIndex = (kind, cellId) => Number(cellId.slice('cell-'.length)) - (kind === 'snake-charmer' ? 0 : 1);

// Types one cell's content into the active cell of a tool that advances as it types. A
// multi-letter cell is composed (Enter, its letters, Enter), and then an ArrowRight moves
// on, since the commit holds the cursor (docs/CROSS_TOOL_SPEC.md → "Enter / Rebus button
// — rebus entry"). In Marching Bands ArrowRight is spatial rather than the typing order,
// so a composed cell must not end a row or band.
async function typeCell(page, cell) {
  if (cell.length > 1) {
    await page.keyboard.press('Enter');
    for (const ch of cell) await page.locator('#hidden-input').fill(ch);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
  } else {
    await page.locator('#hidden-input').fill(cell);
  }
}

// Fills a Crushword cell: clicks it, types `text` and commits it with Enter
// (docs/CROSS_TOOL_SPEC.md → "Crushword — explicit-commit typing").
async function fillCell(page, cellId, text) {
  await page.locator('#' + cellId).click();
  for (const ch of text) await page.locator('#hidden-input').fill(ch.toUpperCase());
  await page.keyboard.press('Enter');
}

// Fills the board with `letters` (default: the page's answers), shaped as answers()
// returns them; a null leaves that cell alone. Crushword's cells are filled one by one
// (fillCell), since some have an entry in one direction only. The other tools advance as
// they type, so their cursor must start on the first cell, as it does at load.
async function fillBoard(page, letters) {
  const data = await page.evaluate(() => ({ kind: window.PUZZLE_DATA.kind, letters: window.PUZZLE_DATA.letters }));
  const cells = letters || data.letters;
  for (const [i, cell] of cells.entries()) {
    if (cell === null) continue;
    if (data.kind === 'crushword') await fillCell(page, cellIdAt(data.kind, i), cell);
    else await typeCell(page, cell.toUpperCase());
  }
}

// The page's Crushword grid, and its entries (crushword/src/typing.mjs).
const crushwordGrid = page => page.evaluate(() => window.PUZZLE_DATA.grid);
const crushwordEntries = async page => buildEntryMaps(await crushwordGrid(page));

// The first Crushword cell, in reading order, with both an across and a down entry
// (`'crossed'`) or with only one (`'oneWay'`) → { id }, plus `dir` for a one-way cell:
// the direction its entry runs. null when the grid has none.
async function findCrushwordCell(page, kind) {
  const grid = await crushwordGrid(page);
  if (kind === 'oneWay') {
    const [cell] = uncrossedCells(grid);
    return cell ? { id: 'cell-' + (cell.r * grid[0].length + cell.c + 1), dir: cell.dir } : null;
  }
  const { across, down } = buildEntryMaps(grid);
  const id = Object.keys(across.at).find(n => down.at[n]);
  return id ? { id: 'cell-' + id } : null;
}

// Opens the help menu and clicks one of its rows (`#check-btn`, ...). A real user's path:
// the rows are in a closed panel until #help-btn opens it.
async function clickHelpRow(page, rowId) {
  await page.locator('#help-btn').click();
  await page.locator('#help-panel ' + rowId).click();
}

// Records every varietypack:complete event, on this document and each one loaded after
// it, and returns a function that reads the details recorded on the current document.
// The event fires inside the input or click that solves the board, so a read right
// after that action is final: to show that one did not fire, read once then, rather
// than waiting.
async function recordCompletions(page) {
  const install = () => {
    if (window.__vpCompletions) return;
    window.__vpCompletions = [];
    document.addEventListener('varietypack:complete', e => window.__vpCompletions.push(e.detail));
  };
  await page.addInitScript(install);
  await page.evaluate(install);
  return () => page.evaluate(() => window.__vpCompletions);
}

// The puzzle's own save, parsed, or null. Preferences live beside it under `vp:pref:`
// (docs/CROSS_TOOL_SPEC.md → "localStorage key format").
function readSave(page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => !k.startsWith('vp:pref:'));
    return key === undefined ? null : JSON.parse(localStorage.getItem(key));
  });
}

// Rewrites the puzzle's auto-save on the next load: `edit` mutates the saved payload, and
// an init script writes it back as the reloaded document starts. It has to be that late:
// leaving the page saves again (the timer's visibility flush), which would overwrite an
// edit made before the reload. The init script only writes, never reads, because a read
// at document start can see an empty store: Chromium flushes the leaving page's writes
// asynchronously (the save went missing in about 1 run in 5 when this read it there).
async function rewriteSaveOnNextLoad(page, edit) {
  const [key, saved] = await page.evaluate(() => {
    const k = Object.keys(localStorage).find(name => !name.startsWith('vp:pref:'));
    return [k, JSON.parse(localStorage.getItem(k))];
  });
  edit(saved);
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(saved)]);
}

// Answers https://example.com/, where the test puzzles' clue links point, with a stub
// page, so a test that follows one stays off the network. Call it before the click.
const stubExampleCom = context =>
  context.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>stub</title>' }));

// Writes <dir>/host.html, an auto-sizing host like the README's embedding snippet: an
// iframe `height` px high at first, showing the page named by its `?p=` query (relative
// to <dir>), resized from each varietypack:resize message, which window.__resizes
// records. Serve <dir> with startServer (e2e/studio-server.js) to open it.
function writeFrameHost(dir, height) {
  fs.writeFileSync(path.join(dir, 'host.html'), `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<iframe id="puzzle" style="width:100%;height:${height}px;border:0;display:block"></iframe>
<script>
  var frame = document.getElementById('puzzle');
  frame.src = new URLSearchParams(location.search).get('p');
  window.__resizes = [];
  addEventListener('message', function (e) {
    if (!e.data || e.data.type !== 'varietypack:resize') return;
    window.__resizes.push(e.data);
    frame.style.height = e.data.fill ? '100svh' : e.data.height + 'px';
  });
</script>`);
}

// ---- fixture variants ------------------------------------------------------

// Writes <dir>/<name>.yaml from `puzzle`, a minimal puzzle a test constructs, and builds
// <dir>/<name>.html from it; returns the html path.
function buildPuzzle(puzzle, name, dir) {
  const yamlOut = path.join(dir, `${name}.yaml`);
  const htmlOut = path.join(dir, `${name}.html`);
  fs.writeFileSync(yamlOut, yaml.dump(puzzle));
  buildPuzzleFile(yamlOut, htmlOut);
  return htmlOut;
}

// A Snake Charmer whose first entry, ten cells long, runs past the end of its eight-cell
// ring, so at cells 0 and 1 both loops are that one entry.
const SNAKE_CHARMER_LONG_ENTRY = {
  kind: 'snake-charmer',
  title: 'Long entry',
  entries: [
    { clue: 'Ten cells', answer: 'ABCDEFGHAB' },
    { clue: 'Three cells', answer: 'CDE' },
    { clue: 'Three more', answer: 'FGH' },
  ],
};

// Loads `yamlPath`, lets `edit(obj)` mutate it (or return a replacement), and builds the
// result as buildPuzzle does; returns the html path.
function buildVariant(yamlPath, edit, name, dir) {
  const loaded = yaml.load(fs.readFileSync(yamlPath, 'utf8'));
  return buildPuzzle(edit(loaded) || loaded, name, dir);
}

// buildVariant with every clue replaced by `clueFor(n)`, n counting the clues from 1 in
// the YAML's order, whatever the format's shape.
function buildWithClues(yamlPath, clueFor, name, dir) {
  let n = 0;
  const withClues = v => {
    if (Array.isArray(v)) return v.map(withClues);
    if (v === null || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'clue' ? clueFor(++n) : withClues(x)]));
  };
  return buildVariant(yamlPath, withClues, name, dir);
}

module.exports = {
  // puzzle pages
  answers, cellIdAt, cellIndex, clickHelpRow, crushwordEntries, crushwordGrid, fillBoard, fillCell,
  findCrushwordCell, readSave, recordCompletions, rewriteSaveOnNextLoad, stubExampleCom, writeFrameHost,
  // fixture variants
  buildPuzzle, buildVariant, buildWithClues, SNAKE_CHARMER_LONG_ENTRY,
};
