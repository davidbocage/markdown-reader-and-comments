'use strict';
const $ = id => document.getElementById(id), doc = $('doc'), side = $('side'), add = $('add'), show = $('show');
let file = null, data = null, active = null, draft = null, picked = null, replies = {}, busy = false, frames = new Map();
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
let toastTimer; function toast(m) { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 6000); }
async function api(path, body) {
  const r = await fetch('/api/' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error); return j;
}
async function act(path, body, after) {
  if (busy) return; busy = true;
  try { const d = await api(path, { file, ...body }); if (after) after(d); if (d.file === file) { data = d; draw(); } loadFiles(); return true; }
  catch (e) { toast(e.message); } finally { busy = false; }
}

async function loadFiles() {
  const { name, files } = await api('files');
  $('files').replaceChildren(el('h1', { textContent: name }), ...files.map(f => {
    const a = el('a', { href: '#' + encodeURI(f.file) }, el('span', { textContent: f.file }));
    if (f.open) a.append(el('small', { className: f.forYou ? 'ask' : '', textContent: f.open, title: f.open + ' open' + (f.forYou ? `, ${f.forYou} waiting for you` : '') }));
    if (f.file === file) a.setAttribute('aria-current', 'page');
    return a;
  }));
  return files;
}
async function open(f) {
  if (f !== file) { active = draft = null; replies = {}; }
  file = f; hidePick();
  try { data = await api('doc?file=' + encodeURIComponent(f)); } catch (e) { data = null; doc.replaceChildren(el('p', { className: 'empty', textContent: e.message })); side.replaceChildren(); return; }
  document.title = f; $('name').textContent = f; draw();
}

// ---- drawing
const runs = () => [...doc.querySelectorAll('[data-s]')];
const marksFor = id => runs().filter(r => (r.dataset.c || '').split(' ').includes(id));
function visible() {
  const done = show.checked ? data.resolved.map(r => ({ ...r, id: r.key, thread: r.id, done: true })) : [];
  return [...data.threads, ...done].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}
