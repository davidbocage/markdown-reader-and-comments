import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import * as files from './files.js';
import { startReader } from './reader.js';
import { lsp } from './lsp.js';
import { mcp } from './mcp.js';

const USAGE = `usage:
  server.js read [folder] [--no-open]     open the reader in your browser
  server.js mcp [folder]                  tools for agents, over MCP
  server.js watch [folder] -- command...  run a command when a comment is saved
  server.js list [folder] [--all]         print comments as JSON
  server.js lsp                           used by the Zed extension`;

function watch(root, cmd) {
  const tried = new Set(), key = c => c.file + c.id + c.replies.length;
  console.error(`Watching ${root} for comments. Ctrl+C to stop.`);
  (function tick() {
    // Each comment is tried once, so an agent that fails cannot loop.
    const fresh = files.settled(root).filter(c => !tried.has(key(c)));
    if (fresh.length) {
      fresh.forEach(c => tried.add(key(c)));
      console.error(`${new Date().toLocaleTimeString()} ${fresh.length} new comment(s), running ${cmd[0]}`);
      const r = spawnSync(cmd[0], cmd.slice(1), { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
      if (r.error || r.status) console.error(`Command failed: ${r.error ? r.error.message : 'exit ' + r.status}`);
    }
    setTimeout(tick, 1000);
  })();
}

const [mode, ...rest] = process.argv.slice(2), dash = rest.indexOf('--'), args = dash < 0 ? rest : rest.slice(0, dash);
const root = path.resolve(args.find(a => !a.startsWith('--')) || '.');
if (mode === 'lsp') lsp();
else if (mode === 'mcp') mcp(root);
else if (mode === 'list') console.log(JSON.stringify(files.collect(root, args.includes('--all')), null, 1));
else if (mode === 'watch' && dash >= 0 && rest[dash + 1]) watch(root, rest.slice(dash + 1));
else if (mode === 'read') startReader(root).then(({ url }) => {
  console.log(`Reading ${root}\n${url}\nCtrl+C to stop.`);
  if (args.includes('--no-open')) return;
  const [c, a] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['explorer', [url]] : ['xdg-open', [url]];
  spawn(c, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}, e => { console.error(e.message); process.exit(1); });
else { console.error(USAGE); process.exit(1); }
