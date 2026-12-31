// Finds the parts of a document that are drawn as they are: raw HTML, embedded .html files and diagrams.
//   <div>...</div>             raw HTML, blank lines allowed
//   ```html render             the same, inside a fence
//   ![Title](plan.html)        a separate file, on a line of its own
//   ```mermaid                 a diagram
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
const TAG = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const NOTE = /^<!--\s*(?:comment|reply|resolved)\b[^>]*?:/;

// The end of the HTML starting at `at`: whole elements, plus any that directly follow. Null if a tag never closes.
function htmlEnd(text, at) {
  let end = null, name = null, depth = 0; TAG.lastIndex = at;
  for (let m; (m = TAG.exec(text));) {
    if (!depth && text.slice(end ?? at, m.index).trim()) break;
    const [all, close, tag, rest] = m;
    if (!tag) { if (!depth && NOTE.test(all)) break; if (!depth && /^<!d/i.test(all)) end = TAG.lastIndex; continue; }
    if (!depth) {
      if (close || /^(?:details|summary)$/i.test(tag)) break;
      if (VOID.test(tag) || /\/\s*$/.test(rest)) { end = TAG.lastIndex; continue; }
      name = tag.toLowerCase(); depth = 1;
    } else if (tag.toLowerCase() === name && !/\/\s*$/.test(rest)) depth += close ? -1 : 1;
    if (!close && /^(?:script|style|textarea|title)$/i.test(tag)) {
      const c = new RegExp(`</${tag}\\s*>`, 'gi'); c.lastIndex = TAG.lastIndex; const e = c.exec(text); if (!e) return end;
      TAG.lastIndex = c.lastIndex; if (tag.toLowerCase() === name) depth--;
    }
    if (!depth) end = TAG.lastIndex;
  }
  return end;
}
export function blocksOf(text, tree) {
  const out = [];
  for (const n of tree.children) {
    const start = n.position.start.offset, stop = n.position.end.offset, last = out[out.length - 1];
    if (last && start < last.end) continue;
    if (n.type === 'html') {
      const end = /^<!--/.test(n.value) ? null : htmlEnd(text, start);
      if (end) out.push({ kind: 'html', start, end, source: text.slice(start, end) });
    } else if (n.type === 'code' && (n.lang === 'mermaid' || (n.lang === 'html' && /\brender\b/.test(n.meta || '')))) {
      out.push({ kind: n.lang, start, end: stop, source: n.value });
    } else if (n.type === 'paragraph' && n.children.length === 1 && n.children[0].type === 'image' && /^[^:?#]+\.html?(?:[?#].*)?$/i.test(n.children[0].url)) {
      out.push({ kind: 'file', start, end: stop, url: n.children[0].url, title: n.children[0].alt || '' });
    }
  }
  return out;
}
