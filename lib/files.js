// Reading and changing comments on disk. Resolved threads go to .<name>.comments.json beside the document.
import fs from 'node:fs';
import path from 'node:path';
import * as core from './core.js';

const MD = /\.(md|markdown)$/i, DOC = /\.(md|markdown|html?)$/i; // agents may also edit HTML files shown in a document
export function mdFiles(root) {
  const out = [];
  (function walk(dir) {
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of es.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'target') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile() && MD.test(e.name)) out.push(p);
    }
  })(root);
  return out;
}
export function inside(root, file, pattern = MD) {
  const base = fs.realpathSync(root); let full;
  try { full = fs.realpathSync(path.resolve(base, file)); } catch { throw new Error('No such file: ' + file); }
  if (!full.startsWith(base + path.sep) || !pattern.test(full)) throw new Error('Not a readable file in this folder: ' + file);
  return full;
}
export const archivePath = full => path.join(path.dirname(full), `.${path.basename(full)}.comments.json`);
export function readArchive(full) {
  try { return JSON.parse(fs.readFileSync(archivePath(full), 'utf8')).resolved || []; }
  catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`Could not read ${archivePath(full)}: ${e.message}`); }
}
function writeFile(file, data) { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); }
function writeArchive(full, resolved) {
  if (resolved.length) writeFile(archivePath(full), JSON.stringify({ resolved }, null, 1) + '\n');
  else fs.rmSync(archivePath(full), { force: true });
}
export const clearArchive = full => writeArchive(full, []);
export function archive(full, entries) { writeArchive(full, [...readArchive(full), ...entries]); }

const change = (root, file, fn) => { const full = inside(root, file); fs.writeFileSync(full, fn(fs.readFileSync(full, 'utf8'), full)); };
export const comment = (root, file, a, b, body, from) => change(root, file, text => core.commented(text, a, b, body, from));
export const blockComment = (root, file, ...rest) => change(root, file, text => core.blockCommented(text, ...rest));
export const reply = (root, file, id, body, from) => change(root, file, text => core.replied(text, id, body, from));
export const resolve = (root, file, id, how) => change(root, file, (text, full) => {
  const r = core.resolved(text, id, how); archive(full, [r.entry]); return r.text; // history first, so nothing is lost if the next write fails
});
export const readDoc = (root, file) => fs.readFileSync(inside(root, file, DOC), 'utf8');
export function commentOn(root, file, quote, body, from) {
  const at = matches(readDoc(root, file), quote);
  if (at.length !== 1) throw new Error(`"on" was found ${at.length} times; it must match exactly once.`);
  comment(root, file, at[0], at[0] + quote.length, body, from);
}
export const reopen = (root, file, id, resolvedAt) => change(root, file, (text, full) => core.reopen(text, unarchive(full, id, resolvedAt), core.parse(text)));
// The history goes along when a document is renamed or moved.
export function moveArchive(from, to) { const a = archivePath(from), b = archivePath(to); if (fs.existsSync(a) && !fs.existsSync(b)) fs.renameSync(a, b); }
// Takes a thread out of the history and returns it.
export function unarchive(full, id, resolvedAt) {
  const all = readArchive(full), i = all.findIndex(e => e.id === id && (!resolvedAt || e.resolvedAt === resolvedAt)); if (i < 0) throw new Error('That thread is not in the history.');
  writeArchive(full, all.filter((_, k) => k !== i)); return all[i];
}
// Matches inside comment markers do not count: a quote there repeats the text it is about.
export function matches(text, needle) {
  const threads = core.parse(text), out = [];
  for (let i = needle ? text.indexOf(needle) : -1; i >= 0; i = text.indexOf(needle, i + 1)) if (!threads.some(t => i >= t.start && i < t.end)) out.push(i);
  return out;
}
export function edit(root, file, before, after) {
  const full = inside(root, file, DOC), text = fs.readFileSync(full, 'utf8'), at = matches(text, before);
  if (at.length !== 1) throw new Error(`old_text was found ${at.length} times; it must match exactly once.`);
  if (core.parse(text).some(t => t.start < at[0] + before.length && t.end > at[0])) throw new Error('old_text runs across a comment marker. Edit the text on each side of it separately.');
  fs.writeFileSync(full, text.slice(0, at[0]) + after + text.slice(at[0] + before.length));
}
// What a comment on a rendered block refers to, so the agent knows what to edit.
function about(text, t, file) {
  if (t.block === null) return {};
  const k = core.blocksIn(text)[t.block], line = o => text.slice(0, o).split('\n').length;
  return { in: { html: 'HTML block', file: 'embedded HTML file', mermaid: 'Mermaid diagram' }[k.kind], ...(k.kind === 'file' ? { edit: path.join(path.dirname(file), decodeURIComponent(k.url.split(/[?#]/)[0])) } : { lines: `${line(k.start)}-${line(k.end)}` }), ...(t.of > 1 ? { occurrence: `${t.nth} of ${t.of}` } : {}) };
}
const messages = t => t.replies.map(r => ({ from: r.from || 'user', text: r.text }));
export const collectText = (text, file) => core.parse(text).map(t => ({ file, id: t.id, line: text.slice(0, t.anchor ? t.anchor[0] : t.start).split('\n').length, on: t.anchor ? text.slice(...t.anchor) : t.quote, ...about(text, t, file),
  from: t.from || 'user', comment: t.text, replies: messages(t), waiting: t.waiting, ...(t.done ? { done: true } : {}), ...(t.quote && t.block === null && !t.anchor ? { changed: true } : {}) }));
export function collect(root, includeResolved) {
  const out = [];
  for (const full of mdFiles(root)) {
    const file = path.relative(root, full); out.push(...collectText(fs.readFileSync(full, 'utf8'), file).filter(c => !c.done));
    if (includeResolved) for (const e of readArchive(full)) out.push({ file, id: e.id, on: e.quote, from: e.from || 'user', comment: e.text, replies: messages(e), resolved: true, resolvedBy: e.resolvedBy || 'user', resolvedAt: e.resolvedAt });
  }
  return out;
}
// Autosave can write half a sentence, so a file has to sit still for a moment first.
export const settled = root => collect(root).filter(c => c.waiting && Date.now() - fs.statSync(path.join(root, c.file)).mtimeMs > 2500);
