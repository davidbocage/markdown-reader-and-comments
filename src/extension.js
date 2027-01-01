// Markdown Reader and Comments for VS Code: an editor tab that shows a markdown file as a page, with comments at the side.
import * as vscode from 'vscode';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as core from '../lib/core.js';
import * as files from '../lib/files.js';
import { view, carry } from '../lib/view.js';
import { askFor } from '../lib/ask.js';
import { startBlockServer } from '../lib/blockserver.js';

const VIEW = 'mdReader.reader';
const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const rootOf = uri => { const f = vscode.workspace.getWorkspaceFolder(uri); return fs.realpathSync(f ? f.uri.fsPath : path.dirname(uri.fsPath)); };

function settings(uri, root) {
  const c = vscode.workspace.getConfiguration('markdownReader', uri), problems = [];
  // Values go into a stylesheet, so anything that could end the declaration is dropped.
  const vars = Object.entries({ font: c.get('font'), size: c.get('textSize') && c.get('textSize') + 'px', width: c.get('pageWidth') && c.get('pageWidth') + 'px', accent: c.get('accentColor'), mark: c.get('highlightColor') })
    .filter(([, v]) => v && /^[^;{}<>]+$/.test(v)).map(([k, v]) => `--${k}:${v};`).join('');
  let css = `:root:root{${vars}}\n`;
  const sheet = c.get('stylesheet'); if (sheet) try { css += fs.readFileSync(files.inside(root, sheet, /\.css$/i), 'utf8'); } catch (e) { problems.push(e.message); }
  const include = (c.get('htmlInclude') || []).filter(f => {
    if (/^https:\/\//.test(f)) return true;
    try { files.inside(root, f, /\.(css|m?js)$/i); return true; } catch (e) { problems.push(e.message); return false; }
  });
  return { css, include, problems };
}

// Replaces only the part that differs, so the cursor, undo steps and other tabs stay in place.
async function write(document, next) {
  const now = document.getText(); if (now === next) return;
  let a = 0; while (a < now.length && a < next.length && now[a] === next[a]) a++;
  let b = 0; while (b < now.length - a && b < next.length - a && now[now.length - 1 - b] === next[next.length - 1 - b]) b++;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(a), document.positionAt(now.length - b)), next.slice(a, next.length - b));
  if (!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code did not accept the change. Is the file read-only?');
  if (!await document.save()) throw new Error('The comment was added, but the file could not be saved, so your agent cannot see it yet.');
}

class Reader {
  constructor(context, server, origin) { Object.assign(this, { context, server, origin }); }

