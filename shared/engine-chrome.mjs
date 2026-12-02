// The page chrome every engine shares: the elements around the board (menus, dialogs,
// buttons, the clue bar), key and click wiring, and storage. Game state is
// engine-state.mjs's; the board itself and navigation stay in each engine.

import { flagCornerIndex, flagPolygon, pathCorners, rectCorners, slashLine } from './markShapes.mjs';

// Browser-only: create an SVG-namespaced element and apply an attribute map (setAttribute
// coerces each value to a string). Every engine builds SVG nodes this way.
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

// Browser-only: svgEl's HTML counterpart, plus children, so a nested call reads like the
// markup it builds. String children become text nodes, never parsed HTML. A boolean
// attribute (hidden, autofocus) is present with any value, so pass ''.
function htmlEl(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

// Browser-only: sets `el`'s content to `clue`, pre-rendered markdown HTML
// (shared/build/renderMarkdown.js). The one way a clue's HTML reaches the page: it alone
// goes in through innerHTML, and an engine never does that with any other YAML string
// (docs/ARCHITECTURE.md).
function setClueHtml(el, clue) {
  el.innerHTML = clue;
}

// Browser-only: a clue's `.clue-text` span (setClueHtml).
function clueTextEl(clue) {
  const el = htmlEl('span', { class: 'clue-text' });
  setClueHtml(el, clue);
  return el;
}

// Browser-only: calls handler(e) on a click in a clue — a clue list's item or group, the
// phone's clue lists or its bar — except on a link inside the clue, which opens on its
// own without also moving the cursor, and on the phone list view's cells (setupFillList),
// which place the cursor themselves. The rest of their row, which runs on past a short
// entry's last cell, is the clue's. `capture` listens in the capture phase.
function onClueClick(el, handler, { capture = false } = {}) {
  el.addEventListener('click', e => { if (!e.target.closest('a, .list-cell')) handler(e); }, capture);
}

// author + date → `.byline`. Missing pieces are simply omitted; with neither, the byline
// is hidden, since even empty it would add its margin under the title.
function renderByline(data) {
  const byline = document.querySelector('.byline');
  if (!byline) return;
  const parts = [];
  if (data.author !== undefined) parts.push('by ' + data.author);
  if (data.date !== undefined) parts.push(String(data.date));
  byline.textContent = parts.join(' · ');
  byline.hidden = parts.length === 0;
}

// Injects the pre-rendered instructions HTML into `#instructions`, revealed
// (hidden=false) only when content exists. `data.instructions` is block-level markdown
// HTML rendered at build time (renderInstructionsMarkdown), so this only ever injects
// trusted HTML, never author text directly.
function renderInstructions(data) {
  const el = document.getElementById('instructions');
  if (!data.instructions || !el) return;
  el.innerHTML = data.instructions;
  el.hidden = false;
}

// The page chrome's menu buttons, in Tab order: setupHelpMenu and setupOptionsMenu build
// them under these ids, and setupKeydown's Escape route looks them up by the same.
const HELP_BTN_ID = 'help-btn';
const MENU_BTN_ID = 'menu-btn';

// Whether `el` is inside a menu panel (a `role="menu"` element), where the menu handles
// its own keys.
function inMenu(el) {
  return !!(el && el.closest && el.closest('[role="menu"]'));
}

// Whether keyboard use put focus on `el`, as opposed to a pointer. A pointer-driven focus
// is returned to the puzzle; a keyboard-held one stays, so the next keypress lands on it.
function isKeyboardFocus(el) {
  return el.matches(':focus-visible');
}

const ARMED_LABEL = 'Are you sure?';

// Two-click arm/disarm button, for an action too costly to run on one click: Clear
// puzzle and Reveal puzzle. First click swaps the label to "Are you sure?" and adds
// `.armed` for 3s; a second click within that window calls onConfirmed(), which each
// engine supplies to perform the action (for Clear, the full in-memory board reset).
// `refocus` (optional) restores puzzle focus after a pointer's arming click so the
// document keydown BUTTON guard doesn't block the next keystroke; keyboard-held focus
// (`:focus-visible`) stays on the button, where the confirming Enter lands. The label it
// returns to is the one the button reads at setup. Returns { disarm }, which the menu
// holding the button calls when it closes: closing is how a solver cancels, and an arm
// that outlived it would let a single click on reopening run the action.
//
// It also says what width to reserve (`data-reserve`, drawn by shared/base.css), so the
// swap never reflows the menu: both labels, one per line, since which is wider depends
// on the font.
function setupArmedButton(btn, onConfirmed, refocus) {
  const restLabel = btn.textContent;
  btn.dataset.reserve = restLabel + '\n' + ARMED_LABEL;
  let armed = false;
  let timer = null;
  function disarm() {
    clearTimeout(timer);
    armed = false;
    btn.textContent = restLabel;
    btn.classList.remove('armed');
  }
  btn.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      btn.textContent = ARMED_LABEL;
      btn.classList.add('armed');
      timer = setTimeout(disarm, 3000);
      if (refocus && !isKeyboardFocus(btn)) refocus();
    } else {
      disarm();
      onConfirmed();
    }
  });
  return { disarm };
}

