// The comment format: parsing, placing and rendering. No file access here.
//   some text<!-- comment on "some text": please shorten --><!-- reply from Claude: done -->
import crypto from 'node:crypto';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { frontmatter } from 'micromark-extension-frontmatter';
import { frontmatterFromMarkdown } from 'mdast-util-frontmatter';
import { toHast } from 'mdast-util-to-hast';
import { toHtml } from 'hast-util-to-html';
import { normalise, shorten } from './quote.js';
import { blocksOf } from './blocks.js';
export { normalise };

const MARK = /<!--\s*(comment|reply|resolved)(?: on "([^"]*)"(?: #(\d+)\/(\d+))?)?(?: from ([^:>]{1,60}))?:([\s\S]*?)-->/g;
const INLINE = new Set(['strong', 'emphasis', 'delete', 'link', 'linkReference', 'inlineCode', 'image', 'imageReference', 'footnoteReference']);
const BLOCK_LITERAL = new Set(['code', 'yaml']);

export const treeOf = text => fromMarkdown(text, {
  extensions: [gfm(), frontmatter()], mdastExtensions: [gfmFromMarkdown(), frontmatterFromMarkdown()],
});
const span = n => [n.position.start.offset, n.position.end.offset];
function walk(node, fn, parents = []) {
  fn(node, parents);
  if (node.children) for (const c of node.children) walk(c, fn, [...parents, node]);
}

// "--" may not appear inside a marker, and a marker has to stay on one line.
export const encode = (s, inTable) => {
  s = String(s).trim().replace(/\s*\n\s*/g, ' ⏎ ').replace(/[ \t]+/g, ' ').replace(/-(?=-)/g, '-\\');
  return inTable ? s.replace(/\|/g, '\\|') : s;
};
const decode = s => s.trim().replace(/\\\|/g, '|').replace(/-\\(?=-)/g, '-').replace(/ ?⏎ ?/g, '\n');
export const cleanName = s => String(s || 'Agent').replace(/[:<>\n]|--+/g, '').trim().slice(0, 60) || 'Agent';

export function makeQuote(sel, inTable) {
  const q = shorten(sel.replace(MARK, ''));
  return inTable ? q.replace(/\|/g, '\\|') : q;
}

// Finds a quote that ends at or before `upto` (an index into the normalised text).
function findBefore(norm, quote, upto) {
  const [a, b] = normalise(quote).s.split(' … '), hay = norm.s.slice(0, upto);
  if (!a) return null;
  const last = hay.lastIndexOf(b || a); if (last < 0) return null;
  const first = b ? hay.lastIndexOf(a, last) : last; if (first < 0) return null;
  return [norm.map[first], norm.map[last + (b || a).length - 1] + 1];
}

function marksOf(text, tree, blocks) {
  const marks = [];
  walk(tree, n => {
    if (n.type !== 'html') return;
    const [a, b] = span(n);
    for (const m of text.slice(a, b).matchAll(MARK)) if (!blocks.some(k => a + m.index >= k.start && a + m.index < k.end))
      marks.push({ start: a + m.index, end: a + m.index + m[0].length, kind: m[1], quote: m[2] || null, nth: +m[3] || 1, of: +m[4] || 1, from: m[5] ? m[5].trim() : null, text: decode(m[6]) });
  });
  return marks;
}
export function parse(text) {
  if (!text.includes('<!--')) return [];
  const tree = treeOf(text), blocks = blocksOf(text, tree), marks = marksOf(text, tree, blocks);
  const norm = normalise(text, marks), threads = [], seen = {};
  for (const m of marks) {
    const t = threads[threads.length - 1];
    if (m.kind !== 'comment') {
      if (t && /^[ \t]*\r?\n?[ \t]*$/.test(text.slice(t.end, m.start))) {
        const done = m.kind === 'resolved'; t.end = m.end; t.done = done ? m.from || 'Agent' : null;
        if (m.text || !done) t.replies.push({ from: m.from || (done ? 'Agent' : null), text: m.text });
      }
      continue;
    }
    const at = norm.map.findIndex(i => i >= m.start);
    // A thread straight after a rendered block belongs to it. Its quote is matched in the drawn block, not in the source.
    const block = blocks.findIndex(k => m.start >= k.end && !text.slice(k.end, m.start).replace(MARK, '').trim());
    let anchor = m.quote && block < 0 && findBefore(norm, m.quote, at < 0 ? norm.s.length : at);
    // A match in an earlier paragraph means the commented words were rewritten.
    const ownLine = !text.slice(text.lastIndexOf('\n', m.start - 1) + 1, m.start).trim();
    if (anchor && !ownLine && /\n[ \t>]*\r?\n/.test(text.slice(anchor[1], m.start))) anchor = null;
    const key = (m.quote || '') + (m.of > 1 ? '#' + m.nth : '') + '\0' + m.text; seen[key] = (seen[key] || 0) + 1;
    const id = crypto.createHash('sha1').update(key + '\0' + seen[key]).digest('hex').slice(0, 8);
    threads.push({ id, start: m.start, end: m.end, quote: m.quote, nth: m.nth, of: m.of, from: m.from, text: m.text, anchor: anchor || null, block: block < 0 ? null : block, replies: [] });
  }
  for (const t of threads) {
    const last = t.replies[t.replies.length - 1] || t;
    t.waiting = !t.done && !!last.text && !last.from; // people leave "from" out, agents sign
  }
  return threads;
}