function draw() {
  const focus = document.activeElement && document.activeElement.dataset.key, sel = focus && [document.activeElement.selectionStart, document.activeElement.selectionEnd];
  paint(); theme();
  for (const i of doc.querySelectorAll('img[data-src]')) i.src = `/api/image?file=${encodeURIComponent(file)}&src=${encodeURIComponent(i.dataset.src)}`;
  for (const i of doc.querySelectorAll('img')) i.onload = place;
  for (const r of runs()) if (!show.checked && r.classList.contains('done')) r.classList.remove('hl', 'done');
  if (draft && draft.version !== data.version) draft.stale = true;
  const list = visible(), asks = data.threads.filter(t => !t.waiting).length, n = data.threads.length;
  $('summary').textContent = n ? `${n} open${asks ? `, ${asks} waiting for you` : ''}` : 'No open comments';
  $('toggle').hidden = !data.resolved.length; $('toggle').lastElementChild.textContent = `Show resolved (${data.resolved.length})`;
  side.replaceChildren(...list.map(card), ...(draft ? [composer()] : []));
  if (!list.length && !draft) side.append(el('p', { className: 'empty', textContent: 'Select some text to comment on it.' }));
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
  const list = data ? visible() : [];
  for (const [i, f] of frames) if (f.view && f.view.contentWindow) f.view.contentWindow.postMessage({ mdc: true, active, clear: !!draft, marks: [...list.filter(t => t.block === i && t.quote).map(t => ({ id: t.id, quote: t.quote, nth: t.nth, of: t.of, open: !t.done })), ...(draft && draft.block === i && draft.quote ? [{ id: 'draft', quote: draft.quote, nth: draft.nth, of: draft.of, open: true }] : [])] }, '*');
}
addEventListener('message', e => {
  const f = [...frames.values()].find(f => f.view && f.view.contentWindow === e.source), m = e.data; if (!f || !m || !m.mdc) return;
  if (m.type === 'ready') tell();
  if (m.type === 'layout') {
    const h = Math.min(6000, m.height < 40 ? 480 : m.height), now = parseInt(f.view.style.height), t = Date.now();
    // A page sized to its window can grow forever as we fit it, so stop chasing that.
    f.grown = h > now && t - (f.last || 0) < 1000 ? f.grown + 1 : 0; if (h !== now && f.grown < 6 && Number.isFinite(h)) { f.view.style.height = h + 'px'; f.last = t; }
    f.places = m.places || {}; place();
  }
  if (m.type === 'pick') {
    if (!m.quote) { if (picked && picked.block !== undefined) hidePick(); return; }
    const b = f.view.getBoundingClientRect(); getSelection().removeAllRanges();
    picked = { block: f.i, quote: String(m.quote).slice(0, 200), nth: m.nth, of: m.of, version: data.version, text: '', y: b.top + m.top - side.getBoundingClientRect().top };
    offer(b.left + m.left, b.top + m.top, m.width, b.top + m.bottom);
  }
  if (m.type === 'hit' && side.querySelector(`[data-id="${CSS.escape(String(m.id))}"]`)) activate(m.id);
});
const night = matchMedia('(prefers-color-scheme: dark)'); let stamp = null, warned = '';
function theme() {
  const { mode, stamp: s } = data.theme; document.documentElement.className = mode === 'system' ? (night.matches ? 'dark' : 'light') : mode;
  if (stamp !== null && stamp !== s) $('theme').href = '/theme.css?' + s; stamp = s;
  const w = data.problems.join(' '); if (w && w !== warned) toast(w); warned = w;
}
night.onchange = () => data && theme();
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
  const m = id ? marksFor(id) : []; m.forEach(r => r.classList.add('on'));
  const own = [...visible(), ...(draft ? [draft] : [])].find(t => t.id === id); for (const [i, f] of frames) f.box.classList.toggle('on', !!own && own.block === i);
  tell(); if (scroll && !m[0] && own && frames.has(own.block)) frames.get(own.block).box.scrollIntoView({ block: 'nearest' });
  if (scroll && m[0]) { const b = m[0].getBoundingClientRect(); if (b.top < 60 || b.bottom > innerHeight) m[0].scrollIntoView({ block: 'center' }); }
  place();
}
// Cards sit level with their text; the active one keeps its place and the others make room.
function place() {
  if (!data || innerWidth <= 760) return;
  const top0 = side.getBoundingClientRect().top, cards = [...side.querySelectorAll('.card')];
  let below = 0;
  const threads = visible(), items = cards.map(c => {
    const id = c.dataset.id, own = id === 'draft' ? draft : threads.find(t => t.id === id), f = own && own.block != null && frames.get(own.block);
    const m = f ? [] : c.dataset.id === 'draft' ? runs().filter(r => +r.dataset.s >= draft.start && +r.dataset.s < draft.end) : marksFor(c.dataset.id);
    if (c.dataset.id === 'draft' && !draft.stale) m.forEach(r => r.classList.add('draft'));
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
function compose(d) { draft = d; getSelection().removeAllRanges(); hidePick(); draw(); const t = side.querySelector('[data-key=draft]'); t.focus(); t.scrollIntoView({ block: 'nearest' }); }
document.addEventListener('selectionchange', () => { clearTimeout(readSelection.t); readSelection.t = setTimeout(readSelection, 120); });
add.onmousedown = e => e.preventDefault(); // keep the selection
add.onclick = () => { if (picked) compose(picked); };
doc.addEventListener('click', e => {
  const a = e.target.closest('a'), m = e.target.closest('.hl');
  if (a) { const h = a.getAttribute('href') || ''; if (/^[^:#]+\.(md|markdown)(#.*)?$/i.test(h)) { e.preventDefault(); location.hash = encodeURI(decodeURI(new URL(h.split('#')[0], 'http://x/' + encodeURI(file)).pathname.slice(1))); } else if (h.startsWith('#')) e.preventDefault(); return; }
  if (!getSelection().isCollapsed) return;
  activate(m && !m.classList.contains('draft') ? m.dataset.c.split(' ').find(id => side.querySelector(`[data-id="${CSS.escape(id)}"]`)) : null);
});
show.onchange = () => { try { localStorage.showResolved = show.checked ? '1' : ''; } catch {} draw(); };
$('menu').onclick = () => $('menu').setAttribute('aria-expanded', $('files').classList.toggle('shown'));
addEventListener('resize', place);
addEventListener('hashchange', route);
async function route() {
  $('files').classList.remove('shown'); let f = decodeURI(location.hash.slice(1));
  if (!f) { const all = await loadFiles(); if (!all.length) { doc.replaceChildren(el('p', { className: 'empty', textContent: 'There are no markdown files in this folder.' })); return; } f = (all.find(x => x.open) || all.find(x => /^readme\.md$/i.test(x.file)) || all[0]).file; }
  await open(f); loadFiles();
}
try { show.checked = !!localStorage.showResolved; } catch {}
const events = new EventSource('/api/events');
events.onmessage = async e => { const c = JSON.parse(e.data); loadFiles(); if (c.includes(file)) { const y = scrollY; await open(file); scrollTo(0, y); } };
events.onerror = () => toast('The reader has stopped. Start it again to keep commenting.');
events.onopen = () => { $('toast').hidden = true; if (file) open(file); };
route();
