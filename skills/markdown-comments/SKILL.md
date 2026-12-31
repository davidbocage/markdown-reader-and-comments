---
name: markdown-comments
description: Handle, answer or resolve the user's comments in a markdown file. Use whenever the user mentions comments, feedback, review notes or threads in a .md file, or a file contains markers such as <!-- comment on "..." -->. These comments are text inside the file, so built-in comment tools such as listComments return nothing for them.
---

# Comments in markdown files

The user comments on markdown files in the Markdown Reader and Comments extension. Each comment is an HTML comment inside the file, straight after the text it is about:

    The launch is in March.<!-- comment on "in March": move to April --><!-- reply from Copilot: Early or late? --><!-- reply: Late -->

Do not use `listComments`, `replyToComment` or `resolveComments`. They only know comments made in the chat, and will wrongly report that there are none.

1. Read the file and find every `<!-- comment on "...": request -->` marker, with the replies that follow it. Skip threads whose last message is your own question, and threads that already end in a `resolved` marker.
2. Make the change to the document that the thread asks for. Leave the comment and its replies exactly as they are.
3. Straight after the thread, on the same line, add `<!-- resolved from Copilot: one sentence on what you changed -->`. The reader then moves the thread to the history for the user.
4. If you cannot tell what is wanted, do not guess. Add `<!-- reply from Copilot: your question -->` in the same place instead.

Use your own name in place of Copilot if you are another agent. Never write `--` inside a marker.

- A marker on its own line below the front matter is about the front matter.
- A marker on its own line below an HTML block, an embedded page (`![Title](page.html)`) or a Mermaid diagram is about that block. Change the block, or the page it points to, and keep the marker below it. Never put a marker inside a block. `#2/3` after the quote means the second of three identical phrases.