// Touch affordance for rebus entry — the pointer equivalent of the Enter key, which is
// otherwise the only way into composition. Some Android IMEs report keyCode 229 / key
// 'Unidentified' for composition-routed keys, leaving rebus cells unreachable there.
//
// Never hidden, identical in hashed and non-hashed builds, and never disabled as a
// function of a cell's capacity. That is the spoiler rule from docs/CROSS_TOOL_SPEC.md →
// "Enter / Rebus button — rebus entry". It is disabled only where composition is refused
// whatever the cell's capacity (a locked cell, a solved board), which the solver already
// sees; while composing it stays enabled, since Done commits. composer.toggle enforces
// the refusal itself, so the disabled state is UX only.
//
//   onToggle()    → the engine's toggleRebus (composer.toggle, then syncUI)
//   isComposing() → composer.isComposing(activeCell)
//   canCompose()  → composer.canCompose(activeCell)
//   refocus()     → restore hidden-input focus (optional)
function setupRebusButton(btn, { onToggle, isComposing, canCompose = () => true, refocus }) {
  // The longer of its two labels, so the swap never reflows #controls (shared/base.css).
  btn.dataset.reserve = 'Rebus';
  // Idempotent: sync() runs from every syncUI(), i.e. on every keystroke and cursor move,
  // and assigning textContent replaces the text node even when the string is unchanged.
  // The guard also makes the extra sync() in the click handler free.
  function sync() {
    const composing = isComposing();
    const want = composing ? 'Done' : 'Rebus';
    if (btn.textContent !== want) btn.textContent = want;
    btn.disabled = !composing && !canCompose();
  }

  // Focus-on-click is a `mousedown` default action, so canceling mousedown keeps focus
  // on the hidden input, where setupKeydown's BUTTON guard won't drop the next key, while
  // `click` still fires and keeps the button reachable by keyboard. (In the phone layout
  // #solve-view's own mousedown cancel covers this button as well.)
  //
  // It must be mousedown and not pointerdown. On a WebKit (iOS) touch tap, canceling
  // pointerdown suppresses the click entirely and the button never fires at all;
  // canceling mousedown does not. Chromium fires click either way, so no Chromium-only
  // test can catch a regression here — `shared/test/engine-chrome.rebus-button.test.js`
  // asserts structurally that no pointerdown listener exists.
  btn.addEventListener('mousedown', e => e.preventDefault());

  btn.addEventListener('click', e => {
    // setupKeydown returns early on any meta/ctrl chord, so Cmd+Enter cannot open
    // composition; a modified click must match or the two entry points diverge.
    if (e && (e.metaKey || e.ctrlKey)) return;
    onToggle();
    sync();
    // See docs/CROSS_TOOL_SPEC.md → "Focus management"; parking focus on the button would
    // also leave setupKeydown's BUTTON guard set.
    if (refocus) refocus();
  });

  sync();
  return { sync };
}

// Page-scroll deltas for keys the puzzles don't otherwise consume. Because the hidden
// input holds focus, the browser suppresses native scrolling for these, so the engines
// forward them here. Arrow = one nudge; Page = ~one viewport.
const SCROLL_DELTAS = {
  ArrowUp:   () => -80,
  ArrowDown: () =>  80,
  PageUp:    () => -window.innerHeight * 0.9,
  PageDown:  () =>  window.innerHeight * 0.9,
};

// Scrolls the page for a forwarded scroll key. Returns true when `key` is a scroll key
// (and the scroll was performed), false otherwise — so a caller that first tries cell
// navigation (e.g. Marching Bands) can fall through to this only when there is no in-grid
// target.
function scrollByKey(key) {
  const delta = SCROLL_DELTAS[key];
  if (!delta) return false;
  window.scrollBy({ top: delta(), behavior: 'auto' });
  return true;
}

// The fixed active-clue bar (docs/CROSS_TOOL_SPEC.md → "Active-clue banner"). show() puts
// the active entry on the first row and the entry crossing the active cell on the second,
// or hides that row when `crossing` is null. Each is { dir, num, clue }: `dir` is the
// direction label, for a tool whose rows carry one (else its label stays hidden);
// `clue` is pre-rendered markdown HTML, set through setClueHtml. The bar's height is
// fixed (shared/base.css), so hiding the row moves nothing. `el` is the bar and `text`
// the first row's clue text, which the phone layout takes (setupPhoneLayout's `clueBar`).
function setupClueBar() {
  const row = id => {
    const el = document.getElementById(id);
    const part = cls => el.querySelector('.active-clue-' + cls);
    return { el, dir: part('dir'), num: part('num'), text: part('text') };
  };
  const primary = row('active-clue-primary'), secondary = row('active-clue-secondary');
  function fill(r, { dir, num, clue }) {
    r.dir.textContent = dir ?? '';
    r.dir.hidden = !dir;
    r.num.textContent = num + '.';
    setClueHtml(r.text, clue);
  }
  return {
    el: document.getElementById('active-clue-bar'),
    text: primary.text,
    show(main, crossing) {
      fill(primary, main);
      if (crossing) fill(secondary, crossing);
      secondary.el.hidden = !crossing;
    },
  };
}

// The class on <html> that marks the phone solving view (setupPhoneLayout in
// shared/engine-phone.mjs, which adds it).
const PHONE_CLASS = 'phone';

// Scrolls a clue into view clear of `pinned`, the sticky grid box. scrollIntoView judges
// visibility against the bare viewport, so a clue scrolled up behind a pinned box counts
// as visible and never moves. Where the box sits over the clue's column, its height is
// reserved as scroll padding: its sticky `top` plus its live height — read via
// getBoundingClientRect().height, not .bottom, which is the in-flow position until the
// box sticks. Recomputed on every scroll: the height varies by puzzle and at runtime
// (#done-wrong), and whether the box is over the clues varies by layout (Marching Bands'
// grid stands beside them when wide).
function scrollIntoViewBelow(clue, pinned) {
  // The phone layout's page never scrolls itself, and nothing in it is pinned. Its list
  // view scrolls only inside its own pane (scrollWithin in shared/engine-phone.mjs).
  if (document.documentElement.classList.contains(PHONE_CLASS)) return;
  const box = pinned.getBoundingClientRect(), r = clue.getBoundingClientRect();
  const over = box.left < r.right && r.left < box.right;
  document.documentElement.style.scrollPaddingTop =
    over ? (parseFloat(getComputedStyle(pinned).top) + box.height) + 'px' : '';
  clue.scrollIntoView({ block: 'nearest' });
}

// Smooth-scrolls `container` so `el` sits centered in it. Crushword's desktop clue panes
// use this where the phone's lists use scrollWithin (shared/engine-phone.mjs): a pane
// that follows the active clue keeps it in the middle with context on both sides, rather
// than the least distance, which would park it at an edge. Jumps instead of gliding under
// prefers-reduced-motion, read at each call so a mid-session change applies. Writes
// nothing when already within 1px.
function centerWithin(container, el, win = window) {
  const box = container.getBoundingClientRect(), r = el.getBoundingClientRect();
  const top = container.scrollTop + (r.top - box.top) - (container.clientHeight - r.height) / 2;
  if (Math.abs(top - container.scrollTop) <= 1) return;
  const reduce = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  container.scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
}

// The auto-save localStorage key: the tool's prefix and the puzzle's board hash, which
// every page carries. A republished puzzle with new answers has a new hash and starts
// fresh, where an old save would put letters and marks on cells that changed. The hash
// covers a board's letters, not always its shape (a Crushword's leaves out where the
// blocks are), so two boards can share a key; setupStorage's `fits` keeps each from
// restoring the other's save.
function storageKey(prefix, data) {
  return 'vp:' + prefix + ':' + data.boardHash;
}

