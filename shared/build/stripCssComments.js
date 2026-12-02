'use strict';
// Removes the comments from a stylesheet, so a page doesn't ship the maintainers' notes.
// Build-path code (the studio bundles it), so it can't use esbuild; CSS comments don't
// nest, so a scan that skips strings is enough. A comment on lines of its own takes
// those lines with it, and the blank lines that leaves are collapsed, so a comment-only
// edit to a stylesheet changes no byte of the page.
function stripCssComments(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      // A string: copied whole, since `/*` inside it is text. A backslash escapes the
      // next character, and an unescaped newline ends a bad string.
      let j = i + 1;
      while (j < css.length && css[j] !== ch && css[j] !== '\n') j += css[j] === '\\' ? 2 : 1;
      out += css.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      // Alone on its lines: drop the indentation before it and the line break after.
      const lineStart = out.lastIndexOf('\n') + 1;
      const rest = /^[ \t]*(\n|$)/.exec(css.slice(i));
      if (rest && /^[ \t]*$/.test(out.slice(lineStart))) {
        out = out.slice(0, lineStart);
        i += rest[0].length;
      }
    } else {
      out += ch;
      i++;
    }
  }
  return out.replace(/\n{3,}/g, '\n\n');
}

module.exports = { stripCssComments };
