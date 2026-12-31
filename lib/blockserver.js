// Serves HTML blocks, embedded pages and diagrams to their frames, on this computer only.
// Frames are sealed: their scripts work, but cannot reach the reader, the comments or other files.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { inside } from './files.js';
import frame from '../dist/frame.client.js';

const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };
const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
const policy = o => `sandbox ${SANDBOX}; default-src 'none'; script-src ${o} https: 'unsafe-inline' 'unsafe-eval'; style-src ${o} https: 'unsafe-inline'; img-src ${o} https: data: blob:; font-src ${o} https: data:; media-src ${o} https: data:; connect-src 'none'; form-action 'none'; base-uri ${o}`;
const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const time = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

export async function startBlockServer(mermaidFile) {
  const roots = new Map(), parts = new Map();
  const tag = '<script src="/~frame.js"></script>', base = '<meta name="viewport" content="width=device-width"><base target="_blank">';
  const raw = (token, rel) => `/${token}/` + rel.split(path.sep).map(encodeURIComponent).join('/');
  // Goes after the doctype and head tags, so the page keeps its own layout rules.
  const withFrame = html => { const m = /^(?:\s|<!--[\s\S]*?-->|<!doctype[^>]*>|<html[^>]*>|<head[^>]*>)*/i.exec(html)[0]; return m + tag + html.slice(m.length); };
  function partPage({ kind, source, include, token }) {
    if (kind === 'mermaid') return `<!doctype html><meta charset="utf-8">${base}${tag}<style>body{margin:0;background:#fff}pre{margin:0;text-align:center;font-family:system-ui,sans-serif}</style><body><pre class="mermaid">${esc(source)}</pre><script src="/~mermaid.js"></script><script>mermaid.initialize({startOnLoad:true,securityLevel:'strict'})</script></body>`;
    if (/^\s*(?:<!doctype|<html)/i.test(source)) return withFrame(source);
    const extra = include.map(f => { const u = esc(/^https:/.test(f) ? f : raw(token, path.normalize(f))); return /\.css(?:\?|$)/i.test(f) ? `<link rel="stylesheet" href="${u}">` : `<script src="${u}"${/\.mjs/.test(f) ? ' type="module"' : ''}></script>`; }).join('');
    return `<!doctype html><html><head><meta charset="utf-8">${base}${tag}<style>body{margin:0;background:#fff;color:#1f2328;font:16px/1.5 system-ui,sans-serif}</style>${extra}</head><body>${source}</body></html>`;
  }
  const server = http.createServer((req, res) => {
    const end = code => { res.writeHead(code); res.end(); };
    try {
      if (req.method !== 'GET' || !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(req.headers.host)) return end(403);
      const url = new URL(req.url, 'http://x'), rest = url.pathname.slice(1).split('/').map(decodeURIComponent); let type, body;
      if (rest[0] === '~frame.js') [type, body] = [TYPES.js, frame];
      else if (rest[0] === '~mermaid.js') [type, body] = [TYPES.js, fs.readFileSync(mermaidFile)];
      else {
        const root = [...roots].find(([, t]) => t === rest[0]); if (!root) return end(403);
        const rel = rest.slice(1).join('/'), part = url.searchParams.get('part');
        if (part) { if (!parts.has(part)) return end(404); [type, body] = [TYPES.html, partPage(parts.get(part))]; }
        else {
          const ext = rel.split('.').pop().toLowerCase(), full = inside(root[0], rel, new RegExp(`\\.(${Object.keys(TYPES).join('|')})$`, 'i'));
          type = TYPES[ext]; body = fs.readFileSync(full); if (/^html?$/.test(ext)) body = withFrame(body.toString('utf8'));
        }
      }
      // Sealed frames count as another site, and browsers ask that site's permission for fonts and modules.
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': policy(`http://${req.headers.host}`), ...(/font|javascript/.test(type) ? { 'Access-Control-Allow-Origin': '*' } : {}) });
      res.end(body);
    } catch { end(404); }
  });
  await new Promise((ok, fail) => { server.on('error', fail); server.listen(0, '127.0.0.1', ok); });

  // Describes a block for the page. `full` is the document, `include` the library files for HTML written in the text.
  function draw(root, full, include, k) {
    if (!roots.has(root)) roots.set(root, crypto.randomBytes(12).toString('hex'));
    const token = roots.get(root);
    if (k.kind === 'file') {
      const target = path.join(path.dirname(full), decodeURIComponent(k.url.split(/[?#]/)[0])), at = time(target);
      let missing = null; try { inside(root, target, /\.html?$/i); } catch { missing = `${k.url} was not found in this folder.`; }
      return { kind: k.kind, title: k.title || k.url, missing, key: k.url + at, src: raw(token, path.relative(root, target)) + '?t=' + at + (k.url.match(/#.*/) || [''])[0] };
    }
    const key = hash(k.kind + token + JSON.stringify(include) + k.source); parts.set(key, { ...k, include, token }); if (parts.size > 400) parts.delete(parts.keys().next().value);
    return { kind: k.kind, title: k.kind === 'mermaid' ? 'Diagram' : 'HTML block', key, src: raw(token, path.join(path.relative(root, path.dirname(full)), 'block.html')) + '?part=' + key };
  }
  return { port: server.address().port, draw, close: () => server.close() };
}
