// The browser reader: a local web server, reachable only from this computer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as core from './core.js';
import * as files from './files.js';
import page from '../ui/index.html';
import style from '../ui/style.css';
import script from '../ui/app.client.js';
import frame from '../dist/frame.client.js';
import { NAME, readConfig } from './config.js';

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const PAGE_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' https: http: data:; font-src 'self' https: data:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Blocks run in a sealed frame: their scripts work, but cannot reach the reader, the comments or other files.
const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
const blockPolicy = o => `sandbox ${SANDBOX}; default-src 'none'; script-src ${o} https: 'unsafe-inline' 'unsafe-eval'; style-src ${o} https: 'unsafe-inline'; img-src ${o} https: data: blob:; font-src ${o} https: data:; media-src ${o} https: data:; connect-src 'none'; form-action 'none'; base-uri ${o}; frame-ancestors ${o}`;

export function startReader(root, port = 4747) {
  const token = crypto.randomBytes(12).toString('hex'), parts = new Map(); let config = readConfig(root);
  const versions = new Map(), known = new Map(), clients = new Set(), stamps = new Map(), used = new Map(); let own;

  function load(file) {
    const full = files.inside(root, file), text = fs.readFileSync(full, 'utf8'), version = hash(text);
    versions.set(version, text); if (versions.size > 200) versions.delete(versions.keys().next().value);
    return { full, text, version };
  }
  // An agent without the comment tools may just delete a comment. Keep those in the history too.
  function noticeRemoved(full, text) {
    const now = core.parse(text), before = known.get(full); known.set(full, { text, threads: now });
    if (!before) return;
    const gone = before.threads.filter(t => t.text && !now.some(n => n.id === t.id)), fresh = now.filter(n => !before.threads.some(t => t.id === n.id));
    const history = files.readArchive(full); // threads resolved through the tools or the reader are already there
    const lost = gone.filter(t => !history.some(e => e.id === t.id) && !fresh.some(n => (n.quote || '') === (t.quote || '')));
    if (lost.length) files.archive(full, lost.map(t => core.archiveEntry(before.text, t, null, 'removed')));
  }
  const time = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const raw = rel => `/raw/${token}/` + rel.split(path.sep).map(encodeURIComponent).join('/');
  function drawable(full, k) {
    if (k.kind === 'file') {
      const target = path.join(path.dirname(full), decodeURIComponent(k.url.split(/[?#]/)[0])), rel = path.relative(root, target), at = time(target), anchor = (k.url.match(/#.*/) || [''])[0];
      let ok = true; try { files.inside(root, target, /\.html?$/i); } catch { ok = false; }
      return { kind: k.kind, title: k.title || k.url, target, missing: ok ? null : `${k.url} was not found in this folder.`, key: k.url + at, src: raw(rel) + '?t=' + at + anchor };
    }
    const key = hash(k.kind + JSON.stringify(config.include) + k.source); parts.set(key, k); if (parts.size > 400) parts.delete(parts.keys().next().value);
    return { kind: k.kind, title: k.kind === 'mermaid' ? 'Diagram' : 'HTML block', key, src: raw(path.join(path.relative(root, path.dirname(full)), 'block.html')) + '?part=' + key };
  }
  const frameTag = () => `<script src="/raw/${token}/~frame.js"></script>`;
  function blockPage(k) {
    const base = '<meta name="viewport" content="width=device-width"><base target="_blank">';
    if (k.kind === 'mermaid') return `<!doctype html><meta charset="utf-8">${base}${frameTag()}<style>body{margin:0;background:#fff}pre{margin:0;text-align:center;font-family:system-ui,sans-serif}</style><body><pre class="mermaid">${esc(k.source)}</pre><script src="/raw/${token}/~mermaid.js"></script><script>mermaid.initialize({startOnLoad:true,securityLevel:'strict'})</script></body>`;
    if (/^\s*(?:<!doctype|<html)/i.test(k.source)) return withFrame(k.source);
    const include = config.include.map(f => { const u = esc(/^https:/.test(f) ? f : raw(path.normalize(f))); return /\.css(?:\?|$)/i.test(f) ? `<link rel="stylesheet" href="${u}">` : `<script src="${u}"${/\.mjs/.test(f) ? ' type="module"' : ''}></script>`; }).join('');
    return `<!doctype html><html><head><meta charset="utf-8">${base}${frameTag()}<style>body{margin:0;background:#fff;color:#1f2328;font:16px/1.5 system-ui,sans-serif}</style>${include}</head><body>${k.source}</body></html>`;
  }
  // Goes after the doctype and head tags, so the page keeps its own layout rules.
  const withFrame = html => { const m = /^(?:\s|<!--[\s\S]*?-->|<!doctype[^>]*>|<html[^>]*>|<head[^>]*>)*/i.exec(html)[0]; return m + frameTag() + html.slice(m.length); };
  function sendRaw(req, res, url) {
    const o = `http://${req.headers.host}`, head = type => ({ 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': blockPolicy(o), 'Referrer-Policy': 'no-referrer' });
    const [, , given, ...rest] = url.pathname.split('/'), rel = rest.map(decodeURIComponent).join('/');
    if (given !== token) { res.writeHead(403); return res.end(); }
    let type, body;
    if (rel === '~frame.js') [type, body] = [TYPES.js, frame];
    else if (rel === '~mermaid.js') [type, body] = [TYPES.js, fs.readFileSync(path.join(__dirname, 'mermaid.min.js'))];
    else if (url.searchParams.has('part')) { const k = parts.get(url.searchParams.get('part')); if (!k) { res.writeHead(404); return res.end(); } [type, body] = [TYPES.html, blockPage(k)]; }
    else {
      const ext = rel.split('.').pop().toLowerCase(), full = files.inside(root, rel, /\.(html?|css|m?js|json|png|jpe?g|gif|webp|svg|avif|woff2?|ttf|otf)$/i);
      type = TYPES[ext]; body = fs.readFileSync(full); if (/^html?$/.test(ext)) body = withFrame(body.toString('utf8'));
    }
    // Sealed frames count as another site, and browsers ask that site's permission for fonts and modules.
    res.writeHead(200, { ...head(type), ...(/font|javascript/.test(type) ? { 'Access-Control-Allow-Origin': '*' } : {}) }); res.end(body);
  }
  function doc(file) {
    const { full, text, version } = load(file), threads = core.parse(text).filter(t => t.text), places = [], blocks = core.blocksIn(text).map(k => drawable(full, k));
    used.set(full, blocks.filter(k => k.target).map(k => k.target));
    const open = threads.map(t => {
      const range = t.block === null && core.placeOpen(text, t); if (range) places.push({ id: t.id, range, open: true });
      return { id: t.id, quote: t.quote, from: t.from, text: t.text, replies: t.replies, waiting: t.waiting, at: t.start, block: t.block, nth: t.nth, of: t.of };
    });
    const resolved = files.readArchive(full).map((e, i) => {
      const range = core.placeResolved(text, e, threads), id = `r${i}-${e.id}`, block = e.block ? core.placeResolvedBlock(text, e, threads) : null; if (range) places.push({ id, range, open: false });
      return { ...e, key: id, context: undefined, block, nth: e.nth || 1, of: e.of || 1, placed: !!range || block !== null, at: range ? range[1] : block !== null ? core.blocksIn(text)[block].end : Infinity };
    });
    return { file, version, html: core.render(text, places), blocks: blocks.map(({ target, ...k }) => k), threads: open, resolved, theme: { mode: config.mode, stamp: hash(config.css) }, problems: config.problems };
  }
  // The document may have changed since the page was drawn, so carry the selection over.
  function carry(file, version, start, end) {
    const { text, version: current } = load(file); if (version === current) return [start, end];
    const old = versions.get(version), sel = old && old.slice(start, end), at = sel ? files.matches(text, sel) : [];
    if (!at.length) throw new Error('That text has just been changed. Select it again.');
    const a = at.reduce((x, y) => Math.abs(y - start) < Math.abs(x - start) ? y : x); return [a, a + sel.length];
  }
  function carryBlock(file, version, index) {
    const { text, version: current } = load(file); if (version === current) return index;
    const old = core.blocksIn(versions.get(version) || '')[index], same = k => old && k.kind === old.kind && (k.kind === 'file' ? k.url === old.url : k.source === old.source), now = core.blocksIn(text), at = now.findIndex(same);
    if (at < 0) { if (old && now.length > index && now[index].kind === old.kind) return index; throw new Error('That block has just been changed. Try again.'); }
    return at;
  }
  const actions = {
    comment: b => { if (b.block !== undefined) return files.blockComment(root, b.file, carryBlock(b.file, b.version, b.block), b.quote, b.nth, b.of, b.text); const [s, e] = carry(b.file, b.version, b.start, b.end); files.comment(root, b.file, s, e, b.text); },
    reply: b => files.reply(root, b.file, b.id, b.text),
    resolve: b => files.resolve(root, b.file, b.id),
    reopen: b => files.reopen(root, b.file, b.id, b.resolvedAt),
  };
  const list = () => files.mdFiles(root).map(full => {
    const t = core.parse(fs.readFileSync(full, 'utf8')).filter(t => t.text);
    return { file: path.relative(root, full).split(path.sep).join('/'), open: t.length, forYou: t.filter(t => !t.waiting).length };
  });

  const server = http.createServer(async (req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': PAGE_POLICY }); res.end(body); };
    const json = (code, v) => send(code, 'application/json', JSON.stringify(v));
    try {
      // Other websites open in the browser must not be able to reach this server.
      const hosts = [`127.0.0.1:${own}`, `localhost:${own}`];
      if (!hosts.includes(req.headers.host)) return send(403, 'text/plain', 'Forbidden');
      const url = new URL(req.url, 'http://x'), p = url.pathname, file = url.searchParams.get('file');
      if (req.method === 'POST') {
        if (!hosts.some(h => req.headers.origin === 'http://' + h) || req.headers['content-type'] !== 'application/json') return send(403, 'text/plain', 'Forbidden');
        const act = Object.hasOwn(actions, p.slice(5)) && p.startsWith('/api/') && actions[p.slice(5)]; if (!act) return json(404, { error: 'Unknown action' });
        let body = ''; for await (const c of req) { body += c; if (body.length > 1e6) return json(413, { error: 'Too long' }); }
        const b = JSON.parse(body); act(b); check(); return json(200, doc(b.file));
      }
      if (p.startsWith('/raw/') && req.method === 'GET') return sendRaw(req, res, url);
      if (p === '/theme.css') return send(200, 'text/css', config.css);
      if (p === '/') return send(200, 'text/html; charset=utf-8', page);
      if (p === '/style.css') return send(200, 'text/css', style);
      if (p === '/app.js') return send(200, 'text/javascript', script);
      if (p === '/api/root') return json(200, { root });
      if (p === '/api/files') return json(200, { name: path.basename(root), files: list() });
      if (p === '/api/doc') return json(200, doc(file));
      if (p === '/api/image') {
        const from = path.dirname(files.inside(root, file)), src = decodeURIComponent(url.searchParams.get('src').split(/[?#]/)[0]);
        const full = files.inside(root, src.startsWith('/') ? '.' + src : path.join(from, src), /\.(png|jpe?g|gif|webp|svg|avif)$/i);
        return send(200, TYPES[full.split('.').pop().toLowerCase()], fs.readFileSync(full));
      }
      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); res.write(':\n\n');
        clients.add(res); req.on('close', () => clients.delete(res)); return;
      }
      send(404, 'text/plain', 'Not found');
    } catch (e) { json(400, { error: e.message }); }
  });

  function check() {
    const changed = [], seen = new Set(), next = readConfig(root), fresh = JSON.stringify(next) !== JSON.stringify(config);
    if (fresh) { config = next; stamps.clear(); }
    for (const full of files.mdFiles(root)) {
      seen.add(full);
      const stamp = time(full) + ':' + time(files.archivePath(full)) + ':' + (used.get(full) || []).map(time); if (stamps.get(full) === stamp) continue;
      stamps.set(full, stamp);
      try { noticeRemoved(full, fs.readFileSync(full, 'utf8')); } catch (e) { console.error(e.message); }
      changed.push(path.relative(root, full).split(path.sep).join('/'));
    }
    for (const f of stamps.keys()) if (!seen.has(f)) { stamps.delete(f); known.delete(f); changed.push(''); }
    if (changed.length) for (const c of clients) c.write(`data: ${JSON.stringify(changed)}\n\n`);
  }
  check(); const timer = setInterval(check, 700); timer.unref();

  return new Promise((ok, fail) => {
    let tries = 0;
    server.on('error', e => { if (e.code === 'EADDRINUSE' && tries++ < 20) server.listen(port + tries, '127.0.0.1'); else fail(e); });
    server.on('listening', () => { own = server.address().port; ok({ url: `http://127.0.0.1:${own}/`, close: () => { clearInterval(timer); for (const c of clients) c.end(); server.close(); } }); });
    server.listen(port, '127.0.0.1');
  });
}