// Flash a cell red to signal a wrong guess without disturbing the cell's own fill or
// active-state styling. Clones the cell element into `flashLayer` — an overlay <g> the
// engines paint above the cells but below the letters — relabels the clone
// `.flash-wrong-overlay` (whose base.css animation fades it out), then removes it once
// the animation ends. FLASH_WRONG_MS must match --flash-wrong-duration in
// shared/base.css.
const FLASH_WRONG_MS = 600;
function flashWrong(cellEl, flashLayer) {
  const flashEl = cellEl.cloneNode(false);
  flashEl.removeAttribute('id');
  flashEl.setAttribute('class', 'flash-wrong-overlay');
  flashLayer.appendChild(flashEl);
  setTimeout(() => flashEl.remove(), FLASH_WRONG_MS);
}

// The shapes marking a cell's mark, drawn into `layer` (a <g class="mark-layer"> each
// engine stacks above its cells and below its letters): a flag for `revealed`, a slash
// for `wrong`; `checked` (the letter's color, in CSS) and null draw nothing. Each shape
// is a <g class="mark-shape mark-<value>"> clipped to a copy of the cell (as flashWrong
// copies it), so a curved cell's flag keeps its curved edges; the geometry is
// shared/markShapes.mjs. `cellEl(n)` returns cell n's <rect> or <path>. Returns { draw(n,
// mark) }, which replaces cell n's shape, for makeCellStore's drawMark. Browser-only.
function setupMarkLayer(layer, cellEl) {
  const shapes = new Map();

  function cornersOf(el) {
    if (el.tagName.toLowerCase() === 'rect') {
      const a = name => Number(el.getAttribute(name));
      return rectCorners(a('x'), a('y'), a('width'), a('height'));
    }
    return pathCorners(el.getAttribute('d'));
  }

  function draw(n, mark) {
    shapes.get(n)?.remove();
    shapes.delete(n);
    if (mark !== 'revealed' && mark !== 'wrong') return;
    const cell = cellEl(n);
    const corners = cornersOf(cell);
    const corner = flagCornerIndex(corners);
    const clipId = `mark-clip-${n}`;
    const outline = cell.cloneNode(false);
    outline.removeAttribute('id');
    outline.removeAttribute('class');
    const clip = svgEl('clipPath', { id: clipId });
    clip.appendChild(outline);
    let shape;
    if (mark === 'revealed') {
      const points = flagPolygon(corners, corner).map(p => p.join(',')).join(' ');
      shape = svgEl('polygon', { class: 'mark-flag', points });
    } else {
      const [[x1, y1], [x2, y2]] = slashLine(corners, corner);
      shape = svgEl('line', { class: 'mark-slash', x1, y1, x2, y2 });
    }
    const g = svgEl('g', { class: `mark-shape mark-${mark}`, 'clip-path': `url(#${clipId})` });
    g.append(clip, shape);
    layer.appendChild(g);
    shapes.set(n, g);
  }

  return { draw };
}

// The auto-save payload's schema version. Restore ignores a save of any other version, so
// bump it when the payload's shape changes incompatibly; a new optional field whose
// absence restores as the old behavior needs no bump.
const SAVE_VERSION = 2;

// localStorage save/restore/clear under the puzzle's storageKey. The tool supplies the
// payload (its letters and cell marks from makeCellStore, plus timer and composer):
//   getState()        → the tool's payload, saved under { v: SAVE_VERSION, ... }
//   fits(saved)       → whether a saved payload is for this board (makeCellStore's
//                       fitsSave)
//   applyState(saved) → applies a saved payload of this version that fits
// hasSave() says whether there is such a payload to apply.
// Storage errors (a private window, a full quota) are swallowed: the puzzle still works,
// it just doesn't save.
function setupStorage(key, { getState, fits, applyState }) {
  function saveState() {
    try {
      localStorage.setItem(key, JSON.stringify({ v: SAVE_VERSION, ...getState() }));
    } catch (_) {}
  }
  function readSave() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch (_) {}
    return saved && saved.v === SAVE_VERSION && fits(saved) ? saved : null;
  }
  function restoreState() {
    const saved = readSave();
    if (saved) applyState(saved);
  }
  function clearState() {
    try { localStorage.removeItem(key); } catch (_) {}
  }
  return { saveState, restoreState, clearState, hasSave: () => readSave() !== null };
}

// Wraps a tool's keydown handler with the guards shared by every engine: hasFocus,
// Cmd+Arrow history navigation, generic Cmd/Ctrl passthrough, BUTTON focus skip, and
// keys-overlay open. The tool-specific handler receives the event only when all guards
// pass.
//
// A click on plain page content (the title, the instructions) leaves focus on <body>.
// Keys still reach this document listener, but a typed letter arrives only as the hidden
// input's own input event, so it would be lost. Refocusing here, during keydown, lets
// the browser deliver that same keystroke to the input.
function setupKeydown(handler, { keysOverlay, refocus }) {
  // Focus left on a control of a menu or dialog that has since closed (a dialog closing
  // restores it to a row of the menu that opened it, or leaves it on its own button) is
  // nowhere: the browser drops it from a hidden element only at the next frame. Checked
  // in the capture phase, before any menu's own handler can close its panel, so a hidden
  // panel means it was closed earlier. The key is then handled as one pressed on the
  // page: focus is let go, and `strayEvent` stands in for its target below.
  let strayEvent = null;
  document.addEventListener('keydown', e => {
    for (const el of [document.activeElement, e.target]) {
      if (el && el.closest && el.closest('[role="menu"][hidden], dialog:not([open])')) {
        el.blur();
        strayEvent = e;
      }
    }
  }, true);
  document.addEventListener('keydown', e => {
    if (!document.hasFocus()) return;
    if (keysOverlay && keysOverlay.open) return;
    // A bare Escape steps out of the puzzle onto the page's buttons, where native Tab
    // works, and back from them. Chords and the Escape that ends IME composition aren't
    // ours. A dialog or open menu owns its own Escape: for a menu opened by pointer,
    // focus is still on the puzzle, and the menu's own document listener (setupPopupMenu)
    // closes it, so focus must stay put here. The buttons are looked up now, as they are
    // built later.
    if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 &&
        !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const t = e === strayEvent ? document.body : e.target;
      if (inMenu(t) || (t.closest && t.closest('dialog'))) return;
      if (document.querySelector('[role="menu"]:not([hidden])')) return;
      e.preventDefault();
      if (t === document.getElementById('hidden-input') || t === document.body) {
        const first = document.getElementById(HELP_BTN_ID) ||
          document.getElementById(MENU_BTN_ID);
        if (first) first.focus();
      } else {
        refocus();
      }
      return;
    }
    if (e.metaKey && e.key === 'ArrowLeft') { history.back(); return; }
    if (e.metaKey && e.key === 'ArrowRight') { history.forward(); return; }
    if (e.metaKey || e.ctrlKey) return;
    if (document.activeElement &&
        (document.activeElement.tagName === 'BUTTON' || inMenu(document.activeElement))) return;
    if (!document.activeElement || document.activeElement === document.body) refocus();
    handler(e);
  });
}