// Where the marker for a selection goes. It must never land in code, front matter or link syntax.
export function insertion(text, from, to, author) {
  while (to > from && /\s/.test(text[to - 1])) to--;
  while (from < to && /\s/.test(text[from])) from++;
  const nl = text.indexOf('\n', to), eol = nl < 0 ? text.length : text[nl - 1] === '\r' && nl > to ? nl - 1 : nl;
  let at = from === to ? eol : to, lead = '', tail = '', inTable = false;
  const hits = [], tree = treeOf(text), blocks = blocksOf(text, tree);
  for (const k of blocks) if (at > k.start && at <= k.end) return blockInsertion(text, k, makeQuote(text.slice(from, to)), 1, 1, author);
  walk(tree, (n, parents) => {
    if (!n.position) return;
    const [a, b] = span(n);
    if (n.type === 'tableCell' && at > a && at <= b) inTable = true;
    if (INLINE.has(n.type) && at > a && at < b && !parents.some(p => INLINE.has(p.type))) hits.push({ end: b });
    if (BLOCK_LITERAL.has(n.type) && at >= a && at <= b) hits.push({ end: b, block: n, col: n.position.start.column - 1 });
    if (n.type === 'html' && at > a && at < b) hits.push({ end: b });
  });
  for (const h of hits) if (h.end >= at) {
    at = h.end;
    // A fence inside a list keeps its indentation, so the list is not broken up.
    if (h.block) { const l = text.lastIndexOf('\n', h.block.position.start.offset - 1) + 1; lead = '\n' + text.slice(l, l + h.col).replace(/[^\s>]/g, ' '); if (h.block.type === 'yaml') tail = '\n'; }
  }
  const entity = /^&(?:#\w+|\w+);/.exec(text.slice(text.lastIndexOf('&', at - 1), at + 32));
  if (entity && text.lastIndexOf('&', at - 1) >= 0) { const e = text.lastIndexOf('&', at - 1) + entity[0].length; if (e > at) at = e; }
  const quote = makeQuote(text.slice(from, to), inTable);
  return { at, inTable, before: `${lead}<!-- comment${quote ? ` on "${quote}"` : ''}${author ? ` from ${cleanName(author)}` : ''}: `, after: ' -->' + (tail && !/^\r?\n/.test(text.slice(at, at + 2)) ? tail : '') };
}
// "#2/3" says which of several identical phrases was meant, and how many there were.
const opening = (quote, nth, of, from) => `<!-- comment${quote ? ` on "${quote}"${of > 1 ? ` #${nth}/${of}` : ''}` : ''}${from ? ' from ' + from : ''}: `;
function blockInsertion(text, k, quote, nth, of, author) {
  return { at: k.end, before: '\n' + opening(quote, nth, of, author && cleanName(author)), after: ' -->' };
}
// A comment on something seen inside a rendered block. The marker goes after the block, never into it.
export function addBlockComment(text, index, quote, nth, of, body) {
  const k = blocksOf(text, treeOf(text))[index]; if (!k) throw new Error('That block has just been changed. Try again.');
  const i = blockInsertion(text, k, quote && shorten(quote), Math.trunc(nth) || 1, Math.trunc(of) || 1);
  return text.slice(0, i.at) + i.before + encode(body) + i.after + text.slice(i.at);
}
export function addComment(text, from, to, body, author) {
  const i = insertion(text, from, to, author);
  return text.slice(0, i.at) + i.before + encode(body, i.inTable) + i.after + text.slice(i.at);
}
const inTableAt = (text, at) => /^\s*\|/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at));
export const replyMark = (text, t, body, from) => `<!-- reply${from ? ' from ' + cleanName(from) : ''}: ${encode(body, inTableAt(text, t.start))} -->`;
export const addReply = (text, t, body, from) => text.slice(0, t.end) + replyMark(text, t, body, from) + text.slice(t.end);

