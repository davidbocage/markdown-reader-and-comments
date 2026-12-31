// Language server: the comment menu inside Zed, and the way into the reader.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parse, insertion, threadSpan, archiveEntry } from './core.js';
import * as files from './files.js';
import { startReader } from './reader.js';

export function lsp() {
  const docs = new Map(), pending = new Map(); let buf = Buffer.alloc(0), nextId = 1, roots = []; const readers = new Map();
  const send = m => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); process.stdout.write(`Content-Length: ${b.length}\r\n\r\n`); process.stdout.write(b); };
  const request = (method, params) => new Promise(r => { const id = 'c' + nextId++; pending.set(id, r); send({ id, method, params }); });
  const pos = (t, o) => { const l = t.slice(0, o).split('\n'); return { line: l.length - 1, character: l[l.length - 1].length }; };
  const off = (t, p) => { let o = 0; for (let i = 0; i < p.line; i++) { const n = t.indexOf('\n', o); if (n < 0) return t.length; o = n + 1; } return Math.min(o + p.character, t.length); };
  const range = (t, a, b) => ({ start: pos(t, a), end: pos(t, b) });
  const publish = uri => {
    const t = docs.get(uri);
    send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: t === undefined ? [] : parse(t).filter(c => c.text).map(c => ({
      range: range(t, ...(c.anchor || [c.start, c.end])), severity: 3, source: 'comment',
      message: [c.text, ...c.replies.map(r => `${r.from || 'You'}: ${r.text}`)].join('\n'),
    })) } });
  };
  async function insert(uri, at, before, after) {
    const t = docs.get(uri), p = pos(t, at);
    await request('workspace/applyEdit', { edit: { changes: { [uri]: [{ range: { start: p, end: p }, newText: before + after }] } } });
    const c = pos(before, before.length), cur = c.line ? { line: p.line + c.line, character: c.character } : { line: p.line, character: p.character + c.character };
    await request('window/showDocument', { uri, takeFocus: true, selection: { start: cur, end: cur } });
  }
  async function open(uri) {
    const full = fileURLToPath(uri), root = roots.find(r => full.startsWith(r + path.sep)) || path.dirname(full);
    if (!readers.has(root)) readers.set(root, startReader(root));
    const { url } = await readers.get(root);
    await request('window/showDocument', { uri: url + '#' + encodeURI(path.relative(root, full).split(path.sep).join('/')), external: true });
  }
  const handlers = {
    initialize: p => { roots = (p.workspaceFolders || []).map(f => fileURLToPath(f.uri)); if (!roots.length && p.rootUri) roots = [fileURLToPath(p.rootUri)]; return { capabilities: { textDocumentSync: { openClose: true, change: 1 }, codeActionProvider: true,
      executeCommandProvider: { commands: ['mdcomments.open', 'mdcomments.add', 'mdcomments.reply', 'mdcomments.resolve'] } }, serverInfo: { name: 'markdown-comments' } }; },
    shutdown: () => null,
    'textDocument/codeAction': ({ textDocument: { uri }, range: r, context }) => {
      const t = docs.get(uri); if (t === undefined) return [];
      if (context && context.only && !context.only.some(k => k === '' || k.startsWith('quickfix'))) return [];
      const a = off(t, r.start), b = off(t, r.end);
      const cmd = (title, command, ...args) => ({ title, kind: 'quickfix', command: { title, command, arguments: [uri, ...args] } });
      const hit = parse(t).filter(c => a <= c.end && b >= (c.anchor ? c.anchor[0] : c.start));
      return [cmd(a === b ? 'Comment on this line' : 'Comment on selection', 'mdcomments.add', a, b),
        ...hit.flatMap(c => { const s = c.text.length > 30 ? c.text.slice(0, 30) + '…' : c.text;
          return [cmd(`Reply to “${s}”`, 'mdcomments.reply', c.id), cmd(`Resolve “${s}”`, 'mdcomments.resolve', c.id)]; }),
        cmd('Open in reader', 'mdcomments.open')];
    },
    'workspace/executeCommand': async ({ command, arguments: [uri, x, y] }) => {
      const t = docs.get(uri); if (t === undefined) return null;
      if (command === 'mdcomments.open') { await open(uri); return null; }
      if (command === 'mdcomments.add') { const i = insertion(t, x, y); await insert(uri, i.at, i.before, i.after); return null; }
      const c = parse(t).find(c => c.id === x); if (!c) return null;
      if (command === 'mdcomments.reply') await insert(uri, c.end, '<!-- reply: ', ' -->');
      else {
        const full = fileURLToPath(uri); files.archive(full, [archiveEntry(t, c, null)]);
        await request('workspace/applyEdit', { edit: { changes: { [uri]: [{ range: range(t, ...threadSpan(t, c)), newText: '' }] } } });
      }
      return null;
    },
  };
  const notes = {
    'textDocument/didOpen': p => { docs.set(p.textDocument.uri, p.textDocument.text); publish(p.textDocument.uri); },
    'textDocument/didChange': p => { docs.set(p.textDocument.uri, p.contentChanges[p.contentChanges.length - 1].text); publish(p.textDocument.uri); },
    'textDocument/didClose': p => { docs.delete(p.textDocument.uri); publish(p.textDocument.uri); },
    exit: () => process.exit(0),
  };
  process.stdin.on('data', d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const h = buf.indexOf('\r\n\r\n'); if (h < 0) return;
      const n = +/Content-Length: (\d+)/i.exec(buf.toString('ascii', 0, h))[1]; if (buf.length < h + 4 + n) return;
      const m = JSON.parse(buf.toString('utf8', h + 4, h + 4 + n)); buf = buf.subarray(h + 4 + n);
      if (!m.method) { const r = pending.get(m.id); pending.delete(m.id); if (r) r(m.result); }
      else if (m.id === undefined) { if (notes[m.method]) notes[m.method](m.params); }
      else if (!handlers[m.method]) send({ id: m.id, error: { code: -32601, message: 'Unknown method' } });
      else Promise.resolve().then(() => handlers[m.method](m.params)).then(result => send({ id: m.id, result }), e => send({ id: m.id, error: { code: -32603, message: e.message } }));
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
