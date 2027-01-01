// What the reader shows for a document: the page, its threads, and the history placed on today's text.
import * as core from './core.js';

export function view(text, history, draw) {
  const threads = core.parse(text), found = core.blocksIn(text), places = [];
  const open = threads.filter(t => t.text).map(t => {
    const range = t.block === null && core.placeOpen(text, t); if (range) places.push({ id: t.id, range, open: true });
    // The words may have been rewritten or removed since. The comment stays where they were, and says so.
    const now = !t.quote || t.block !== null || t.anchor ? null : range ? 'changed' : 'gone';
    return { id: t.id, now, quote: t.quote, from: t.from, text: t.text, replies: t.replies, waiting: t.waiting, at: t.start, block: t.block, nth: t.nth, of: t.of };
  });
  // An undone "resolve" leaves its copy in the history, so open threads win.
  const resolved = history.filter(e => !threads.some(t => t.id === e.id)).map((e, i) => {
    const range = core.placeResolved(text, e, threads), id = `r${i}-${e.id}`, block = e.block ? core.placeResolvedBlock(text, e, threads) : null;
    if (range) places.push({ id, range, open: false });
    return { ...e, key: id, context: undefined, block, nth: e.nth || 1, of: e.of || 1, placed: !!range || block !== null, at: range ? range[1] : block !== null ? found[block].end : text.length + 1 };
  });
  return { html: core.render(text, places), blocks: found.map(draw), threads: open, resolved };
}

// The document may have changed since the page was drawn, so carry a selection or block over to the current text.
export function carry(old, text, matches, b) {
  if (old === text) return b;
  const gone = new Error('That part has just been changed. Try again.'); if (old === undefined) throw gone;
  if (b.block !== undefined) {
    const was = core.blocksIn(old)[b.block], now = core.blocksIn(text); if (!was) throw gone;
    const at = now.findIndex(k => k.kind === was.kind && (k.kind === 'file' ? k.url === was.url : k.source === was.source));
    if (at >= 0) return { ...b, block: at };
    if (now[b.block] && now[b.block].kind === was.kind) return b;
    throw gone;
  }
  const sel = old.slice(b.start, b.end), at = sel ? matches(text, sel) : []; if (!at.length) throw gone;
  const start = at.reduce((x, y) => Math.abs(y - b.start) < Math.abs(x - b.start) ? y : x);
  return { ...b, start, end: start + sel.length };
}