// Routes a click on any board cell to handler(n, cell): the cell's number from its
// `cell-{n}` id (docs/CROSS_TOOL_SPEC.md → "Engine bootstrap & structure"), and the cell
// itself. One listener on the <svg> serves every cell, so building the board attaches no
// behavior. Letters, numbers, circles and the chevron are `pointer-events: none`, so a
// click lands on the .cell beneath them; anything else (the background, a black square)
// is ignored.
function setupCellClicks(svg, handler) {
  svg.addEventListener('click', e => {
    const cell = e.target.closest('.cell');
    if (cell) handler(Number(cell.id.slice('cell-'.length)), cell);
  });
}

// Formats elapsed milliseconds as M:SS (e.g. 154321 → "2:34").
function formatMs(ms) {
  const s = Math.round(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// Builds the solve-celebration modal from the supplied callbacks and metadata. Creates a
// native <dialog id="congrats-dialog"> appended to <body>, opened via showModal() so the
// page is inert (matching the keys overlay pattern). Returns { open(timeMs) }, which the
// engine hands setupSolveTracking as onComplete, so it opens on each solve. Backdrop
// click and Escape close without resetting; Play again closes + resets.
function setupCongratsDialog({ title, date, onPlayAgain }) {
  const timeEl  = htmlEl('p', { id: 'congrats-time' });
  const copyBtn = htmlEl('button',
    { id: 'congrats-copy-btn', type: 'button', class: 'btn' }, 'Copy result');
  const viewBtn = htmlEl('button',
    { id: 'congrats-view-btn', type: 'button', class: 'btn' }, 'View puzzle');
  const playBtn = htmlEl('button',
    { id: 'congrats-play-btn', type: 'button', class: 'btn', autofocus: '' }, 'Play again');
  const dialog  = htmlEl('dialog',
    { id: 'congrats-dialog', 'aria-label': 'Puzzle solved' },
    htmlEl('div', { id: 'congrats' },
      htmlEl('p', { id: 'congrats-msg' }, 'Puzzle solved!'),
      timeEl,
      htmlEl('div', { id: 'congrats-actions' }, copyBtn, viewBtn, playBtn)));
  document.body.appendChild(dialog);

  // View puzzle, and a backdrop click (target is the transparent dialog frame, not the
  // card), close it on the solved board.
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  viewBtn.addEventListener('click', () => dialog.close());

  let copyText = '';
  // navigator.clipboard exists only in secure contexts (not on plain http://), and
  // writeText can be refused, so the label reports what actually happened.
  copyBtn.addEventListener('click', async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(copyText);
      copied = true;
    } catch (_) {}
    copyBtn.textContent = copied ? 'Copied!' : "Couldn't copy";
    setTimeout(() => { copyBtn.textContent = 'Copy result'; }, 1500);
  });
  playBtn.addEventListener('click', () => {
    dialog.close();
    onPlayAgain();
  });

  function open(timeMs) {
    const timeStr = formatMs(timeMs);
    timeEl.textContent = 'Solved in ' + timeStr;
    const prefix = (title && date) ? title + ' · ' + String(date) + '\n' : '';
    copyText = prefix + 'Solved in ' + timeStr;
    if (!dialog.open) dialog.showModal();
  }

  return { open };
}

// Builds and wires the keyboard-shortcuts modal from a list of [keys, description] pairs
// (the only part that differs between tools). Creates the #keys-btn trigger (fixed
// bottom-right corner) and a native <dialog id="keys-overlay"> holding the #keys-modal
// card, both appended to <body>. Returns the <dialog> for setupKeydown's keysOverlay
// guard (which checks .open).
//
// Opens on button click or ? keypress via showModal(), which moves focus into the dialog,
// traps Tab inside it, makes the rest of the page inert, and paints the ::backdrop dim in
// the top layer — all behaviors the platform gives for free. Closes on close-button
// click, backdrop click, or Escape (native). Puzzle focus returns via the browser's
// native dialog focus-restoration: `open()` focuses the grid input just before
// showModal(), making it the recorded restore target, so every close path lands focus
// there with no explicit close handler.
function setupKeysOverlay(shortcuts, refocus) {
  const btn = htmlEl('button',
    { id: 'keys-btn', type: 'button', class: 'corner-btn', 'aria-label': 'Keyboard shortcuts' }, '?');
  document.body.appendChild(btn);

  // showModal() focuses the autofocus close button, parking keystrokes off the grid.
  const closeBtn = htmlEl('button',
    { id: 'keys-close', type: 'button', autofocus: '', 'aria-label': 'Close' }, '✕');
  // <dialog> carries the dialog/aria-modal semantics implicitly when shown via
  // showModal(); it is a transparent frame, and #keys-modal is the visible card.
  const dialog = htmlEl('dialog',
    { id: 'keys-overlay', 'aria-label': 'Keyboard shortcuts' },
    htmlEl('div', { id: 'keys-modal', class: 'card' },
      htmlEl('div', { id: 'keys-modal-header' },
        htmlEl('span', {}, 'Keyboard shortcuts'),
        closeBtn),
      htmlEl('table', {}, ...shortcuts.map(([keys, desc]) =>
        htmlEl('tr', {},
          htmlEl('td', {}, htmlEl('kbd', {}, keys)),
          htmlEl('td', {}, desc))))));
  document.body.appendChild(dialog);

  // Focus the puzzle before opening so the input becomes the dialog's recorded
  // focus-restore target; the browser's native restoration then returns focus there on
  // every close path (Escape, ✕, backdrop, ? toggle). Without this, restoration would
  // return focus to the trigger button, briefly stranding the next keystroke off the
  // grid.
  const open  = () => { refocus(); dialog.showModal(); };
  const close = () => dialog.close();

  btn.addEventListener('click', () => dialog.open ? close() : open());
  closeBtn.addEventListener('click', close);
  // A click whose target is the dialog itself landed on the ::backdrop — clicks on the
  // #keys-modal card target the card or its children, so they don't close.
  dialog.addEventListener('click', e => { if (e.target === dialog) close(); });
  document.addEventListener('keydown', e => {
    if (!document.hasFocus()) return;
    if (e.key === '?' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      dialog.open ? close() : open();
    }
  });
  return dialog;
}

