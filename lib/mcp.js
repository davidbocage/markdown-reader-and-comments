// MCP server: the tools an agent uses to read, answer and resolve comments.
import readline from 'node:readline';
import * as files from './files.js';

const HOWTO = 'The user leaves comments in markdown files, stored in the text as <!-- comment on "quoted text": request -->. Built-in comment tools such as listComments do not see them. For each comment with waiting=true: change the document to do what it asks, then call resolve_markdown_comment with a short note saying what you changed. If you need more information, call reply_to_markdown_comment with your question instead and leave the comment open; the user answers in the same thread. A comment with an "in" field is about a rendered block just above it: change the block at the given lines, or the file named in "edit", and keep the comment marker below the block. Always read the replies first. Never delete or rewrite comment markers by hand.';
export function mcp(root) {
  const S = { type: 'string' }, file = { ...S, description: 'File path as returned by list_markdown_comments' }, id = { ...S, description: 'Comment id from list_markdown_comments' }, from = { ...S, description: 'Your name, such as Claude or Copilot' };
  const tool = (name, description, properties = {}, required = Object.keys(properties)) => ({ name, description, inputSchema: { type: 'object', properties, required } });
  const tools = [
    tool('list_markdown_comments', 'List the comment threads in the markdown files. ' + HOWTO, { include_resolved: { type: 'boolean', description: 'Also return the history of resolved threads' } }, []),
    tool('read_document', 'Read a markdown file, or an HTML file shown in one, for agents without their own file access.', { file }),
    tool('edit_document', 'Replace one exact, unique piece of text in a markdown file, or in an HTML file shown in one, for agents without their own file access.', { file, old_text: S, new_text: S }),
    tool('reply_to_markdown_comment', 'Reply in a comment thread and leave it open, for example to ask a question.', { file, id, text: S, from }),
    tool('resolve_markdown_comment', 'Resolve a comment thread once it has been dealt with. It moves to the history, where the user can still see and reopen it.', { file, id, note: { ...S, description: 'One sentence on what you changed' }, from }),
    tool('add_markdown_comment', 'Start a new comment thread on a piece of text, to raise something with the user.', { file, on: { ...S, description: 'Exact text to comment on; must occur once' }, text: S, from }),
    tool('wait_for_markdown_comments', 'Wait until the user saves a new comment or answer, then return it. Call again after handling it to keep a live session going. Returns an empty list on timeout.', { seconds: { type: 'number', description: 'How long to wait, at most 50' } }, []),
  ];
  const run = {
    list_markdown_comments: a => JSON.stringify(files.collect(root, a.include_resolved), null, 1),
    read_document: a => files.readDoc(root, a.file),
    edit_document: a => { files.edit(root, a.file, a.old_text, a.new_text); return 'Edited.'; },
    reply_to_markdown_comment: a => { files.reply(root, a.file, a.id, a.text, a.from || 'Agent'); return 'Replied.'; },
    resolve_markdown_comment: a => { files.resolve(root, a.file, a.id, { by: a.from || 'Agent', note: a.note }); return 'Resolved.'; },
    add_markdown_comment: a => { files.commentOn(root, a.file, a.on, a.text, a.from || 'Agent'); return 'Added.'; },
    wait_for_markdown_comments: async a => {
      const end = Date.now() + 1000 * Math.min(a.seconds || 45, 50);
      for (;;) { const w = files.settled(root); if (w.length || Date.now() > end) return JSON.stringify(w, null, 1); await new Promise(r => setTimeout(r, 500)); }
    },
  };
  const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  readline.createInterface({ input: process.stdin }).on('line', async line => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id === undefined || !m.method) return;
    if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'markdown-comments', version: '1.1.0' }, instructions: HOWTO } });
    if (m.method === 'ping') return send({ id: m.id, result: {} });
    if (m.method === 'tools/list') return send({ id: m.id, result: { tools } });
    if (m.method !== 'tools/call') return send({ id: m.id, error: { code: -32601, message: 'Unknown method' } });
    try {
      if (!Object.hasOwn(run, m.params.name)) throw new Error('Unknown tool ' + m.params.name);
      send({ id: m.id, result: { content: [{ type: 'text', text: await run[m.params.name](m.params.arguments || {}) }] } });
    } catch (e) { send({ id: m.id, result: { isError: true, content: [{ type: 'text', text: e.message }] } }); }
  }).on('close', () => process.exit(0));
}