  async resolveCustomTextEditor(document, panel) {
    const { webview } = panel, dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
    if (document.uri.scheme !== 'file') { webview.html = '<p>The reader works on files saved on disk. Use "Reopen Editor With" to see the text.</p>'; return; }
    const full = fs.realpathSync(document.uri.fsPath), root = rootOf(document.uri), versions = new Map(); let saved = document.isDirty ? fs.readFileSync(full, 'utf8') : document.getText();
    webview.options = { enableScripts: true, localResourceRoots: [dist, vscode.Uri.file(root)] };

    const doc = () => {
      const text = document.getText(), version = hash(text), { css, include, problems } = settings(document.uri, root);
      versions.set(version, text); if (versions.size > 50) versions.delete(versions.keys().next().value);
      let history = []; try { history = files.readArchive(full); } catch (e) { problems.push(e.message); }
      const v = view(text, history, k => this.server.draw(root, full, include, k));
      return { ...v, blocks: v.blocks.map(b => ({ ...b, src: this.origin + b.src })), version, css, problems, folder: webview.asWebviewUri(vscode.Uri.file(path.dirname(full))) + '/', root: webview.asWebviewUri(vscode.Uri.file(root)) + '' };
    };
    const actions = {
      doc: () => {},
      comment: b => {
        const text = document.getText(), c = carry(versions.get(b.version), text, files.matches, b);
        return write(document, c.block !== undefined ? core.blockCommented(text, c.block, c.quote, c.nth, c.of, c.text) : core.commented(text, c.start, c.end, c.text));
      },
      reply: b => write(document, core.replied(document.getText(), b.id, b.text)),
      resolve: b => { const r = core.resolved(document.getText(), b.id); files.archive(full, [r.entry]); return write(document, r.text); },
      reopen: b => { const text = document.getText(); return write(document, core.reopen(text, files.unarchive(full, b.id, b.resolvedAt), core.parse(text))); },
      ask: async () => { if (document.isDirty) await document.save(); return ask(askFor(document.getText(), path.relative(root, full).split(path.sep).join('/'))); },
      clear: async () => {
        const open = core.cleared(document.getText()).entries.length, old = files.readArchive(full).length, many = (n, w) => `${n} ${w} comment${n === 1 ? '' : 's'}`;
        const pick = await vscode.window.showWarningMessage(`Clear the comments in ${path.basename(full)}?`, { modal: true, detail: `${[open && many(open, 'open'), old && many(old, 'resolved')].filter(Boolean).join(' and ')}. ${open ? 'Move to History takes them out of the text, and "Show resolved" still shows them. ' : ''}Delete All also deletes the history, which cannot be undone.` }, ...(open ? ['Move to History'] : []), 'Delete All');
        if (!pick) return;
        const r = core.cleared(document.getText()); // it may have changed while the question was open
        if (pick === 'Move to History') files.archive(full, r.entries);
        saved = r.text; await write(document, r.text);
        if (pick === 'Delete All') files.clearArchive(full);
      },
      open: b => { const to = files.inside(root, path.resolve(path.dirname(full), b.path)); return vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(to), VIEW); },
    };
    let timer; const push = () => { clearTimeout(timer); timer = setTimeout(() => webview.postMessage({ push: doc() }), 80); };
    // Comments that disappear from the saved file without being resolved are kept in the history.
    const notice = () => {
      const text = document.getText(); if (text === saved) return;
      try { const lost = core.lostThreads(saved, text, files.readArchive(full)); if (lost.length) files.archive(full, lost); } catch (e) { console.error(e); }
      saved = text;
    };
    // Threads an agent marked as resolved in the text go to the history once the file has been quiet for a moment.
    let quiet; const tidy = () => { clearTimeout(quiet); quiet = setTimeout(async () => {
      if (document.isDirty) return; // comes back on save
      try {
        const r = core.settle(document.getText()); if (!r.entries.length) return;
        const had = files.readArchive(full), last = e => e.replies.at(-1)?.text; files.archive(full, r.entries.filter(e => !had.some(h => h.id === e.id && last(h) === last(e)))); await write(document, r.text);
      } catch (e) { console.error(e); }
    }, 2000); };
    tidy();
    const pattern = new vscode.RelativePattern(vscode.Uri.file(root), '**/*.{html,htm,css,json}'), watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const touched = uri => { if (!uri.fsPath.endsWith('.json') || path.basename(uri.fsPath) === path.basename(files.archivePath(full))) push(); };
    const undone = [vscode.TextDocumentChangeReason.Undo, vscode.TextDocumentChangeReason.Redo];
    const subs = [
      watcher, watcher.onDidChange(touched), watcher.onDidCreate(touched), watcher.onDidDelete(touched),
      vscode.workspace.onDidChangeTextDocument(e => {
        if (e.document !== document || !e.contentChanges.length) return;
        if (undone.includes(e.reason)) saved = document.getText(); else if (!document.isDirty) notice();
        push(); tidy();
      }),
      vscode.workspace.onDidSaveTextDocument(d => { if (d === document) { notice(); push(); tidy(); } }),
      vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('markdownReader', document.uri)) push(); }),
      webview.onDidReceiveMessage(async m => {
        const reply = r => webview.postMessage({ id: m.id, ...r });
        try { if (!Object.hasOwn(actions, m.action)) throw new Error('Unknown action'); await actions[m.action](m.body || {}); reply({ result: doc() }); } catch (e) { reply({ error: e.message }); }
      }),
    ];
    panel.onDidDispose(() => { clearTimeout(timer); clearTimeout(quiet); subs.forEach(s => s.dispose()); });

    const file = f => webview.asWebviewUri(vscode.Uri.joinPath(dist, f));
    webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource}; font-src ${webview.cspSource} https: data:; img-src ${webview.cspSource} https: data:; frame-src ${this.origin}">
