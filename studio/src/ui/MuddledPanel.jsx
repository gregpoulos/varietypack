import { kindName } from './kinds.js';

function countEntries(node) {
  if (Array.isArray(node)) return node.reduce((n, v) => n + countEntries(v), 0);
  if (node && typeof node === 'object') {
    return (typeof node.clue === 'string' ? 1 : 0) + Object.values(node).reduce((n, v) => n + countEntries(v), 0);
  }
  return 0;
}

// Build-only mode: an answers-hidden file can be test-solved and built, never edited.
export function MuddledPanel({ doc, check, onExport }) {
  const m = doc.muddled;
  const title = check?.title ?? m.title ?? 'Untitled';
  const byline = [m.author, m.date].filter(v => v !== undefined).join(' · ');
  const problems = check ? [...(check.parseError ? [check.parseError] : []), ...check.errors] : [];
  return (
    <section id="muddled-panel" aria-label="Answers-hidden file">
      <div>
        <h2>{title}</h2>
        {byline && <p class="by">{byline}</p>}
      </div>
      <div class="lock paper">
        <b>Answers are hidden in this file.</b>
        <span>You can test-solve it and build its puzzle page, but not edit it.</span>
      </div>
      {problems.length > 0 && (
        <div id="muddled-problems" class="lock paper">
          <b>This file can’t be built.</b>
          {problems.map((p, i) => <span key={i}>{p}</span>)}
        </div>
      )}
      <dl class="facts paper">
        <dt>Kind</dt><dd>{kindName(doc.kind)}</dd>
        <dt>Size</dt><dd>{countEntries(m)} entries</dd>
      </dl>
      <button type="button" class="btn red" onClick={onExport}>Export…</button>
    </section>
  );
}
