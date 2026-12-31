# Markdown Comments

Read markdown as a normal page in your browser, comment on it in the margin, and let your agent answer, edit and resolve. Everything stays on your computer.

![A launch plan in the reader, with two comment threads beside the text. In one, the agent has asked a question and is waiting for an answer.](docs/reader.png)

**Resolved threads stay in the history.** Show them again at any time, on the text as it is now:

![The same document with a resolved thread shown next to the sentence the agent rewrote.](docs/resolved.png)

**HTML, slides and Mermaid diagrams** are drawn inside the document, and you can comment on them too:

![A project roadmap, a slide deck and a flow diagram inside a document, each with a comment.](docs/html-blocks.png)

## Before you start

Needs Node.js 18 or later. In the commands below, replace `/path/to/markdown-comments` with where this folder is, and `/path/to/docs` with the folder that holds your markdown.

## Reader

    node /path/to/markdown-comments/dist/server.js read /path/to/docs

To look around first, use the `example` folder here as the documents folder.

Your browser opens. Select text and click Comment. "Show resolved" puts finished threads back on the document, and Reopen makes one active again.

## HTML, slides and diagrams

- **HTML in the text:** paste it as it is. It is drawn in place, and blank lines inside it are fine. A `html render` code fence does the same.
- **A separate file:** `![Project plan](plan.html)` on a line of its own. This suits project plans and slide decks best, because the page keeps its own styles and scripts.
- **Mermaid:** a `mermaid` code fence.

Select words in a block to comment on them, or point at the block and choose "Comment on this block". The comment is stored under the block, never inside it. If the words later change or move, the comment stays on the block without marking any words.

Each block runs in a sealed frame. Its scripts work, and it can load scripts, styles, fonts and images from the documents folder or any `https` address, but it cannot fetch data or reach your other files.

## Settings

Optional. Put `.markdown-comments.json` in the documents folder. Changes apply straight away.

    {
      "theme": {
        "mode": "system",
        "font": "Georgia, serif",
        "textSize": 17,
        "pageWidth": 760,
        "accent": "#7a3db8",
        "background": "#ffffff",
        "text": "#1f2328",
        "highlight": "#ffe9a8",
        "dark": { "background": "#101418", "text": "#e4e6e9" },
        "css": "style/reader.css"
      },
      "html": { "include": ["lib/plan.css", "lib/plan.js"] }
    }

`mode` is `system`, `light` or `dark`. `css` is your own stylesheet for the reader. `include` loads your library into every HTML block written in the text; separate files load their own.

## Agents

Copilot CLI:

    copilot mcp add markdown-comments -- node /path/to/markdown-comments/dist/server.js mcp /path/to/docs

Claude Desktop: Settings, Developer, Edit Config, then restart the app:

    { "mcpServers": { "markdown-comments": {
        "command": "node",
        "args": ["/path/to/markdown-comments/dist/server.js", "mcp", "/path/to/docs"] } } }

Then ask: "Handle my open comments."

**Live mode** starts Copilot each time you save a comment. It edits files without asking you first, so keep the folder in git. Stop it with Ctrl+C.

    node /path/to/markdown-comments/dist/server.js watch /path/to/docs -- copilot -p "Handle my open markdown comments" --allow-tool='markdown-comments'

## Zed (optional)

Needs Rust installed through rustup. On Zed's Extensions page, click `Install Dev Extension` and choose this folder. In a markdown file, press `Cmd+.` (`Ctrl+.` on Linux and Windows) and choose "Open in reader". You can also comment from that menu.

## Where comments live

- **Open threads** are in the markdown file, as HTML comments that do not show when the file is rendered.
- **Resolved threads** move to a hidden file beside the document, such as `.plan.md.comments.json`. Commit it to share the history, or add `.*.comments.json` to `.gitignore`.
- If an agent deletes a comment without using the tools, the history keeps it only while the reader is running.
- `<details>` sections show their contents, always open.

## Development

`npm install`, then `npm test`.

## Licence

MIT, see `LICENSE`. The bundled packages in `dist` keep their own licences, listed in `THIRD_PARTY_LICENSES.txt`.