// A thread alone on its line takes the line with it.
export function threadSpan(text, t) {
  const a = text.lastIndexOf('\n', t.start - 1) + 1; let b = text.indexOf('\n', t.end); if (b < 0) b = text.length;
  return !text.slice(a, t.start).trim() && !text.slice(t.end, b).trim() ? [a, Math.min(b + 1, text.length)] : [t.start, t.end];
}

// ---- resolved threads: kept outside the document, placed again by the words around them
export function archiveEntry(text, t, by, how = 'resolved') {
  const marks = parse(text), norm = normalise(text, marks), at = norm.map.findIndex(i => i >= t.start);
  const pre = norm.s.slice(0, at < 0 ? norm.s.length : at);
  return { id: t.id, quote: t.quote, ...(t.of > 1 ? { nth: t.nth, of: t.of } : {}), ...(t.block !== null ? { block: true } : {}), from: t.from, text: t.text, replies: t.replies, context: pre.slice(-80), resolvedBy: by || null, resolvedAt: new Date().toISOString(), how };
}
function sentence(text, end) {
  const line = Math.max(text.lastIndexOf('\n', end - 1) + 1, 0);
  const head = text.slice(line, end), cut = [...head.slice(0, -2).matchAll(/[.!?]\s+/g)].pop();
  let a = line + (cut ? cut.index + cut[0].length : 0);
  a += /^[\s>#|*+-]*(?:\d+[.)]\s+)?/.exec(text.slice(a, end))[0].length;
  return a < end ? [a, end] : null;
}
export function placeResolved(text, entry, threads) {
  if (entry.block) return null;
  const norm = normalise(text, threads);
  for (const n of [80, 32]) {
    const ctx = (entry.context || '').slice(-n); if (ctx.trim().length < 12) continue;
    const i = norm.s.lastIndexOf(ctx); if (i < 0) continue;
    const end = i + ctx.length, q = entry.quote && findBefore(norm, entry.quote, end);
    const stop = norm.map[end - 1] + 1;
    return q && !/\n[ \t>]*\r?\n/.test(text.slice(q[1], stop)) ? q : sentence(text, stop);
  }
  return entry.quote ? findBefore(norm, entry.quote, norm.s.length) : null;
}
// The rendered block a resolved thread was about, as an index, or null.
export function placeResolvedBlock(text, entry, threads) {
  const blocks = blocksOf(text, treeOf(text)), norm = normalise(text, threads);
  for (const n of [80, 32]) {
    const i = norm.s.lastIndexOf((entry.context || '').slice(-n).trimEnd()); if (i < 0) continue;
    const stop = norm.map[i + (entry.context || '').slice(-n).trimEnd().length - 1] + 1, k = blocks.findIndex(k => Math.abs(k.end - stop) < 3); if (k >= 0) return k;
  }
  const q = entry.quote && normalise(entry.quote).s.split(' … ')[0], k = q ? blocks.findIndex(k => normalise(text.slice(k.start, k.end)).s.includes(q)) : -1;
  return k >= 0 ? k : blocks.length === 1 ? 0 : null;
}
export function reopen(text, entry, threads) {
  const k = entry.block ? placeResolvedBlock(text, entry, threads) : null;
  if (k !== null) {
    const { at, after } = blockInsertion(text, blocksOf(text, treeOf(text))[k]);
    return text.slice(0, at) + '\n' + opening(entry.quote, entry.nth, entry.of, entry.from) + encode(entry.text) + after + entry.replies.map(r => replyMark(text, { start: 0 }, r.text, r.from)).join('') + text.slice(at);
  }
  const place = placeResolved(text, entry, threads);
  let out, mark = null;
  if (place) {
    const i = insertion(text, place[0], place[1]);
    mark = i.at;
    const head = i.before.replace(/<!--[\s\S]*$/, '') + `<!-- comment${entry.quote ? ` on "${entry.quote}"` : ''}${entry.from ? ' from ' + entry.from : ''}: `;
    out = text.slice(0, mark) + head + encode(entry.text, i.inTable) + entry.replies.map(r => ` --><!-- reply${r.from ? ' from ' + r.from : ''}: ${encode(r.text, i.inTable)}`).join('') + i.after + text.slice(mark);
  } else {
    out = text.replace(/\n*$/, '\n\n') + `<!-- comment${entry.quote ? ` on "${entry.quote}"` : ''}${entry.from ? ' from ' + entry.from : ''}: ${encode(entry.text)} -->` + entry.replies.map(r => `<!-- reply${r.from ? ' from ' + r.from : ''}: ${encode(r.text)} -->`).join('') + '\n';
  }
  return out;
}

// ---- rendering: every run of text carries its position in the source
function align(value, text, start, end) {
  const runs = []; let p = start, run = null;
  for (const ch of value.split('')) {
    let q = p;
    while (q < end && !(text[q] === ch || (/\s/.test(ch) && /\s/.test(text[q])))) q++;
    if (q >= end) { run = null; runs.push({ s: Math.max(start, p - 1), text: ch, loose: true }); continue; }
    if (run && q === p) run.text += ch; else runs.push(run = { s: q, text: ch });
    p = q + 1;
  }
  return runs;
}
const SAFE_LINK = /^(?:https?:|mailto:|#|\/|\.|[^:]*$)/i;
// Front matter as a table. Anything beyond simple values and lists is shown as it is written.
function frontMatter(text, n) {
  const el = (tagName, children, className) => ({ type: 'element', tagName, properties: className ? { className: [className] } : {}, children });
  const at = (s, e) => { while (s < e && /\s/.test(text[s])) s++; while (e > s && /\s/.test(text[e - 1])) e--; return { type: 'text', value: text.slice(s, e), position: { start: { offset: s }, end: { offset: e } } }; };
  const from = text.indexOf('\n', span(n)[0]) + 1, to = text.lastIndexOf('\n', span(n)[1] - 1), rows = [];
  let whole = false;
  for (const l of text.slice(from, to).matchAll(/[^\n]+/g)) {
    const s = from + l.index, e = s + l[0].length, key = /^([^\s#:\-\[{][^:]*):(?=\s|$)/.exec(l[0]);
    if (key) rows.push({ key: [s, s + key[1].length], s: s + key[0].length, e });
    else if (/^(?:#|\s*$)/.test(l[0])) continue; // a note, not a value
    else if (!rows.length) { whole = true; break; } else rows[rows.length - 1].e = e;
  }
  const unquoted = (s, e) => { const t = at(s, e), q = /^(["'])(?:(?!\1)[^\\])*\1$/.test(t.value); return q ? at(t.position.start.offset + 1, t.position.end.offset - 1) : t; };
  const value = r => {
    const raw = text.slice(r.s, r.e), items = [];
    if (!raw.includes('\n')) {
      const list = /^\s*\[([^\[\]{}"']*)\]\s*$/.exec(raw); if (!list) return [unquoted(r.s, r.e)];
      const start = r.s + raw.indexOf('[') + 1; for (const i of list[1].matchAll(/[^,]+/g)) if (i[0].trim()) items.push(at(start + i.index, start + i.index + i[0].length));
    } else {
      const lines = [...raw.matchAll(/[^\n]+/g)].filter(l => l[0].trim());
      if (!lines.every(l => /^\s*- +(?![-\[{&*!|>#])(?!["']?[^"':]+:(?:\s|$))/.test(l[0]))) return [el('span', [at(r.s, r.e)], 'raw')];
      for (const l of lines) { const s = r.s + l.index; items.push(unquoted(s + l[0].indexOf('-') + 1, s + l[0].length)); }
    }
    return items.flatMap((t, i) => [...(i ? [{ type: 'text', value: ' ' }] : []), el('span', [t], 'item')]);
  };
  const body = whole || !rows.length ? el('span', [at(from, to)], 'raw') : el('table', [el('tbody', rows.map(r => el('tr', [el('th', [at(...r.key)]), el('td', value(r))])))]);
  return el('div', [body], 'meta');
}
export function render(text, places) {
  const tree = treeOf(text), blocks = blocksOf(text, tree);
  tree.children = tree.children.flatMap(n => {
    const i = blocks.findIndex(k => span(n)[0] >= k.start && span(n)[0] < k.end);
    return i < 0 ? [n] : span(n)[0] === blocks[i].start ? [{ type: 'frame', i }] : [];
  });
  walk(tree, n => { if (n.children) n.children = n.children.map(c => c.type === 'html' && /^<br\s*\/?>$/i.test(c.value) ? { type: 'break' } : c); });
  const hast = toHast(tree, { handlers: { yaml: (_, n) => n.value.trim() ? frontMatter(text, n) : undefined, frame: (_, n) => ({ type: 'element', tagName: 'div', properties: { className: ['block'], dataB: n.i }, children: [] }) } });
  const cuts = [...new Set(places.flatMap(p => p.range))].sort((a, b) => a - b);
  (function visit(node, pos, fenced) {
    if (node.position) pos = node.position;
    if (node.type === 'element') {
      const p = node.properties || {};
      if (p.href !== undefined && !SAFE_LINK.test(String(p.href))) delete p.href;
      if (node.tagName === 'a' && /^https?:/i.test(p.href || '')) { p.target = '_blank'; p.rel = 'noreferrer'; }
      if (node.tagName === 'img' && !/^(?:https?:|data:image\/)/i.test(p.src || '')) p.dataSrc = p.src, delete p.src;
      if (node.tagName === 'pre') fenced = true;
    }
    if (!node.children) return;
    node.children = node.children.flatMap(c => {
      if (c.type !== 'text' || !pos || !c.value.trim()) { visit(c, pos, fenced); return [c]; }
      const where = c.position || pos; let a = where.start.offset; const b = where.end.offset;
      if (fenced && /^\s*(?:`{3}|~{3})/.test(text.slice(a, b))) a = text.indexOf('\n', a) + 1;
      return align(c.value, text, a, b).flatMap(r => {
        const out = []; let s = r.s, t = r.text;
        while (t) {
          const cut = r.loose ? undefined : cuts.find(x => x > s && x < s + t.length), n = cut === undefined ? t.length : cut - s;
          const on = places.filter(p => s >= p.range[0] && s < p.range[1]);
          out.push({ type: 'element', tagName: 'span', properties: { dataS: s, ...(on.length ? { dataC: on.map(p => p.id).join(' '), className: on.some(p => p.open) ? ['hl'] : ['hl', 'done'] } : {}) }, children: [{ type: 'text', value: t.slice(0, n) }] });
          s += n; t = t.slice(n);
        }
        return out;
      });
    });
  })(hast, null, false);
  return toHtml(hast);
}
// The part of the document to light up for an open thread.
export const blocksIn = text => blocksOf(text, treeOf(text));
export const placeOpen = (text, t) => t.anchor || (/\n$/.test(text.slice(0, t.start)) || !t.start ? null : sentence(text, t.start));

// ---- whole operations on a document's text, shared by the editor and the agent tools
export function findThread(text, id) { const t = parse(text).find(t => t.id === id); if (!t) throw new Error(`No open comment ${id}. List the comments again.`); return t; }
const required = s => { if (!String(s || '').trim()) throw new Error('The comment is empty.'); return s; };
// Files with Windows line endings keep them.
const eol = (before, after) => /\r\n/.test(before) && !/(^|[^\r])\n/.test(before) ? after.replace(/\r?\n/g, '\r\n') : after;
export const commented = (text, from, to, body, author) => eol(text, addComment(text, from, to, required(body), author));
export const blockCommented = (text, index, quote, nth, of, body) => eol(text, addBlockComment(text, index, quote, nth, of, required(body)));
export const replied = (text, id, body, from) => eol(text, addReply(text, findThread(text, id), required(body), from));
export function resolved(text, id, { by, note } = {}) {
  const t = findThread(text, id), name = by ? cleanName(by) : null;
  if (note && note.trim()) t.replies.push({ from: name, text: note.trim() });
  const [a, b] = threadSpan(text, t);
  return { text: text.slice(0, a) + text.slice(b), entry: archiveEntry(text, t, name) };
}
// Agents without the tools mark a thread as resolved in the text itself. This takes those threads out.
export function settle(text) {
  const entries = [];
  for (;;) {
    const t = parse(text).find(t => t.done); if (!t) return { text, entries };
    const [a, b] = threadSpan(text, t); entries.push(archiveEntry(text, t, cleanName(t.done))); text = text.slice(0, a) + text.slice(b);
  }
}
// The document without any comments, and the threads that were in it.
export function cleared(text) {
  const done = settle(text), entries = parse(done.text).filter(t => t.text).map(t => archiveEntry(done.text, t, null, 'removed')); text = done.text;
  for (;;) {
    const tree = treeOf(text), m = parse(text).at(-1) || marksOf(text, tree, blocksOf(text, tree)).at(-1); // a stray reply has no thread
    if (!m) return { text, entries: [...done.entries, ...entries] };
    const [a, b] = threadSpan(text, m); text = text.slice(0, a) + text.slice(b);
  }
}
// Threads that vanished between two versions without being resolved, such as when an agent deletes a comment itself.
export function lostThreads(before, after, history) {
  const now = parse(after), old = parse(before), fresh = now.filter(n => !old.some(t => t.id === n.id));
  return old.filter(t => t.text && !now.some(n => n.id === t.id) && !history.some(e => e.id === t.id) && !fresh.some(n => (n.quote || '') === (t.quote || '')))
    .map(t => archiveEntry(before, t, null, 'removed'));
}
