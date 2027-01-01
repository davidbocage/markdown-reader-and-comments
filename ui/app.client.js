'use strict';
// The page inside the editor tab. It talks to the extension through messages.
const host = acquireVsCodeApi(), waiting = new Map(); let calls = 0;
const $ = id => document.getElementById(id), doc = $('doc'), side = $('side'), add = $('add'), show = $('show');
const kept = host.getState() || {}, remember = () => host.setState({ show: show.checked, metaOpen }); let metaOpen = !!kept.metaOpen;
let data = null, last = '', active = null, draft = null, picked = null, replies = {}, busy = false, frames = new Map();
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
let toastTimer; function toast(m) { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 6000); }
const api = (action, body) => new Promise((ok, fail) => { const id = ++calls; waiting.set(id, [ok, fail]); host.postMessage({ id, action, body }); });
// Nothing moves while a button is held down, or the click would miss it.
let held = false, later = null;
const release = () => { if (!held) return; held = false; const d = later; later = null; d ? take(d) : place(); };
side.addEventListener('pointerdown', () => held = true, true);
for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, e => { if (t !== 'blur' || e.target === window) setTimeout(release); }, true);
function take(d) { if (held) { later = d; return; } const s = JSON.stringify(d); if (s === last) return; last = s; data = d; draw(); }
async function act(path, body, after) {
  if (busy) return; busy = true;
  try { const d = await api(path, body); if (after) after(d); last = ''; take(d); return true; }
  catch (e) { toast(e.message); } finally { busy = false; }
}

// ---- drawing
const runs = () => [...doc.querySelectorAll('[data-s]')];
const marksFor = id => runs().filter(r => (r.dataset.c || '').split(' ').includes(id));
function visible() {
  const done = show.checked ? data.resolved.map(r => ({ ...r, id: r.key, thread: r.id, done: true })) : [];
  return [...data.threads, ...done].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}
