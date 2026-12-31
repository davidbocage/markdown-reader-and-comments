import test from 'node:test'; import assert from 'node:assert';
import * as core from '../lib/core.js';
const kinds = s => core.blocksIn(s).map(k => k.kind + ':' + (k.source ?? k.url));
test('raw HTML is kept whole across blank lines, indentation and nested tags', () => {
  const html = '<style>\n.a > b { color: red }\n\n.c {}\n</style>\n\n<div class="plan" data-x="a>b">\n\n    <div>Phase 1</div>\n\n  <!-- a note: not ours -->\n  <img src="x.png">\n\n</div>\n<script>\nif (a < b) document.write("</div>");\n\nlet x;\n</script>';
  assert.deepEqual(kinds(`# T\n\n${html}\n\nAfter *text*.\n`), ['html:' + html]);
  const h = core.render(`# T\n\n${html}\n\nAfter *text*.\n`, []); assert.match(h, /<div class="block" data-b="0"><\/div>/); assert.doesNotMatch(h, /Phase|color|let x/); assert.match(h, /<em>/);
});
test('other kinds, and things that are not blocks', () => {
  assert.deepEqual(kinds('![Plan](a/plan.html)\n\n```mermaid\ngraph TD\n```\n\n```html render\n<b>x</b>\n```\n'), ['file:a/plan.html', 'mermaid:graph TD', 'html:<b>x</b>']);
  assert.deepEqual(kinds('```html\n<b>x</b>\n```\n\nsee ![x](a.html) inline\n\n![x](https://e.com/a.html)\n\n<!-- comment: hi -->\n\n<details>\n\n**md**\n\n</details>\n\n<div>never closed\n\ntext\n'), []);
});
for (const [name, block] of [['html', '<div>\n\n  <p>Design review</p>\n\n    <p>Design review</p>\n</div>'], ['file', '![Plan](plan.html)'], ['mermaid', '```mermaid\ngraph TD; A-->B\n```'], ['two in a row', '<div>one</div>']])
  test('comment on a block: ' + name, () => {
    const s = `Intro.\n\n${block}\n\nOutro.\n`, before = core.render(s, []);
    let out = core.addBlockComment(s, 0, 'Design review', 2, 2, 'move -- this'); assert.ok(out.includes(block + '\n<!-- comment on "Design review" #2/2: '), out); assert.equal(core.render(out, []), before.replace(/data-s="(\d+)"/g, (m, n) => +n > 20 ? `data-s="${+n + out.length - s.length}"` : m));
    let t = core.parse(out); assert.deepEqual([t.length, t[0].block, t[0].nth, t[0].text, t[0].anchor], [1, 0, 2, 'move -- this', null]);
    out = core.addReply(core.addBlockComment(out, 0, '', 1, 1, 'whole block'), core.parse(out)[0], 'x', 'Claude'); assert.deepEqual(core.parse(out).map(t => t.block), [0, 0]);
    const e = core.archiveEntry(core.addBlockComment(s, 0, 'Design review', 2, 2, 'go'), core.parse(core.addBlockComment(s, 0, 'Design review', 2, 2, 'go'))[0], 'Claude');
    assert.equal(core.placeResolvedBlock(s, e, []), 0); assert.equal(core.parse(core.reopen(s, e, []))[0].block, 0);
    const [a, b] = core.threadSpan(core.reopen(s, e, []), core.parse(core.reopen(s, e, []))[0]), r = core.reopen(s, e, []); assert.equal(r.slice(0, a) + r.slice(b), s);
  });
test('a comment-like note inside the HTML is not a thread', () => assert.equal(core.parse('<div>\n<!-- comment: internal -->\n</div>\n').length, 0));
