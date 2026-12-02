import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

function fit(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

// A textarea that grows with its text, so long clues stay visible. It fits again when its
// width changes (a resized window or column rewraps the text); a change of height alone,
// including its own, is ignored, so fitting can't feed back into itself. With `fitting`
// false it writes no height (and clears the one it wrote), so a stylesheet can size it.
export function AutoTextarea({ value, onInput, fitting = true, ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    if (fitting) fit(ref.current);
    else ref.current.style.height = '';
  }, [value, fitting]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      if (fitting) fit(el);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitting]);
  return <textarea ref={ref} rows={1} value={value} onInput={onInput} {...rest} />;
}
