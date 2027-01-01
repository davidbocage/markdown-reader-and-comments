// Drives the packaged extension in a real VS Code: CODE=/path/to/code VSIX=file.vsix node test/vscode.mjs [text|blocks|all] [screenshot folder]
import { spawn, execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert';
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const { CODE, VSIX } = process.env, part = process.argv[2] || 'all', shots = process.argv[3], work = fs.mkdtempSync(path.join(os.tmpdir(), 'mdvs-')), docs = path.join(work, 'plans'), user = path.join(work, 'user');
fs.cpSync(new URL('../example', import.meta.url).pathname, docs, { recursive: true });
fs.writeFileSync(path.join(docs, 'notes.md'), '---\nowner: Ana\nstatus: draft\ntags: [launch, billing]\n---\n\n# Notes\n\nThe launch is planned for March, after the review.\n\nSee [the roadmap](roadmap.md).\n');
const put = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); };
put(path.join(docs, '.vscode/settings.json'), { 'markdownReader.htmlInclude': ['lib/plan.css', 'lib/plan.js'] });
put(path.join(user, 'User/settings.json'), { 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'workbench.colorTheme': process.env.THEME || 'Default Light Modern', 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'window.dialogStyle': 'custom', 'window.commandCenter': false, 'chat.disableAIFeatures': false, 'workbench.secondarySideBar.defaultVisibility': 'hidden' });
const flags = ['--no-sandbox', '--user-data-dir', user, '--extensions-dir', path.join(work, 'ext')], port = 9300 + process.pid % 500;
const cli = path.join(path.dirname(CODE), 'bin/code'); execFileSync(cli, [...flags, '--install-extension', VSIX], { stdio: 'pipe' });
const app = spawn(CODE, [...flags, '--disable-gpu', '--skip-welcome', '--skip-release-notes', `--remote-debugging-port=${port}`, docs, path.join(docs, 'notes.md')], { stdio: 'pipe', detached: true });
let log = ''; app.stderr.on('data', d => log += d); app.stdout.on('data', d => log += d);
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; let err; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { err = e; } await new Promise(r => setTimeout(r, 150)); } throw new Error(`Timed out: ${what}${err ? ` (${err.message.split('\n')[0]})` : ''}`); };
const read = f => fs.readFileSync(path.join(docs, f), 'utf8'), step = m => console.log('ok', m);
let browser, page;
try {
  browser = await until('VS Code starts', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`));
  page = await until('window', () => browser.contexts()[0].pages().find(p => p.url().includes('workbench')));
  await page.setViewportSize({ width: 1400, height: 860 }).catch(() => {});
  const shot = n => shots && page.screenshot({ path: path.join(shots, n + '.png') });
  const reader = title => until('reader ' + title, async () => { for (const f of page.frames()) if (await f.locator('#doc h1', { hasText: title }).isVisible().catch(() => false)) return f; });
  const run = async c => { await page.keyboard.press('F1'); await page.keyboard.type(c); await page.waitForTimeout(500); await page.keyboard.press('Enter'); };
  const select = (f, words) => f.evaluate(w => { for (const r of document.querySelectorAll('[data-s]')) { const i = r.firstChild.data.indexOf(w); if (i >= 0) { getSelection().setBaseAndExtent(r.firstChild, i, r.firstChild, i + w.length); return; } } throw new Error('no ' + w); }, words);

  await page.locator('.editor-actions [aria-label*="Open in Reader"]').click({ timeout: 30000 });
  let f = await reader('Notes'); step('the button in the title bar opens the reader');
  assert.equal(await f.locator('.meta').isVisible(), false); await shot('closed'); await f.locator('#meta').click(); assert.match(await f.locator('.meta table').innerText(), /owner\s+Ana\s+status\s+draft/); step('the top bar shows the front matter'); await shot('front');

  if (part !== 'blocks') {
  await select(f, 'planned for March'); await f.locator('#add').click(); await f.locator('textarea').fill('Move this to April.');
  assert.equal(await f.evaluate(() => [...CSS.highlights.get('draft')].map(String).join('')), 'planned for March'); await page.waitForTimeout(300); await shot('draft'); step('the chosen words stay lit while writing');
  await f.locator('button.main').click();
  await until('comment on disk', () => read('notes.md').includes('planned for March<!-- comment on "planned for March": Move this to April. -->')); step('a comment is saved in the file'); await until('highlight gone', () => f.evaluate(() => !CSS.highlights.has('draft')));
  await f.locator('.card', { hasText: 'Move this to April.' }).waitFor();
  assert.equal(await f.locator('#ask').isVisible(), true);

  const tools = await until('tools copied', () => { const p = path.join(user, 'User/globalStorage/davidbocage.markdown-reader-and-comments/server.js'); return fs.existsSync(p) && p; });
  const mcp = spawn(CODE, [tools, 'mcp', docs], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }); let buf = '', id = 0; const got = new Map();
  mcp.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); got.set(m.id, m); buf = buf.slice(i + 1); } });
  const rpc = async (method, params) => { const n = ++id; mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); const m = await until(method, () => got.get(n)); assert.ok(!m.error && !m.result.isError, JSON.stringify(m)); return m.result; };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Copilot', version: '1' } });
  const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).content[0].text;
  const listed = await tool('list_markdown_comments', {}); assert.match(listed, /Move this to April/); const tid = /"id":\s*"([^"]+)"|\b(c?[0-9a-f]{6,})\b/.exec(listed); const cid = tid[1] || tid[2];
  await tool('reply_to_markdown_comment', { file: 'notes.md', id: cid, text: 'Early or late April?' });
  await f.locator('.card', { hasText: 'Early or late April?' }).waitFor({ timeout: 15000 }); step("an agent's reply appears by itself");
  await f.locator('.card button', { hasText: 'Reply' }).click(); await f.locator('textarea').fill('Late.'); await f.locator('button.main').click(); await until('reply on disk', () => read('notes.md').includes('Late.')); step('a reply is saved');
  await tool('edit_document', { file: 'notes.md', old_text: 'planned for March', new_text: 'planned for late April' }); await tool('resolve_markdown_comment', { file: 'notes.md', id: cid, note: 'Moved.' }); mcp.kill();
  await until('page updated', async () => (await f.locator('#doc').innerText()).includes('late April')); await until('card gone', async () => await f.locator('.card').count() === 0); step('an agent edit and resolve appear by themselves');
  await f.locator('#toggle').click(); const done = f.locator('.card.done', { hasText: 'Moved.' }); await done.waitFor(); assert.ok(await f.locator('#doc .hl.done').count() > 0); step('the resolved thread shows on the new text');
  await done.locator('button', { hasText: 'Reopen' }).click(); await until('reopened', () => /comment/.test(read('notes.md'))); await f.locator('.card:not(.done)', { hasText: 'Late.' }).waitFor(); step('a thread can be reopened');
  await f.locator('.card:not(.done) button', { hasText: 'Resolve' }).click(); await until('resolved by hand', () => !/<!--/.test(read('notes.md'))); await select(f, 'draft'); await f.locator('#add').click(); await f.locator('textarea').fill('Is it final?'); await page.waitForTimeout(400); await f.locator('button.main').click(); await until('front matter comment', () => /^---\nowner: Ana\nstatus: draft\ntags: \[launch, billing\]\n---\n[\s\S]*Is it final/.test(read('notes.md'))); await f.locator('.card', { hasText: 'Is it final?' }).waitFor(); assert.equal(await f.locator('.meta .hl:not(.done)').innerText(), 'draft'); await page.waitForTimeout(400); await shot('front');
  const xs = await f.evaluate(() => ['doc', 'meta', 'summary', 'toggle', 'ask'].map(i => document.getElementById(i).getBoundingClientRect().left)); assert.ok(Math.abs(xs[0] - xs[1]) < 30 && xs[2] - xs[1] > 300 && xs[2] < xs[3] && xs[3] < xs[4], 'top bar order ' + xs); await f.locator('#meta').click(); await page.waitForTimeout(400); assert.equal(await f.locator('#meta').textContent(), 'Show front matter (1 open)'); await shot('folded'); await f.locator('.card:not(.done) blockquote').click(); assert.ok(await f.locator('.meta .hl:not(.done)').isVisible()); step('a comment on the front matter');
  await f.locator('.card:not(.done) button', { hasText: 'Resolve' }).click(); await until('resolved', () => !/<!--/.test(read('notes.md'))); step('a thread can be resolved by hand');
  // An agent with no tools: it only edits the file, the way the button's message says.
  await select(f, 'the review'); await f.locator('#add').click(); await f.locator('textarea').fill('Which one?'); await page.waitForTimeout(400); await f.locator('button.main').click(); await until('plain comment', () => read('notes.md').includes('Which one? -->'));
  fs.writeFileSync(path.join(docs, 'notes.md'), read('notes.md').replace('the review<!--', 'the design review<!--').replace('Which one? -->', 'Which one? --><!-- resolved from Copilot: Named the review. -->'));
  await until('marker tidied', () => !/<!--/.test(read('notes.md'))); await f.locator('.card.done', { hasText: 'Named the review.' }).waitFor(); assert.match(await f.locator('.card.done', { hasText: 'Named the review.' }).innerText(), /Resolved by Copilot/); assert.match(read('notes.md'), /after the design review\.\n/); step('a comment resolved only by editing the file');
  const hist = path.join(docs, '.notes.md.comments.json'), before = read('notes.md'), ask2 = async what => { await select(f, 'Notes'); await f.locator('#add').click(); await f.locator('textarea').fill(what); await page.waitForTimeout(400); await f.locator('button.main').click(); await until(what, () => read('notes.md').includes(what)); await page.waitForTimeout(300); await f.locator('#clear').click(); await page.locator('.monaco-dialog-box').waitFor(); };
  await ask2('Keep me'); await page.waitForTimeout(300); await shot('clear'); await page.locator('.monaco-dialog-box').getByText('Move to History', { exact: true }).click(); await until('moved', () => read('notes.md') === before && fs.readFileSync(hist, 'utf8').includes('Keep me')); step('clearing moves comments to the history');
  await ask2('Drop me'); await page.locator('.monaco-dialog-box').getByText('Delete All', { exact: true }).click(); await until('deleted', () => read('notes.md') === before && !fs.existsSync(hist)); await page.waitForTimeout(2500); assert.ok(!fs.existsSync(hist)); assert.equal(await f.locator('#clear').isVisible(), false); step('or deletes everything');
  await ask2('Goes along'); await page.locator('.monaco-dialog-box').getByText('Move to History', { exact: true }).click(); await until('history back', () => fs.existsSync(hist));
  await page.locator('.explorer-folders-view .monaco-list-row', { hasText: /^notes\.md$/ }).click(); await page.keyboard.press('F2'); await page.waitForTimeout(300); await page.keyboard.press('Control+a'); await page.keyboard.type('minutes.md'); await page.keyboard.press('Enter');
  await until('history renamed', () => fs.existsSync(path.join(docs, '.minutes.md.comments.json')) && !fs.existsSync(hist) && fs.existsSync(path.join(docs, 'minutes.md'))); step('the history follows a rename');
  }
  if (part !== 'text') {
  const lit = () => f.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mark').trim());

  await f.locator('#doc a', { hasText: 'the roadmap' }).click(); f = await reader('Project description'); step('a link to another document opens it in the reader');
  await until('three blocks', async () => await f.locator('.block iframe').count() === 3);
  const inner = n => f.frameLocator(`.block >> nth=${n} >> iframe`);
  await inner(0).locator('text=Design review').first().waitFor({ timeout: 15000 }); step('an HTML block runs with the library'); await inner(1).locator('h1, h2').first().waitFor({ timeout: 15000 }); step('an HTML page is embedded'); await inner(2).locator('svg').first().waitFor({ timeout: 20000 }); step('a diagram is drawn');
  const label = inner(0).locator('text=Design review').first(); await label.scrollIntoViewIfNeeded(); await label.evaluate(e => { const t = document.createTreeWalker(e, 4).nextNode(); getSelection().setBaseAndExtent(t, 0, t, t.length); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
  await f.locator('#add').click(); await f.locator('textarea').fill('Add a week here.'); await page.waitForTimeout(400); /* the card slides into place */ await f.locator('button.main').click(); await until('block comment', () => /on "Design review"[^>]*: Add a week here/.test(read('roadmap.md'))); await f.locator('.card', { hasText: 'Add a week here.' }).waitFor(); step('a comment inside an HTML block');
  const plan = read('roadmap.md'), note = f.locator('.card .note'); assert.equal(await note.isVisible(), false);
  fs.writeFileSync(path.join(docs, 'roadmap.md'), plan.replace(/Design review/, 'Kick-off')); await until('note on changed block', async () => /not showing in the block/.test(await note.innerText())); await page.waitForTimeout(500); await shot('changed');
  fs.writeFileSync(path.join(docs, 'roadmap.md'), plan.replace(/<div class="plan">[\s\S]*?\n<\/div>\n/, '')); await until('note on deleted block', async () => /is gone/.test(await note.innerText())); step('a comment says when its words or block are gone');
  fs.writeFileSync(path.join(docs, 'roadmap.md'), plan); await until('note cleared', async () => !await note.isVisible());
  await page.waitForTimeout(1200); await shot('reader');
  const was = await lit(), sf = path.join(user, 'User/settings.json'); assert.match(was, /^#(ffe9a8|574812)$/i);
  put(sf, { ...JSON.parse(fs.readFileSync(sf)), 'workbench.colorCustomizations': { 'markdownReader.highlightBackground': '#cdeccd', 'markdownReader.highlightBorder': '#0a7d2c' } });
  await until('theme colour', async () => await lit() === '#cdeccd'); step('highlights follow the theme'); await page.waitForTimeout(500); await shot('themed');
  await run('Chat: Focus on Chat View').catch(() => {}); await page.waitForTimeout(500);
  await run('MCP: List Servers'); await page.waitForTimeout(1500); await shot('mcp');
  assert.match(await page.locator('.quick-input-widget').innerText(), /Markdown comments/); step('VS Code offers the comment tools to Copilot'); await page.keyboard.press('Escape');
  await run('Chat: Configure Skills'); await page.waitForTimeout(1500); await shot('skills'); await until('skill listed', async () => /markdown-comments/.test(await page.locator('body').innerText()), 5000); step('Copilot knows how comments in files work'); await page.keyboard.press('Escape');
  await f.locator('#ask').click(); await until('chat has the comments', async () => /Add a week here/.test(await page.locator('.interactive-session').first().innerText())); step('Ask Copilot sends the comments themselves'); await page.waitForTimeout(1000); await shot('ask');
  }
} catch (e) { console.error('FAILED', e.message); if (page) await page.screenshot({ path: path.join(work, 'fail.png') }).catch(() => {}); console.error(work, log.split('\n').filter(l => /davidbocage|mdReader|Extension/i.test(l)).slice(-8).join('\n')); process.exitCode = 1; }
finally { await browser?.close().catch(() => {}); try { process.kill(-app.pid); } catch {} process.exit(); }