// Builds and wires the options menu: a fixed top-right hamburger trigger (#menu-btn) and
// a non-modal dropdown (#menu-panel) holding the Clear button, and on the phone the
// display settings: the shared home for rarely-used puzzle-wide options. Unlike
// setupKeysOverlay's <dialog>, the panel is a plain div — it never makes the page inert,
// so the grid stays clickable behind it.
//
// Clicks inside the panel never close it on their own. That is what lets #clear-btn's
// existing two-click arm/confirm sequence (setupArmedButton) play out with the panel
// visibly open through the 3s "Are you sure?" window, instead of vanishing after the
// first (arming) click. Where focus goes on each way of closing is on setupPopupMenu.
//
// Returns { clearBtn, close, onClosed } for setupControls to wire.
function setupOptionsMenu(refocus) {
  const btn = htmlEl('button', {
    id: MENU_BTN_ID, type: 'button', class: 'corner-btn', 'aria-label': 'Menu',
    'aria-haspopup': 'true', 'aria-expanded': 'false',
  }, '☰');
  // Tab order is help, options, shortcuts: the earlier-built shortcuts button stays last.
  const keysBtn = document.getElementById('keys-btn');
  document.body.insertBefore(btn, keysBtn);

  const clearBtn = htmlEl('button',
    { id: 'clear-btn', type: 'button', class: 'menu-row', role: 'menuitem' }, 'Clear puzzle');
  const panel = htmlEl('div', { id: 'menu-panel', class: 'menu-panel card', role: 'menu', hidden: '' }, clearBtn);
  document.body.insertBefore(panel, keysBtn);

  const { close, onClosed } = setupPopupMenu(btn, panel, refocus);
  return { clearBtn, close, onClosed };
}

// The help menu: a life-ring button (#help-btn) beside ☰ and the dropdown it opens
// (#help-panel), holding the check and reveal actions. They are help, not typing, so they
// are not keys on the phone's drawn keyboard, where a stray tap beside Next cell could
// check a cell. A click on a row closes the panel, except a row in `selfClosing`: an
// armed row (setupArmedButton) must keep the panel open on its arming click for its "Are
// you sure?" to be seen, so it closes the panel itself once confirmed (`close` is
// returned for that), as the options menu does for Clear. Both elements go to <body>; the
// phone layout moves them into its top bar. Returns { btn, panel, close, onClosed }.
function setupHelpMenu(refocus, rows, selfClosing = []) {
  const ring = svgEl('svg', { viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true' });
  const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' };
  ring.append(svgEl('circle', { cx: 12, cy: 12, r: 9, ...stroke }), svgEl('circle', { cx: 12, cy: 12, r: 4, ...stroke }));
  // The four bands across the ring, on the diagonals from inner to outer circle.
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    ring.append(svgEl('line', {
      x1: 12 + sx * 2.9, y1: 12 + sy * 2.9, x2: 12 + sx * 6.4, y2: 12 + sy * 6.4, ...stroke,
    }));
  }
  const btn = htmlEl('button', {
    id: HELP_BTN_ID, type: 'button', class: 'corner-btn', 'aria-label': 'Help',
    'aria-haspopup': 'true', 'aria-expanded': 'false',
  }, ring);
  const panel = htmlEl('div', { id: 'help-panel', class: 'menu-panel card', role: 'menu', hidden: '' }, ...rows);
  const menuBtn = document.getElementById(MENU_BTN_ID); // help comes first in Tab order
  for (const el of [btn, panel]) document.body.insertBefore(el, menuBtn);
  document.body.classList.add('has-help-btn'); // the clue bar's gutter reads it (theme CSS)

  const { close, onClosed } = setupPopupMenu(btn, panel, refocus);
  for (const row of rows) {
    if (!selfClosing.includes(row)) row.addEventListener('click', () => close());
  }
  return { btn, panel, close, onClosed };
}

// The row a menu key lands on: `enabled[i]` is whether row i can take focus, `current`
// the focused row's index (-1 for none), `key` one of ArrowDown, ArrowUp, Home, End.
// Arrows wrap and skip disabled rows, and from no row ArrowDown starts at the first and
// ArrowUp at the last; returns -1 when no row is enabled.
function nextMenuItem(enabled, current, key) {
  const n = enabled.length;
  if (key === 'Home') return enabled.indexOf(true);
  if (key === 'End') return enabled.lastIndexOf(true);
  const step = key === 'ArrowUp' ? -1 : 1;
  const from = current < 0 && step < 0 ? n : current;
  for (let k = 1; k <= n; k++) {
    const i = (((from + step * k) % n) + n) % n;
    if (enabled[i]) return i;
  }
  return -1;
}

// A non-modal dropdown following the ARIA menu-button pattern: `btn` opens and closes
// `panel`, and a click outside both, Escape or any key the puzzle takes closes it. Two
// such menus close each other, since a click on one's trigger is outside the other.
//
// A pointer open leaves focus on the puzzle, so solvers can keep typing. A keyboard open
// (Enter or Space, which click with detail 0, or ArrowDown on the button) puts focus on
// the first enabled row, and then arrows, Home and End move between enabled rows, Escape
// closes and refocuses the button, Tab closes and lets focus move on, and nothing typed
// inside the panel closes it. `close(focusTo)` sends focus to the 'puzzle' (default, via
// `refocus`), the 'trigger' or nowhere ('none').
// Returns { close, onClosed }: `onClosed(fn)` registers a callback for each time the
// panel closes, however it closes.
function setupPopupMenu(btn, panel, refocus) {
  const closedHooks = [];
  function isOpen() { return !panel.hidden; }

  // The panel's controls in order, and which of them can take focus right now: not
  // disabled, and not hidden (the phone's wrap row is hidden off the Clues screen).
  function rows() { return [...panel.querySelectorAll('button, input')]; }
  function enabledFlags(list) {
    return list.map(r => {
      const h = r.closest('[hidden]');
      return !r.disabled && (!h || h === panel);
    });
  }

  function close(focusTo = 'puzzle') {
    if (!isOpen()) return;
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    for (const fn of closedHooks) fn();
    if (focusTo === 'puzzle') refocus();
    else if (focusTo === 'trigger') btn.focus();
  }

  // A pointer open sends focus back to the puzzle: the menu isn't modal, and the button
  // keeping focus would make setupKeydown drop every key while it's open. A keyboard open
  // moves it into the menu instead, and doesn't open at all while no row is enabled, as
  // there would be nothing for the keyboard to reach.
  function open(viaKeyboard) {
    let first = -1;
    const list = rows();
    if (viaKeyboard) {
      first = nextMenuItem(enabledFlags(list), -1, 'ArrowDown');
      if (first < 0) return;
    }
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    if (viaKeyboard) list[first].focus();
    else refocus();
  }

  btn.addEventListener('click', e => (isOpen() ? close() : open(e.detail === 0)));
  btn.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' || isOpen()) return;
    e.preventDefault();
    open(true);
  });

  // Keys inside the open menu.
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close('trigger'); return; }
    if (e.key === 'Tab') { close('none'); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const list = rows();
    const i = nextMenuItem(enabledFlags(list), list.indexOf(document.activeElement), e.key);
    if (i >= 0) list[i].focus();
  });

  // A press on the panel never takes focus from the puzzle: one that lands on no control
  // (a disabled row, the padding) would otherwise leave focus on <body>. The click still
  // fires, so a row works as before.
  panel.addEventListener('mousedown', e => e.preventDefault());

  // A click on the trigger is excluded here because its own listener above already
  // handled it (bubbling reaches this one after), and a click inside the panel (e.g.
  // arming Clear) must never close the menu out from under it.
  document.addEventListener('click', e => {
    if (!isOpen()) return;
    if (panel.contains(e.target) || btn.contains(e.target)) return;
    close();
  });

  // Any key the puzzle takes closes it: typing means the solver is done with the menu, as
  // a click outside it does. A bare modifier or a ⌘/Ctrl shortcut isn't typing, and a key
  // pressed inside the panel (or the trigger's own ArrowDown) belongs to the menu.
  const MODIFIERS = ['Shift', 'Alt', 'Meta', 'Control', 'CapsLock'];
  document.addEventListener('keydown', e => {
    if (!isOpen() || MODIFIERS.includes(e.key) || e.metaKey || e.ctrlKey) return;
    if (panel.contains(e.target)) return;
    if (e.target === btn && e.key === 'ArrowDown') return;
    close();
  });

  return { close, onClosed: fn => closedHooks.push(fn) };
}

