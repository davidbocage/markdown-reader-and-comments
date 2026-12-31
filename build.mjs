import { build } from 'esbuild'; import fs from 'node:fs';
const common = { bundle: true, logLevel: 'error' };
fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist');
await build({ ...common, entryPoints: ['ui/frame.js'], format: 'iife', target: 'es2020', minify: true, outfile: 'dist/frame.client.js' });
await build({ ...common, entryPoints: ['lib/cli.js'], platform: 'node', target: 'node18', outfile: 'dist/server.js' });
await build({ ...common, entryPoints: ['src/extension.js'], platform: 'node', target: 'node20', format: 'cjs', external: ['vscode'], loader: { '.client.js': 'text' }, outfile: 'dist/extension.js' });
fs.copyFileSync('ui/app.client.js', 'dist/reader.js'); fs.copyFileSync('ui/style.css', 'dist/reader.css');
fs.copyFileSync('node_modules/mermaid/dist/mermaid.min.js', 'dist/mermaid.min.js');