<link rel="stylesheet" href="${file('reader.css')}"></head><body>
<header><button id="meta" hidden></button><span id="summary" role="status"></span><label id="toggle" hidden><input type="checkbox" id="show"> <span></span></label><button id="clear" hidden>Clear comments</button><button id="ask" hidden>Ask Copilot</button></header>
<main><article id="doc"></article><aside id="side" aria-label="Comments"></aside></main>
<button id="add" hidden>Comment</button><div id="toast" role="alert" hidden></div>
<script src="${file('reader.js')}"></script></body></html>`;
  }
}

async function ask(query) {
  try { await vscode.commands.executeCommand('workbench.action.chat.open', { query, mode: 'agent' }); }
  catch { await vscode.env.clipboard.writeText(query); vscode.window.showInformationMessage('Chat is not available here, so the request was copied. Paste it into your agent.'); }
}

export async function activate(context) {
  const server = await startBlockServer(path.join(context.extensionPath, 'dist', 'mermaid.min.js'));
  // In remote windows this forwards the port, so the frames still load.
  const origin = (await vscode.env.asExternalUri(vscode.Uri.parse(`http://127.0.0.1:${server.port}`))).toString(true).replace(/\/$/, '');
  // Agents outside VS Code need a path that stays the same when the extension is updated.
  const tools = path.join(context.globalStorageUri.fsPath, 'server.js');
  fs.mkdirSync(path.dirname(tools), { recursive: true }); fs.copyFileSync(path.join(context.extensionPath, 'dist', 'server.js'), tools);

  const target = uri => uri || vscode.window.activeTextEditor?.document.uri || vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
  const changed = new vscode.EventEmitter();
  context.subscriptions.push(
    { dispose: server.close }, changed,
    vscode.window.registerCustomEditorProvider(VIEW, new Reader(context, server, origin), { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }),
    vscode.commands.registerCommand('mdReader.open', uri => { const u = target(uri); if (u) return vscode.commands.executeCommand('vscode.openWith', u, VIEW); }),
    vscode.commands.registerCommand('mdReader.source', uri => { const u = target(uri); if (u) return vscode.commands.executeCommand('vscode.openWith', u, 'default'); }),
    vscode.commands.registerCommand('mdReader.connect', async () => {
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath; if (!folder) return vscode.window.showWarningMessage('Open the folder that holds your documents first.');
      const pick = await vscode.window.showQuickPick([{ label: 'Copilot CLI', detail: 'Copies a command to run once in a terminal' }, { label: 'Claude Desktop', detail: 'Copies an entry for Settings, Developer, Edit Config' }], { placeHolder: 'Which agent should read your comments? (needs Node.js)' }); if (!pick) return;
      const q = s => `"${s}"`;
      await vscode.env.clipboard.writeText(pick.label === 'Copilot CLI' ? `copilot mcp add markdown-comments -- node ${q(tools)} mcp ${q(folder)}` : JSON.stringify({ mcpServers: { 'markdown-comments': { command: 'node', args: [tools, 'mcp', folder] } } }, null, 2));
      vscode.window.showInformationMessage(`Copied the ${pick.label} setup for ${folder}.`);
    }),
    vscode.lm.registerMcpServerDefinitionProvider('markdown-comments', {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => (vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file').map((f, _, all) =>
        new vscode.McpStdioServerDefinition(all.length > 1 ? `Markdown comments (${f.name})` : 'Markdown comments', process.execPath, [tools, 'mcp', f.uri.fsPath], { ELECTRON_RUN_AS_NODE: '1' }, context.extension.packageJSON.version)),
    }),
    vscode.workspace.onDidRenameFiles(e => { for (const f of e.files) if (/\.(md|markdown)$/i.test(f.newUri.fsPath)) try { files.moveArchive(f.oldUri.fsPath, f.newUri.fsPath); } catch (err) { console.error(err); } }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire()),
  );
}