// An options-menu row: a checkbox `id` inside a `.menu-toggle` label `id`-label. Returns
// { label, input } for the caller to place and wire.
function menuToggle(id, text) {
  const input = htmlEl('input', { type: 'checkbox', id, role: 'menuitemcheckbox' });
  const label = htmlEl('label', { id: id + '-label', class: 'menu-toggle menu-row' }, input, ' ' + text);
  return { label, input };
}

// A solver's display preference: one boolean in localStorage under `prefKey`, `fallback`
// when absent or unreadable. Not built on setupStorage(), whose board payload is
// meaningless for a single boolean. Storage errors are swallowed as setupStorage's are.
// `storage` defaults to localStorage, looked up inside the guard: a sandboxed frame
// throws on merely reading it.
function boolPref(prefKey, fallback, storage) {
  const store = () => storage || localStorage;
  function load() {
    try {
      const v = JSON.parse(store().getItem(prefKey));
      return typeof v === 'boolean' ? v : fallback;
    } catch (_) { return fallback; }
  }
  function save(b) {
    try { store().setItem(prefKey, JSON.stringify(b)); } catch (_) {}
  }
  return { load, save };
}

// Builds the options menu and, in a plain build, the help menu, and wires both
// identically in every engine:
//   - Clear arms/confirms through setupArmedButton; once actually confirmed (not just
//     armed) it runs `onClear` and closes the menu on the solver's behalf.
//   - A plain build gets six rows in #help-panel, in this order: #check-btn ("Check
//     cell"), #reveal-btn ("Reveal cell"), #check-clue-btn and #reveal-clue-btn,
//     #check-puzzle-btn ("Check puzzle") and #reveal-puzzle-btn ("Reveal puzzle"). Each
//     runs `helpActions.checkSet` or `revealSet` (makeHelpActions) over the row's cells:
//     the active cell, the active clue's, or every cell. Reveal puzzle arms on the first
//     click, as Clear does, since it discards the solver's effort. A hashed build has
//     none of it (the plain-text answer never ships there, so there is nothing to check
//     or reveal against): no help menu, `helpMenu` is null.
// `activeCell()` returns the active cell's id. `clueCells()` lists the cells of the
// active clue: the set the clue rows act on, each disabled while none of them applies.
// `clueNoun()` is the word in their labels, "clue" unless the tool never names a single
// entry (Marching Bands: "row" or "band"); the labels are re-read on every syncHelp. The
// puzzle rows act on `checker.cellIds`. A row is enabled while its cells can be checked
// or revealed, as the checker's canCheck and canReveal say.
// Returns { syncHelp(), helpMenu }: syncHelp is for syncUI and enables the help rows only
// while they apply, never on a solved board (it does nothing in a hashed build);
// `helpMenu` is { btn, panel } for setupPhoneLayout to move into its top bar, or null.
function setupControls({
  checker, hashed, helpActions, activeCell, clueCells, clueNoun = () => 'clue',
  onClear, refocus,
}) {
  const { clearBtn, close, onClosed } = setupOptionsMenu(refocus);
  const clear = setupArmedButton(clearBtn, () => { onClear(); close(); }, refocus);
  onClosed(clear.disarm);

  if (hashed) return { syncHelp() {}, helpMenu: null };

  // One row per button: the cells it acts on, and the label (the clue rows' noun varies).
  const canCheck = n => checker.canCheck(n);
  const canReveal = n => checker.canReveal(n);
  const rows = [
    { id: 'check-btn',         label: () => 'Check cell',            cells: () => [activeCell()],
      act: ids => helpActions.checkSet(ids),  can: canCheck },
    { id: 'reveal-btn',        label: () => 'Reveal cell',           cells: () => [activeCell()],
      act: ids => helpActions.revealSet(ids), can: canReveal },
    { id: 'check-clue-btn',    label: () => 'Check ' + clueNoun(),   cells: clueCells,
      act: ids => helpActions.checkSet(ids),  can: canCheck },
    { id: 'reveal-clue-btn',   label: () => 'Reveal ' + clueNoun(),  cells: clueCells,
      act: ids => helpActions.revealSet(ids), can: canReveal },
    { id: 'check-puzzle-btn',  label: () => 'Check puzzle',          cells: () => checker.cellIds,
      act: ids => helpActions.checkSet(ids),  can: canCheck },
    { id: 'reveal-puzzle-btn', label: () => 'Reveal puzzle',         cells: () => checker.cellIds,
      act: ids => helpActions.revealSet(ids), can: canReveal },
  ];
  const revealPuzzle = rows.find(row => row.id === 'reveal-puzzle-btn');
  for (const row of rows) {
    row.btn = htmlEl('button',
      { id: row.id, type: 'button', class: 'menu-row', role: 'menuitem', disabled: '' }, row.label());
    // Every row acts on its first click but Reveal puzzle, which setupArmedButton wires.
    if (row !== revealPuzzle) row.btn.addEventListener('click', () => row.act(row.cells()));
  }
  const revealPuzzleBtn = revealPuzzle.btn;
  // Reveal puzzle closes the panel itself, once confirmed: the arming click must not.
  const revealArm = setupArmedButton(
    revealPuzzleBtn, () => { revealPuzzle.act(revealPuzzle.cells()); helpMenu.close(); }, refocus);
  const helpMenu = setupHelpMenu(refocus, rows.map(row => row.btn), [revealPuzzleBtn]);
  helpMenu.onClosed(revealArm.disarm);

  // Assigning textContent replaces the text node even when the string is unchanged, and
  // this runs on every syncUI.
  const setLabel = (btn, text) => { if (btn.textContent !== text) btn.textContent = text; };
  return {
    syncHelp() {
      // A solved board takes no help (makeHelpActions guards the actions too).
      const solved = checker.isSolved();
      for (const row of rows) {
        setLabel(row.btn, row.label());
        row.btn.disabled = solved || !row.cells().some(row.can);
      }
    },
    helpMenu,
  };
}

