// Runs inside each drawn block. It reports size and selections, and marks commented words without touching the block's own elements.
import { normalise, shorten } from '../lib/quote.js';
const say = m => parent.postMessage({ mdc: true, ...m }, '*');
let marks = [], active = null, colour = '#f0a800', layer = null, queued = false, found = new Map();

function words() {
  const nodes = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: n => /^(?:script|style|noscript|template|title)$/i.test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  // A space between elements, so that words in neighbouring boxes stay apart.
  let text = ''; while (w.nextNode()) { nodes.push([w.currentNode, text.length]); text += w.currentNode.data + ' '; }
  return { nodes, norm: normalise(text) };
}
function all(norm, quote) {
  const [a, b] = quote.split(' … '), out = [];
  for (let i = a ? norm.s.indexOf(a) : -1; i >= 0; i = norm.s.indexOf(a, i + 1)) {
    if (!b) { out.push([norm.map[i], norm.map[i + a.length - 1] + 1]); continue; }
    const j = norm.s.indexOf(b, i + a.length); if (j >= 0 && j - i < 5000) out.push([norm.map[i], norm.map[j + b.length - 1] + 1]);
  }
  return out;
}
function range(nodes, [from, to]) {
  const at = o => { let k = nodes.length - 1; while (k > 0 && nodes[k][1] > o) k--; return [nodes[k][0], Math.min(o - nodes[k][1], nodes[k][0].length)]; };
  const r = document.createRange(), [x, i] = at(from), [y, j] = at(to - 1); r.setStart(x, i); r.setEnd(y, Math.min(j + 1, y.length)); return r;
}
function draw() {
  queued = false; if (!document.body) return;
  if (!layer) {
    const host = document.createElement('div'); host.setAttribute('style', 'all:initial;position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none');
    layer = host.attachShadow({ mode: 'closed' }); layer.host = host; document.documentElement.append(host);
  }
  const { nodes, norm } = words(), places = {}, missing = [], boxes = []; found = new Map();
  for (const m of marks) {
    const hits = m.quote ? all(norm, m.quote) : [], hit = hits.length === m.of ? hits[m.nth - 1] : null; // better no mark than one on the wrong words
     places[m.id] = null; if (!hit) { if (m.quote) missing.push(m.id); continue; }
    const rects = [...range(nodes, hit).getClientRects()].filter(r => r.width > 1 && r.height > 1); if (!rects.length) continue; // on a hidden slide, for example
    found.set(m.id, rects); places[m.id] = rects[0].top;
    for (const r of rects) {
      const d = document.createElement('div');
      d.setAttribute('style', `position:absolute;left:${r.left + scrollX}px;top:${r.top + scrollY}px;width:${r.width}px;height:${r.height}px;border-radius:2px;background:${m.open ? `color-mix(in srgb, ${colour} 16%, transparent)` : 'rgb(120 135 150 / .14)'};box-shadow:0 0 0 ${m.id === active ? 3 : 2}px ${m.open ? colour : '#8a97a5'};`);
      boxes.push(d);
    }
  }
  layer.replaceChildren(...boxes);
  const b = document.body, s = getComputedStyle(b), full = b.offsetHeight + parseFloat(s.marginTop) + parseFloat(s.marginBottom), over = document.documentElement.scrollHeight;
  say({ type: 'layout', height: Math.ceil(over > innerHeight ? Math.max(full, over) : full), places, missing });
}
// A timer, because browsers pause animation frames in blocks that are scrolled out of view.
const redraw = () => { if (!queued) { queued = true; setTimeout(draw, 20); } };
addEventListener('message', e => { if (e.source !== parent || !e.data || !e.data.mdc) return; marks = e.data.marks; active = e.data.active; colour = e.data.colour || colour; if (e.data.clear) getSelection().removeAllRanges(); redraw(); });
addEventListener('load', () => { redraw(); setTimeout(redraw, 400); setTimeout(redraw, 1500); say({ type: 'ready' }); });
addEventListener('resize', redraw); addEventListener('scroll', redraw, true); addEventListener('transitionend', redraw, true); addEventListener('animationend', redraw, true);
document.addEventListener('DOMContentLoaded', () => {
  new ResizeObserver(redraw).observe(document.body);
  new MutationObserver(redraw).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  redraw(); say({ type: 'ready' });
});
let timer;
document.addEventListener('selectionchange', () => { clearTimeout(timer); timer = setTimeout(() => {
  const s = getSelection(), text = s.toString().trim(); if (!text || s.isCollapsed) return say({ type: 'pick' });
  const r = s.getRangeAt(0), { nodes, norm } = words();
  // Work from the text nodes, since the browser's own string differs in spacing and case.
  let from = null, to = null; for (const [n, o] of nodes) { if (!r.intersectsNode(n)) continue; const a = r.startContainer === n ? r.startOffset : 0, b = r.endContainer === n ? r.endOffset : n.length; if (a < b && n.data.slice(a, b).trim()) { from ??= o + a; to = o + b; } }
  if (from === null) return say({ type: 'pick' });
  const i = norm.map.findIndex(x => x >= from); let j = norm.map.findIndex(x => x >= to); if (j < 0) j = norm.map.length;
  const quote = shorten(norm.s.slice(i, j)), hits = all(norm, quote), nth = hits.findIndex(h => h[0] >= from - 1 && h[0] < to) + 1, b = r.getBoundingClientRect();
  say({ type: 'pick', quote, nth: nth || 1, of: hits.length || 1, left: b.left, top: b.top, width: b.width, bottom: b.bottom });
}, 120); });
addEventListener('click', e => {
  if (!getSelection().isCollapsed) return;
  for (const [id, rects] of found) if (rects.some(r => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return say({ type: 'hit', id });
}, true);
