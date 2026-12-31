// Quotes are compared loosely, because " and -- cannot appear inside the marker.
const loose = c => /["'“”‘’]/.test(c) ? "'" : /\s/.test(c) ? ' ' : c;
export function normalise(text, skip = []) {
  let s = ''; const map = [];
  for (let i = 0, k = 0; i < text.length; i++) {
    while (k < skip.length && skip[k].end <= i) k++;
    if (k < skip.length && i >= skip[k].start) { i = skip[k].end - 1; continue; }
    if (text[i] === '\\' && text[i + 1] === '|') continue;
    const c = loose(text[i]);
    if ((c === ' ' || c === '-') && s.endsWith(c)) continue;
    s += c; map.push(i);
  }
  return { s, map };
}
// Long quotes keep their first and last words.
export function shorten(text) {
  const q = normalise(text).s.trim();
  return q.length > 48 ? q.slice(0, 28).replace(/\s\S*$/, '').trim() + ' … ' + q.slice(-20).replace(/^\S*\s/, '').trim() : q;
}