// Whether the current layout is one view high rather than as tall as its content. The
// layout CSS sets the custom property --fills-view: 1 (phone.css for the phone layout,
// Crushword's base.css for its desktop fill layout), so CSS and script share one
// definition and can't disagree about which layout is showing. Read live: it changes
// when a resize crosses a layout's media query.
function fillsView(win = window, root = win.document.documentElement) {
  return win.getComputedStyle(root).getPropertyValue('--fills-view').trim() === '1';
}

// Posts the page height to an embedding parent whenever it changes
// (docs/CROSS_TOOL_SPEC.md -> "Embedding — auto-sizing"); does nothing when the page
// isn't framed or ResizeObserver is missing. Height isn't sensitive, so '*' is fine.
// A layout that fills its view (fillsView) adds `fill: true`: its view is one screen of
// the frame high, so the frame can't take its height from the page and must be one
// screen of the host high. Re-posts when `fill` changes even at the same height, since
// a resize can switch layouts. DOM-coupled, tested via mocks.
function setupEmbedResize({ win = window, root = document.documentElement, RO = win.ResizeObserver } = {}) {
  if (!win.parent || win.parent === win || !RO) return null;
  let last = -1, lastFill = false;
  const ro = new RO(() => {
    // The root's own box height, not scrollHeight: scrollHeight is never below the
    // iframe's viewport, so a page that shrank after the host sized the frame would read
    // as unchanged.
    const height = Math.ceil(root.getBoundingClientRect().height);
    const fill = fillsView(win, root);
    if (height === last && fill === lastFill) return;
    last = height;
    lastFill = fill;
    const msg = { type: 'varietypack:resize', height };
    if (fill) msg.fill = true;
    win.parent.postMessage(msg, '*');
  });
  ro.observe(root);
  return ro;
}

// The switch tip: a solver who switches direction, mode or loop with the mouse is told
// once that the period key does it too (docs/CROSS_TOOL_SPEC.md → "Period key —
// direction/mode toggle").

const SWITCH_TIP_PREF = 'vp:pref:usedSwitchKey';
const SWITCH_TIP_GAP = 8;        // px between the tip and what it points at
const SWITCH_TIP_MARGIN = 8;     // px between the tip and the window's edge
const SWITCH_TIP_MS = 3000;      // how long it stays up
const SWITCH_TIP_FADE_MS = 200;  // its fade out: .switch-tip's transition (shared/base.css)

// Pure: decides whether a tip may show. claim() says yes at most once per page, and never
// once the solver has switched with the "." key (noteKey, given that keydown), here or on
// an earlier page: that is remembered in `storage` (boolPref), so unusable storage only
// costs the memory. A keydown the page dispatched itself doesn't count: the phone view's
// drawn switch key sends one, and pressing it teaches nothing about the "." key.
function makeSwitchTipGate(storage) {
  const pref = boolPref(SWITCH_TIP_PREF, false, storage);
  let done = pref.load();
  return {
    claim() {
      if (done) return false;
      done = true;
      return true;
    },
    noteKey(e) {
      if (!e.isTrusted) return;
      done = true;
      pref.save(true);
    },
  };
}

// Pure: where the tip goes, in viewport coordinates, given the rects of its `target` and
// of the `board` the target sits on (null for a target off the board, such as the
// toggle), the tip's size, and the `viewport` it must stay in: its width, and the top and
// bottom of the part nothing fixed covers. The tip goes below the target, or above it
// when the target's center is in the board's bottom half, so it covers the board's
// emptier side; it takes the other side when only that one fits. It is centered on the
// target as far as the window allows; `arrowX`, from the tip's left edge, keeps the arrow
// on the target's center either way.
function switchTipPlacement({ target, board, tip, viewport }) {
  const cx = target.left + target.width / 2;
  const half = tip.width / 2;
  const center = Math.min(Math.max(cx, SWITCH_TIP_MARGIN + half), viewport.width - SWITCH_TIP_MARGIN - half);
  const left = center - half;

  // Which side: the board's emptier one, unless only the other fits.
  const belowTop = target.top + target.height + SWITCH_TIP_GAP;
  const aboveTop = target.top - SWITCH_TIP_GAP - tip.height;
  const fitsBelow = belowTop + tip.height <= viewport.bottom - SWITCH_TIP_MARGIN;
  const fitsAbove = aboveTop >= viewport.top + SWITCH_TIP_MARGIN;
  let above = !!board && target.top + target.height / 2 > board.top + board.height / 2;
  if (above ? !fitsAbove && fitsBelow : !fitsBelow && fitsAbove) above = !above;

  return { left, top: above ? aboveTop : belowTop, arrowX: cx - left, above };
}

