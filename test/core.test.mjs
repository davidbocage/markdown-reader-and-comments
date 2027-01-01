import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as core from '../lib/core.js'; import * as files from '../lib/files.js'; import { askFor } from '../lib/ask.js'; import { view, carry } from '../lib/view.js';
const sample = fs.readFileSync(new URL('./sample.md', import.meta.url), 'utf8');
const plain = h => h.replace(/<span[^>]*>|<\/span>/g, '').replace(/\s+/g, ' ').replace(/> | </g, m => m.trim());
const runs = h => [...h.matchAll(/data-s="(\d+)"[^>]*>([^<]*)</g)].map(m => [+m[1], m[2].replace(/&#x([0-9A-F]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&lt;/g, '<').replace(/&amp;/g, '&')]);
const tmp = text => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-')); fs.writeFileSync(path.join(d, 'a.md'), text); return d; };
const read = d => fs.readFileSync(path.join(d, 'a.md'), 'utf8');

test('rendered text points at its exact place in the source', () => {
  let n = 0;
  for (const [s, t] of runs(core.render(sample, []))) { if (t === '©') continue; assert.equal(sample.slice(s, s + t.length).replace(/\s/g, ' '), t.replace(/\s/g, ' ')); n += t.length; }
  assert.ok(n > 400);
});
test('any selection: page unchanged, comment found, resolve restores the source', () => {
  const rs = runs(core.render(sample, [])), before = plain(core.render(sample, [])); let seed = 7; const rnd = n => (seed = seed * 48271 % 2147483647) % n;
  for (let k = 0; k < 400; k++) {
    const i = rnd(rs.length), j = Math.min(rs.length - 1, i + rnd(4)); let a = rs[i][0] + rnd(rs[i][1].length), b = rs[j][0] + 1 + rnd(rs[j][1].length); if (a > b) [a, b] = [b, a];
    if (!sample.slice(a, b).trim()) continue;
    const body = 'use --force | "now"\nplease', out = core.addComment(sample, a, b, body), t = core.parse(out), why = JSON.stringify(sample.slice(a, b)) + '\n' + out;
    assert.equal(t.length, 1, why); assert.equal(t[0].text, body, why); assert.equal(plain(core.render(out, [])), before, why); assert.ok(t[0].anchor, why);
    const d = tmp(out); files.reply(d, 'a.md', t[0].id, 'which?', 'Claude'); files.resolve(d, 'a.md', t[0].id, { by: 'Claude', note: 'done' });
    assert.equal(read(d).replace(/\n+/g, '\n'), sample.replace(/\n+/g, '\n'), why); assert.ok(core.placeResolved(sample, files.readArchive(path.join(d, 'a.md'))[0], []), why);
    files.reopen(d, 'a.md', t[0].id); const again = core.parse(read(d)); assert.equal(again.length, 1, why + read(d)); assert.equal(again[0].replies.length, 2, why); assert.equal(plain(core.render(read(d), [])), before, why);
    fs.rmSync(d, { recursive: true });
  }
});
test('two comments on the same words', () => { const s = core.addComment(core.addComment('see foo bar.', 4, 7, 'a'), 4, 7, 'b'); assert.deepEqual(core.parse(s).map(t => s.slice(...t.anchor)), ['foo', 'foo']); });
test('examples in code are not comments', () => assert.equal(core.parse('```\n<!-- comment: no -->\n```\n`<!-- comment: no -->`').length, 0));
test('waiting follows who spoke last', () => {
  const d = tmp('Some text.\n'); files.comment(d, 'a.md', 5, 9, 'fix'); const id = files.collect(d)[0].id; assert.ok(files.collect(d)[0].waiting);
  files.reply(d, 'a.md', id, 'how?', 'Copilot'); assert.equal(files.collect(d)[0].waiting, false); files.reply(d, 'a.md', id, 'shorter'); assert.ok(files.collect(d)[0].waiting); assert.equal(files.collect(d)[0].id, id);
});
test('resolved thread is shown on the text that replaced it', () => {
  const d = tmp('Intro. The rollout is phased in a manner. End.\n'); files.comment(d, 'a.md', 7, 41, 'simpler'); const id = files.collect(d)[0].id;
  files.edit(d, 'a.md', 'The rollout is phased in a manner.', 'We go region by region.'); files.resolve(d, 'a.md', id, { by: 'Claude', note: 'Rewrote it.' });
  const s = read(d), r = core.placeResolved(s, files.readArchive(path.join(d, 'a.md'))[0], []); assert.equal(s.slice(...r), 'We go region by region.');
});
test('edits skip quoted copies and refuse to swallow a marker', () => {
  const d = tmp('Make this short.\n'); files.comment(d, 'a.md', 5, 9, 'fix'); files.edit(d, 'a.md', 'this', 'it'); assert.match(read(d), /^Make it<!-- comment on "this": fix --> short/);
  assert.throws(() => files.edit(d, 'a.md', read(d).trim(), 'x'), /marker/); assert.throws(() => files.inside(d, '../../etc/passwd'), /Not a readable|No such/);
});
test('scripts and unsafe links do not reach the page', () => { const h = core.render('<script>x</script> [a](javascript:alert(1)) <img src=x onerror=y>', []); assert.doesNotMatch(h, /script|onerror/); });
test('an embedded file is named from the documents folder', () => {
  const d = tmp('x'); fs.mkdirSync(d + '/n'); fs.writeFileSync(d + '/n/b.md', '![P](p%201.html?v=2)\n<!-- comment: go -->\n'); fs.writeFileSync(d + '/n/p 1.html', '<p>hi</p>'); const c = files.collect(d)[0];
  assert.equal(c.edit, path.join('n', 'p 1.html')); files.edit(d, c.edit, 'hi', 'ho'); assert.equal(files.readDoc(d, c.edit), '<p>ho</p>');
});
test('Windows line endings survive comment, reply and resolve', () => {
  const text = '# T\r\n\r\nOne two three.\r\n\r\n<div>x</div>\r\n\r\nEnd\r\n', at = text.indexOf('two');
  for (const made of [core.commented(text, at, at + 3, 'why?'), core.blockCommented(text, 0, 'x', 1, 1, 'bigger')]) {
    assert.ok(!/[^\r]\n/.test(made)); const [t] = core.parse(made); assert.ok(t.text);
    const next = core.replied(made, t.id, 'ok', 'Copilot'); assert.equal(core.parse(next)[0].replies.length, 1); assert.equal(core.resolved(next, t.id).text, text);
  }
});
test('a selection made on an older version is carried over, or refused', () => {
  const old = 'one two', b = { start: 4, end: 7, text: 'c' }; assert.deepEqual(carry(old, 'zero one two', files.matches, b), { ...b, start: 9, end: 12 });
  assert.throws(() => carry(old, 'one', files.matches, b), /changed/); assert.throws(() => carry(undefined, old, files.matches, b), /changed/);
});
test('a comment deleted by hand is kept, a resolved one is not kept twice', () => {
  const text = core.commented('one two', 4, 7, 'why?'), r = core.resolved(text, core.parse(text)[0].id);
  assert.equal(core.lostThreads(text, 'one two', []).length, 1); assert.equal(core.lostThreads(text, r.text, [r.entry]).length, 0);
  const v = view(r.text, [r.entry], k => k); assert.equal(v.resolved[0].placed, true); assert.equal(v.threads.length, 0);
});
test('front matter is shown, and can be commented on without breaking it', () => {
  for (const nl of ['\n', '\r\n']) {
    const front = ['---', 'title: Launch plan', 'tags:', '  - one', '  - two', '---'].join(nl), text = front + nl + nl + '# Hello' + nl;
    const html = core.render(text, []); assert.match(html, /<div class="meta"><table>.*<h1>/s); assert.equal((html.match(/class="item"/g) || []).length, 2); for (const [s, t] of runs(html)) assert.equal(text.slice(s, s + t.length).replace(/\r/g, ''), t.replace(/\r/g, ''));
    const at = text.indexOf('Launch plan'), made = core.commented(text, at, at + 11, 'Shorter'); assert.ok(made.startsWith(front + nl));
    const [t] = core.parse(made); assert.equal(made.slice(...core.placeOpen(made, t)), 'Launch plan');
    assert.ok(!/Shorter/.test(core.render(made, []))); assert.equal(core.resolved(made, t.id).text, text);
  }
  assert.ok(!/meta/.test(core.render('---\n---\n\nx\n', [])));
});
test('front matter table: values, lists, and anything else as written', () => {
  const show = y => plain(core.render(`---\n${y}\n---\n\nText\n`, [])).split('<div class="meta">')[1].split('</div>')[0].replace(/<\/?(?:table|tbody)>/g, '');
  assert.equal(show('a: "x: y"\nb: [one, two]\n# note\nc:'), '<tr><th>a</th><td>x: y</td></tr><tr><th>b</th><td>one two</td></tr><tr><th>c</th><td></td></tr>');
  assert.match(show('a:\n  b: 1\n  c: 2'), /b: 1 c: 2/); assert.match(show('a: |\n  long\n  text'), /\| long text/); assert.match(show('- one\n- two'), /- one - two/); assert.match(show('a:\n  - b: 1\n    c: 2'), /- b: 1 c: 2/);
  assert.match(core.render('---\na: 1\n---\n\nText\n', []), /^\s*<div class="meta"/);
});
test('an agent can resolve or answer by editing the text', () => {
  const text = '---\ntags: [old, x]\n---\n<!-- comment on "old": remove -->\n\n# T\n\n[Say it.]<!-- comment on "[Say it.]": invent one -->\n\nEnd.<!-- comment on "End": why? -->\n';
  const ask = askFor(text, 'a.md'); assert.match(ask, /3 open comments in a\.md/); assert.match(ask, /Line 2, on "old": remove/); assert.match(ask, /on "\[Say it\.\]": invent one/);
  assert.equal(core.parse('x<!-- comment on "x": y -->\n\n' + ask.split('For each')[1]).filter(t => t.done).length, 0);
  const done = text.replace('old, ', '').replace('remove -->', 'remove --><!-- resolved from Copilot: Removed the tag. -->').replace('[Say it.]<', 'All is well.<').replace('invent one -->', 'invent one -->\n<!-- resolved: Wrote one. -->').replace('why? -->', 'why? --><!-- reply from Copilot: Which end? -->');
  assert.equal(files.collectText(done, 'a.md').filter(c => c.waiting).length, 0);
  const r = core.settle(done); assert.equal(r.text, '---\ntags: [x]\n---\n\n# T\n\nAll is well.\n\nEnd.<!-- comment on "End": why? --><!-- reply from Copilot: Which end? -->\n');
  assert.deepEqual(r.entries.map(e => [e.resolvedBy, e.replies.at(-1).text]), [['Copilot', 'Removed the tag.'], ['Agent', 'Wrote one.']]); assert.equal(core.parse(r.text)[0].waiting, false);
  const v = view(r.text, r.entries, k => k); assert.equal(v.resolved[1].placed, true);
});
test('clearing takes every marker out and leaves the document as it was', () => {
  const clean = '---\na: one\n---\n\n# T\n\nAlpha beta.\n\n<div>x</div>\n\n`<!-- comment: an example -->`\n'; let text = clean;
  for (const w of ['one', 'Alpha', 'beta']) { const i = text.indexOf(w); text = core.commented(text, i, i + w.length, 'c ' + w); }
  text = core.blockCommented(text, 0, 'x', 1, 1, 'bigger'); text = core.replied(text, core.parse(text)[1].id, 'done?', 'Copilot'); text = text.replace('c beta -->', 'c beta --><!-- resolved from Copilot: Yes. -->').replace('# T\n', '# T<!-- reply: stray -->\n');
  const r = core.cleared(text); assert.equal(r.text, clean); assert.equal(r.entries.length, 4); assert.equal(r.entries[0].resolvedBy, 'Copilot');
});
test('comments stay coherent when the text and blocks around them change', () => {
  const base = '# T\n\nThe launch is in March. Big.\n\n<div><b>Bar one</b></div>\n\nMiddle.\n\n<section><b>Bar two</b></section>\n\nLast.\n', i = base.indexOf('in March');
  let t = core.commented(base, i, i + 8, 'text'); t = core.blockCommented(t, 0, 'Bar one', 1, 1, 'B1'); t = core.blockCommented(t, 1, 'Bar two', 1, 1, 'B2');
  const mark = '<!-- comment on "in March": text -->', one = '<div><b>Bar one</b></div>\n', b1 = '<!-- comment on "Bar one": B1 -->\n';
  const after = (from, to) => { assert.ok(t.includes(from)); const next = t.replace(from, to), v = view(next, core.lostThreads(t, next, []), k => k); return Object.fromEntries([...v.threads.map(c => [c.text, c.now || (c.block ?? 'ok')]), ...v.resolved.map(c => [c.text, 'history'])]); };
  assert.deepEqual(after('# T', '# U'), { text: 'ok', B1: 0, B2: 1 });
  assert.deepEqual(after('launch is in March', 'launch is in late spring'), { text: 'changed', B1: 0, B2: 1 });
  assert.deepEqual(after(`The launch is in March${mark}. Big.`, mark), { text: 'gone', B1: 0, B2: 1 });
  assert.deepEqual(after(`The launch is in March${mark}. Big.\n\n`, ''), { text: 'history', B1: 0, B2: 1 });
  assert.deepEqual(after(one, ''), { text: 'ok', B1: 'gone', B2: 0 });
  assert.deepEqual(after(one + b1, ''), { text: 'ok', B1: 'history', B2: 0 });
  assert.deepEqual(after(one + b1, one + '\n' + b1), { text: 'ok', B1: 0, B2: 1 });
  assert.deepEqual(after(t, 'All new.\n'), { text: 'history', B1: 'history', B2: 'history' });
  assert.match(askFor(t.replace('in March<', 'soon<'), 'a.md'), /on "in March" \(those words have changed or gone since\): text/);
});
