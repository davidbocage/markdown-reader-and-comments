import { build } from 'esbuild'; import fs from 'node:fs';
await build({ entryPoints: ['ui/frame.js'], bundle: true, format: 'iife', target: 'es2020', minify: true, outfile: 'dist/frame.client.js', logLevel: 'error' });
await build({ entryPoints: ['lib/cli.js'], bundle: true, platform: 'node', target: 'node18', loader: { '.html': 'text', '.css': 'text', '.client.js': 'text' }, outfile: 'dist/server.js', logLevel: 'error' });
fs.copyFileSync('node_modules/mermaid/dist/mermaid.min.js', 'dist/mermaid.min.js');