function showMeta() {
  const m = doc.querySelector('.meta'), b = $('meta'); b.hidden = !m; if (!m) return;
  const n = new Set([...m.querySelectorAll('.hl')].flatMap(r => r.dataset.c.split(' ')).filter(id => data.threads.some(t => t.id === id))).size;
  m.hidden = !metaOpen; b.setAttribute('aria-expanded', metaOpen); b.textContent = metaOpen ? 'Hide front matter' : `Show front matter${n ? ` (${n} open)` : ''}`;
}
function draw() {
  const focus = document.activeElement && document.activeElement.dataset.key, sel = focus && [document.activeElement.selectionStart, document.activeElement.selectionEnd];
  paint(); theme(); showMeta();
  for (const i of doc.querySelectorAll('img[data-src]')) i.src = i.dataset.src.startsWith('/') ? data.root + i.dataset.src : new URL(i.dataset.src, data.folder);
  for (const i of doc.querySelectorAll('img')) i.onload = place;
  for (const r of runs()) if (!show.checked && r.classList.contains('done')) r.classList.remove('hl', 'done');
  if (draft && draft.version !== data.version) draft.stale = true;
  markDraft();
  const list = visible(), asks = data.threads.filter(t => !t.waiting).length, n = data.threads.length;
  $('ask').hidden = !n; $('summary').textContent = n ? `${n} open${asks ? `, ${asks} waiting for you` : ''}` : 'No open comments';
  $('clear').hidden = !n && !data.resolved.length;
  $('toggle').hidden = !data.resolved.length; $('toggle').lastElementChild.textContent = `Show resolved (${data.resolved.length})`;
  side.replaceChildren(...list.map(card), ...(draft ? [composer()] : []));
  if (!list.length && !draft) side.append(el('p', { className: 'empty', textContent: 'Select some text to comment on it.' }));
  notes();
  if (focus) { const t = side.querySelector(`[data-key="${CSS.escape(focus)}"]`); if (t) { t.focus(); t.setSelectionRange(...sel); } }
  activate(active);
}
// Redraws the page but leaves blocks that did not change alone, so a slide deck keeps its place.
function paint() {
  const t = document.createElement('template'); t.innerHTML = data.html; // built by the server from markdown, with raw HTML left out
  const old = new Map([...frames.values()].map(f => [f.key, f])), next = new Map(), kids = [...t.content.childNodes]; let last = -1;
  const order = [...doc.children];
  const keep = kids.map(n => {
    if (!n.classList || !n.classList.contains('block')) return n;
    const i = +n.dataset.b, k = data.blocks[i], had = old.get(k.key); let f;
    if (had && order.indexOf(had.box) > last) { f = had; last = order.indexOf(had.box); old.delete(k.key); } else f = frame(k, n);
    f.i = i; next.set(i, f); return f.box;
  });
  const stay = new Set(keep); for (const n of [...doc.childNodes]) if (!stay.has(n)) n.remove();
  let at = doc.firstChild; for (const n of keep) { if (n === at) at = at.nextSibling; else doc.insertBefore(n, at); }
  frames = next;
}
function frame(k, box) {
  const f = { key: k.key, box, places: {}, grown: 0 };
  if (k.missing) box.append(el('p', { className: 'missing', textContent: k.missing }));
  else {
    f.view = el('iframe', { title: k.title, src: k.src }); f.view.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox'); f.view.style.height = '480px'; box.append(f.view);
  }
  box.append(el('div', { className: 'tools' }, el('button', { textContent: 'Comment on this block', onclick: () => compose({ block: f.i, quote: '', nth: 1, of: 1, version: data.version, text: '', y: box.getBoundingClientRect().top - side.getBoundingClientRect().top }) }),
    k.missing ? null : el('a', { textContent: 'Open full size', href: k.src, target: '_blank', rel: 'noopener' })));
  return f;
}
function tell() {
  const list = data ? visible() : [], colour = getComputedStyle(document.documentElement).getPropertyValue('--mark-line').trim();
  for (const [i, f] of frames) if (f.view && f.view.contentWindow) f.view.contentWindow.postMessage({ mdc: true, active, colour, clear: !!draft, marks: [...list.filter(t => t.block === i && t.quote).map(t => ({ id: t.id, quote: t.quote, nth: t.nth, of: t.of, open: !t.done })), ...(draft && draft.block === i && draft.quote ? [{ id: 'draft', quote: draft.quote, nth: draft.nth, of: draft.of, open: true }] : [])] }, '*');
}
addEventListener('message', e => {
  const f = [...frames.values()].find(f => f.view && f.view.contentWindow === e.source), m = e.data; if (!f || !m || !m.mdc) return;
  if (m.type === 'ready') tell();
  if (m.type === 'layout') {
    const h = Math.min(6000, m.height < 40 ? 480 : m.height), now = parseInt(f.view.style.height), t = Date.now();
    // A page sized to its window can grow forever as we fit it, so stop chasing that.
    f.grown = h > now && t - (f.last || 0) < 1000 ? f.grown + 1 : 0; if (h !== now && f.grown < 6 && Number.isFinite(h)) { f.view.style.height = h + 'px'; f.last = t; }
    f.places = m.places || {}; f.missing = new Set(m.missing); notes(); place();
  }
  if (m.type === 'pick') {
    if (!m.quote) { if (picked && picked.block !== undefined) hidePick(); return; }
    const b = f.view.getBoundingClientRect(); getSelection().removeAllRanges();
    picked = { block: f.i, quote: String(m.quote).slice(0, 200), nth: m.nth, of: m.of, version: data.version, text: '', y: b.top + m.top - side.getBoundingClientRect().top };
    offer(b.left + m.left, b.top + m.top, m.width, b.top + m.bottom);
  }
  if (m.type === 'hit' && side.querySelector(`[data-id="${CSS.escape(String(m.id))}"]`)) activate(m.id);
});
const sheet = new CSSStyleSheet(); document.adoptedStyleSheets = [sheet]; let warned = '';
function theme() {
  sheet.replaceSync(data.css);
  const w = data.problems.join(' '); if (w && w !== warned) toast(w); warned = w;
}
const message = m => el('p', { className: 'msg' }, el('b', { textContent: m.from || 'You' }), m.text);
function box(key, label, value, onSend, onCancel, onInput) {
  const send = el('button', { className: 'main', textContent: label, disabled: !value.trim() });
  const area = el('textarea', { value, placeholder: label === 'Reply' ? 'Reply' : 'What should change?', ariaLabel: label }); area.dataset.key = key;
  area.oninput = () => { onInput(area.value); send.disabled = !area.value.trim(); place(); };
  area.onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !send.disabled) send.click(); if (e.key === 'Escape') onCancel(); };
  send.onclick = () => onSend(area.value);
  return [area, el('div', { className: 'row' }, send, el('button', { textContent: 'Cancel', onclick: onCancel }))];
}
function card(t) {
  const c = el('div', { className: 'card' + (t.done ? ' done' : ''), tabIndex: -1 }); c.dataset.id = t.id;
  if (t.quote || t.block != null) c.append(el('blockquote', { textContent: t.quote || data.blocks[t.block].title, title: t.quote || '' }));
  if (!t.done) c.append(el('div', { className: 'note', hidden: true }));
  c.append(message(t), ...t.replies.map(message));
  if (t.done) {
    const when = new Date(t.resolvedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    c.append(el('div', { className: 'state', textContent: (t.how === 'removed' ? 'Removed from the document' : `Resolved by ${t.resolvedBy || 'you'}`) + `, ${when}` + (t.placed ? '' : '. The text it was about is gone.') }),
      el('div', { className: 'row' }, el('button', { textContent: 'Reopen', onclick: () => act('reopen', { id: t.thread, resolvedAt: t.resolvedAt }) })));
  } else {
    c.append(el('div', { className: 'state' + (t.waiting ? '' : ' ask'), textContent: t.waiting ? 'Waiting for the agent' : 'Waiting for you' }));
    if (replies[t.id] !== undefined) c.append(...box('r' + t.id, 'Reply', replies[t.id], text => act('reply', { id: t.id, text }, () => delete replies[t.id]), () => { delete replies[t.id]; draw(); }, v => replies[t.id] = v));
    else c.append(el('div', { className: 'row' },
      el('button', { textContent: 'Reply', onclick: () => { replies[t.id] = ''; active = t.id; draw(); side.querySelector(`[data-key="${CSS.escape('r' + t.id)}"]`).focus(); } }),
      el('button', { textContent: 'Resolve', onclick: () => act('resolve', { id: t.id }) })));
  }
  c.addEventListener('click', e => { if (!e.target.closest('button, textarea')) activate(t.id, true); });
  return c;
}
function composer() {
  const c = el('div', { className: 'card on' }); c.dataset.id = 'draft';
  c.append(el('blockquote', { textContent: draft.quote || data.blocks[draft.block].title }), ...box('draft', 'Comment', draft.text,
    text => act('comment', { version: draft.version, start: draft.start, end: draft.end, block: draft.block, quote: draft.quote, nth: draft.nth, of: draft.of, text }, () => draft = null), () => { draft = null; draw(); }, v => draft.text = v));
  return c;
}
function activate(id, scroll) {
  active = id;
  for (const r of doc.querySelectorAll('.on')) r.classList.remove('on');
  for (const c of side.children) c.classList.toggle('on', c.dataset.id === id || c.dataset.id === 'draft');
  const m = id ? marksFor(id) : []; if (scroll && m[0] && m[0].closest('.meta') && !metaOpen) { metaOpen = true; showMeta(); } m.forEach(r => r.classList.add('on'));
  const own = [...visible(), ...(draft ? [draft] : [])].find(t => t.id === id); for (const [i, f] of frames) f.box.classList.toggle('on', !!own && own.block === i);
  tell(); if (scroll && !m[0] && own && frames.has(own.block)) frames.get(own.block).box.scrollIntoView({ block: 'nearest' });
  if (scroll && m[0]) { const b = m[0].getBoundingClientRect(); if (b.top < 60 || b.bottom > innerHeight) m[0].scrollIntoView({ block: 'center' }); }
  place();
}
// Says when the words a comment was about are no longer there.
function notes() {
  for (const t of data.threads) {
    const n = side.querySelector(`[data-id="${CSS.escape(t.id)}"] .note`), f = t.block != null && frames.get(t.block); if (!n) continue;
    n.textContent = t.now === 'changed' ? 'This text has changed since the comment.' : t.now === 'gone' ? 'The text this was about is gone.' : f && f.missing && f.missing.has(t.id) ? 'These words are not showing in the block now.' : '';
    n.hidden = !n.textContent;
  }
}
// Cards sit level with their text; the active one keeps its place and the others make room.
function place() {
  if (!data || held || innerWidth <= 640) return;
  const top0 = side.getBoundingClientRect().top, cards = [...side.querySelectorAll('.card')];
  let below = 0;
  const threads = visible(), items = cards.map(c => {
    const id = c.dataset.id, own = id === 'draft' ? draft : threads.find(t => t.id === id), f = own && own.block != null && frames.get(own.block);
    const m = f ? [] : c.dataset.id === 'draft' ? [] : marksFor(c.dataset.id).map(r => r.closest('[hidden]') ? doc : r); // hidden front matter sits at the top
    const y = f ? f.box.getBoundingClientRect().top - top0 + (f.places[id] || 0) : m[0] ? m[0].getBoundingClientRect().top - top0 : c.dataset.id === 'draft' ? draft.y : null; if (y != null) below = Math.max(below, y);
    return { c, y, h: c.offsetHeight + 10 };
  });
  items.forEach(i => { if (i.y == null) i.y = below + 1; }); items.sort((a, b) => a.y - b.y);
  const k = items.findIndex(i => i.c.dataset.id === (draft ? 'draft' : active)), p = Math.max(k, 0);
  if (!items.length) return;
  items[p].t = Math.max(0, items[p].y);
  for (let i = p + 1; i < items.length; i++) items[i].t = Math.max(items[i].y, items[i - 1].t + items[i - 1].h);
  for (let i = p - 1; i >= 0; i--) items[i].t = Math.min(items[i].y, items[i + 1].t - items[i].h);
  const over = Math.min(0, ...items.map(i => i.t)); // never above the page
  let end = 0; for (const i of items) { i.t = Math.max(i.t - over, end); end = i.t + i.h; i.c.style.top = i.t + 'px'; }
  side.style.minHeight = end + 'px';
}

// ---- selecting text
function hidePick() { add.hidden = true; picked = null; }
function readSelection() {
  const s = getSelection(); if (!s.rangeCount || s.isCollapsed || !doc.contains(s.getRangeAt(0).commonAncestorContainer)) { if (!picked || picked.block === undefined) hidePick(); return; }
  const range = s.getRangeAt(0); let start = null, end = null;
  for (const r of runs()) {
    if (r.closest('[hidden]')) continue;
    const t = r.firstChild; if (!range.intersectsNode(t)) continue;
    const a = range.startContainer === t ? range.startOffset : 0, b = range.endContainer === t ? range.endOffset : t.length; if (a >= b) continue;
    if (start === null) start = +r.dataset.s + a; end = +r.dataset.s + b;
  }
  if (start === null || !s.toString().trim()) return hidePick();
  const b = range.getBoundingClientRect(); picked = { start, end, quote: s.toString().trim(), version: data.version, text: '', y: b.top - side.getBoundingClientRect().top };
  offer(b.left, b.top, b.width, b.bottom);
}
function offer(left, top, width, bottom) {
  add.hidden = false; add.style.left = Math.max(8, Math.min(left + width / 2 - 45, innerWidth - 110)) + scrollX + 'px';
  add.style.top = (top > 100 ? top - 40 : bottom + 8) + scrollY + 'px';
}
// Keeps the chosen words lit while the comment is written. A highlight can cover part of a run, where a class cannot.
function markDraft() {
  CSS.highlights.delete('draft'); if (!draft || draft.stale || draft.block !== undefined) return;
  const ranges = runs().flatMap(r => {
    const t = r.firstChild, s = +r.dataset.s, a = Math.max(0, draft.start - s), b = Math.min(t.length, draft.end - s); if (a >= b) return [];
    const g = document.createRange(); g.setStart(t, a); g.setEnd(t, b); return [g];
  });
  CSS.highlights.set('draft', new Highlight(...ranges));
}
function compose(d) { draft = d; getSelection().removeAllRanges(); hidePick(); draw(); const t = side.querySelector('[data-key=draft]'); t.focus(); t.scrollIntoView({ block: 'nearest' }); }
document.addEventListener('selectionchange', () => { clearTimeout(readSelection.t); readSelection.t = setTimeout(readSelection, 120); });
add.onmousedown = e => e.preventDefault(); // keep the selection
add.onclick = () => { if (picked) compose(picked); };
doc.addEventListener('click', e => {
  const a = e.target.closest('a'), m = e.target.closest('.hl');
  if (a) { const h = a.getAttribute('href') || ''; if (/^[^:#]+\.(md|markdown)(#.*)?$/i.test(h)) { e.preventDefault(); act('open', { path: decodeURI(h.split('#')[0]) }); } else if (h.startsWith('#')) e.preventDefault(); return; }
  if (!getSelection().isCollapsed) return;
  activate(m ? m.dataset.c.split(' ').find(id => side.querySelector(`[data-id="${CSS.escape(id)}"]`)) : null);
});
show.checked = !!kept.show;
show.onchange = () => { remember(); draw(); };
$('meta').onclick = () => { metaOpen = !metaOpen; remember(); showMeta(); place(); };
$('clear').onclick = () => act('clear');
$('ask').onclick = () => act('ask');
addEventListener('resize', place);
new MutationObserver(tell).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] }); // a new theme
addEventListener('message', e => {
  if (e.source !== window && [...frames.values()].some(f => f.view && f.view.contentWindow === e.source)) return; // blocks cannot pose as the extension
  const m = e.data; if (!m) return;
  if (m.push) return take(m.push);
  const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); m.error ? w[1](new Error(m.error)) : w[0](m.result);
});
api('doc').then(take, e => toast(e.message));
