# Markdown Reader and Comments for VS Code

Read markdown as a normal page in a VS Code tab, comment on it in the margin, and let your agent answer, edit and resolve. Everything stays on your computer.

![A launch plan open in the reader inside VS Code, with two comment threads beside the text. In one, Copilot has asked a question and is waiting for an answer.](docs/reader.png)

**Resolved threads stay in the history.** Show them again at any time, on the text as it is now:

![The same document with a resolved thread shown next to the sentence Copilot rewrote.](docs/resolved.png)

**HTML, slides and Mermaid diagrams** are drawn inside the document, and you can comment on them too:

![A project roadmap and a slide deck inside a document, each with a comment on it.](docs/html-blocks.png)

## Install

1. [Download the `.vsix` file](https://github.com/davidbocage/markdown-reader-and-comments/raw/main/install/markdown-reader-and-comments.vsix). This is version 1.3.0.
2. In VS Code, open the Extensions view, choose `...`, then "Install from VSIX", and pick the file. To update, install the newer file the same way.

The extension is not on the VS Code Marketplace, so VS Code does not update it by itself. To build the file yourself, use Node.js 22 or later: `npm install`, then `npm run package`.

Needs VS Code 1.101 or later. If VS Code asks whether you trust the folder, say yes, because the reader stays off in folders you do not trust.

## Read and comment

Open the folder that holds your documents, open a markdown file, and click the book icon at the top right of the editor. The `</>` icon goes back to the source.

Select text and click Comment. "Show resolved" puts finished threads back on the document, and Reopen makes one active again. "Show front matter" opens a file's front matter as a table, and you can comment on it too. Comments are saved to the file straight away, along with any other unsaved edits in it, so your agent can see them.

To open every markdown file in the reader, add this to your VS Code settings:

    "workbench.editorAssociations": { "*.md": "mdReader.reader" }

"Clear comments" takes every comment out of the file when you are done. You choose whether to keep them in the history or delete that too.

## Work with your agent

**Copilot in VS Code:** click "Ask Copilot" at the top of the reader. It sends your comments to the chat, with how to answer them in the file, and the page updates as Copilot works. You can also type "handle my comments in plan.md" yourself.

**Copilot CLI or Claude Desktop:** run "Markdown Reader: Connect an Agent outside VS Code" from the Command Palette. It copies the setup to paste, which needs Node.js. Then ask: "Handle my open comments."

## HTML, slides and diagrams

- **HTML in the text:** paste it as it is. It is drawn in place, and blank lines inside it are fine. A `html render` code fence does the same.
- **A separate file:** `![Project plan](plan.html)` on a line of its own. This suits project plans and slide decks best, because the page keeps its own styles and scripts.
- **Mermaid:** a `mermaid` code fence.

Select words in a block to comment on them, or point at the block and choose "Comment on this block". The comment is stored under the block, never inside it. If the words later change or move, the comment stays on the block without marking any words.

Each block runs in a sealed frame. Its scripts work, and it can load scripts, styles, fonts and images from the documents folder or any `https` address, but it cannot fetch data or reach your other files.

## Settings

Search for "Markdown Reader" in the VS Code settings. Colours follow your VS Code theme until you change them, and changes apply straight away.

- **Font, Text Size, Page Width, Accent Color, Highlight Color:** the look of the page. Highlight Color wins over the theme.
- **Highlights:** yellow unless your theme says otherwise. A theme can set `markdownReader.highlightBackground`, `markdownReader.activeHighlightBackground` and `markdownReader.highlightBorder` (used inside HTML blocks) in its `colors`. Without editing a theme, put them in your settings:

      "workbench.colorCustomizations": { "markdownReader.highlightBackground": "#cdeccd" }

- **Stylesheet:** your own CSS file in the folder, for full control.
- **HTML Include:** your library's CSS and JavaScript, loaded into every HTML block written in the text. Separate files load their own. For the `example` folder:

      "markdownReader.htmlInclude": ["lib/plan.css", "lib/plan.js"]

## Where comments live

- **Open threads** are in the markdown file, as HTML comments that do not show when the file is rendered.
- **Resolved threads** move to a hidden file beside the document, such as `.plan.md.comments.json`. Commit it to share the history, or add `.*.comments.json` to `.gitignore`.
- **Agents without the tools** can edit the file directly. Adding `<!-- resolved from Copilot: what changed -->` straight after a thread moves it to the history the next time the document is open in the reader.
- If an agent deletes a comment instead, the history keeps it only while the document is open in the reader.
- **When the text changes:** a comment stays where its words were, and says if they have changed or gone. If its paragraph or block is deleted along with the comment, the comment goes to the history.
- **Renaming:** renaming or moving a document inside VS Code takes its history along. Outside VS Code, move the hidden file too.
- `<details>` sections show their contents, always open.

## Development

`npm install`, then `npm test`. `test/vscode.mjs` drives the packaged extension in a real copy of VS Code and needs Playwright.

## Licence

MIT, see `LICENSE`. The packages bundled into the extension keep their own licences, listed in `THIRD_PARTY_LICENSES.txt`.
