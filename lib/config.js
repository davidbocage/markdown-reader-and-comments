// Optional settings, read from .markdown-comments.json in the documents folder.
import fs from 'node:fs';
import path from 'node:path';
import { inside } from './files.js';

export const NAME = '.markdown-comments.json';
const VARS = { font: 'font', textSize: 'size', pageWidth: 'width', accent: 'accent', background: 'bg', text: 'text', highlight: 'mark' };
export function readConfig(root) {
  let c = {}; const problems = [];
  try { c = JSON.parse(fs.readFileSync(path.join(root, NAME), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') problems.push(`${NAME} is not valid JSON, so it was ignored.`); }
  const theme = c.theme || {}, mode = ['light', 'dark'].includes(theme.mode) ? theme.mode : 'system';
  // Values go into a stylesheet, so anything that could end the declaration is dropped.
  const vars = o => Object.entries(o || {}).filter(([k, v]) => VARS[k] && /^[^;{}<>]+$/.test(String(v))).map(([k, v]) => `--${VARS[k]}:${typeof v === 'number' ? v + 'px' : v};`).join('');
  let css = `:root{${vars(theme)}}\n` + (theme.dark ? `:root.dark{${vars(theme.dark)}}\n` : '');
  if (theme.css) try { css += fs.readFileSync(inside(root, theme.css, /\.css$/i), 'utf8'); } catch (e) { problems.push(e.message); }
  const include = [].concat((c.html || {}).include || []).filter(f => {
    if (/^https:\/\//.test(f)) return true;
    try { inside(root, f, /\.(css|m?js)$/i); return true; } catch (e) { problems.push(e.message); return false; }
  });
  return { mode, css, include, problems };
}