// Browser-only: fills the empty `.puzzle-toggle` group `group` with one button per
// option, `{ value, label }`, and wires them with a single delegated listener. A click
// on the other option calls `onSelect(value)` and then points the switch tip at the
// group; a click on the active option still calls `onSelect`, with no tip. Returns
// `sync(value)`, which an engine calls from its syncUI to mark the active option
// (`.active`, and `aria-pressed` for assistive tech) and to tell the group what a
// click would switch from.
function setupToggle(group, options, { onSelect, switchTip }) {
  let current;
  const buttons = options.map(({ label }) =>
    htmlEl('button', { type: 'button', class: 'toggle-opt', 'aria-pressed': 'false' }, label));
  group.append(...buttons);
  group.addEventListener('click', e => {
    const i = buttons.indexOf(e.target.closest('.toggle-opt'));
    if (i < 0) return;
    const switched = options[i].value !== current;
    onSelect(options[i].value);
    if (switched) switchTip.atToggle(group);
  });
  return {
    sync(value) {
      current = value;
      buttons.forEach((btn, i) => {
        const on = options[i].value === value;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    },
  };
}

// Browser-only: wires the switch tip. `what` ends its text ("… to switch inward /
// outward"). Returns what an engine calls after a switch that changed something:
// atCell(cell) after a click on the active cell, pointing at that cell; atToggle(toggle)
// after a click on the other toggle option, beside the toggle; noteKey(e) with the "."
// keydown that switched, which stops the tip as makeSwitchTipGate says. A tip shows only
// for a click made with a mouse, as makeSwitchTipGate allows, never on a solved board
// (`isSolved()`), where "." does nothing, and never in the phone view, whose drawn
// keyboard has its own switch key. It leaves after SWITCH_TIP_MS, or at the next key or
// press.
//
// The tip goes in the nearest positioned box around its target, so it scrolls with it
// (Crushword's and Marching Bands' sticky grid box), or else in the page. It exists only
// while it shows: no invisible node lingers over the board.
function setupSwitchTip(what, { isSolved }) {
  const gate = makeSwitchTipGate();
  let tip = null, timer = null;

  // Leaving: fade, then remove. A newer tip can't be one this removes.
  function hide() {
    if (!tip) return;
    const el = tip;
    tip = null;
    clearTimeout(timer);
    el.classList.remove('shown');
    setTimeout(() => el.remove(), SWITCH_TIP_FADE_MS);
  }

  // What made the coming click: the pointer type of the press before it, or nothing
  // after a key, since Space or Enter on a focused button clicks it too. A touch or pen
  // user may have no "." key to learn.
  let pointer = null;
  document.addEventListener('keydown', () => { pointer = null; hide(); }, true);
  document.addEventListener('pointerdown', e => { pointer = e.pointerType; hide(); }, true);

  // The positioned box the tip goes in, and the viewport point its own origin is at. A
  // cell's search starts above its <svg>, which can't hold HTML.
  function holderOf(target) {
    let el = (target.ownerSVGElement || target).parentElement;
    for (; el && el !== document.body; el = el.parentElement) {
      if (getComputedStyle(el).position !== 'static') {
        const r = el.getBoundingClientRect();
        return { el, x: r.left + el.clientLeft - el.scrollLeft, y: r.top + el.clientTop - el.scrollTop };
      }
    }
    const r = document.documentElement.getBoundingClientRect();
    return { el: document.body, x: r.left, y: r.top };
  }

  function show(target, board) {
    if (pointer !== 'mouse' || isSolved() ||
        document.documentElement.classList.contains(PHONE_CLASS)) return;
    if (!gate.claim()) return;
    const el = htmlEl('div', { class: 'switch-tip', 'aria-hidden': 'true' },
      'Tip: press ', htmlEl('b', {}, '.'), ` (period) to switch ${what}`);
    const holder = holderOf(target);
    holder.el.append(el);
    // The fixed active-clue bar, where a tool has one, covers the window's top.
    const clueBar = document.getElementById('active-clue-bar');
    const p = switchTipPlacement({
      target: target.getBoundingClientRect(),
      board: board ? board.getBoundingClientRect() : null,
      tip: { width: el.offsetWidth, height: el.offsetHeight },
      viewport: {
        width: document.documentElement.clientWidth,
        top: clueBar ? Math.max(0, clueBar.getBoundingClientRect().bottom) : 0,
        bottom: document.documentElement.clientHeight,
      },
    });
    el.style.left = (p.left - holder.x) + 'px';
    el.style.top = (p.top - holder.y) + 'px';
    el.style.setProperty('--arrow-x', p.arrowX + 'px');
    el.classList.toggle('above', p.above);
    el.classList.add('shown');   // after the layout read above, so the fade in runs
    tip = el;
    timer = setTimeout(hide, SWITCH_TIP_MS);
  }

  return {
    atCell: cell => show(cell, cell.ownerSVGElement),
    atToggle: toggle => show(toggle, null),
    noteKey: e => gate.noteKey(e),
  };
}

export {
  svgEl, htmlEl, setClueHtml, clueTextEl, onClueClick, renderByline, renderInstructions, setupArmedButton, setupRebusButton,
  setupPopupMenu, nextMenuItem, isKeyboardFocus, HELP_BTN_ID, MENU_BTN_ID,
  scrollByKey, setupClueBar, scrollIntoViewBelow, centerWithin, storageKey, setupStorage, flashWrong, FLASH_WRONG_MS,
  setupMarkLayer,
  setupKeydown, setupCellClicks, setupCongratsDialog, setupKeysOverlay, setupOptionsMenu,
  menuToggle, boolPref, setupControls, setupHelpMenu, setupEmbedResize, fillsView, PHONE_CLASS,
  makeSwitchTipGate, switchTipPlacement, setupSwitchTip, setupToggle,
};
