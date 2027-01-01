// The message the "Ask Copilot" button sends. It carries the comments and how to answer them in the file, so it works in any chat, with no tools set up.
import { collectText } from './files.js';

export function askFor(text, file) {
  const open = collectText(text, file).filter(c => !c.done), waiting = open.filter(c => c.waiting), list = waiting.length ? waiting : open;
  const short = s => s.replace(/\s+/g, ' ').replace(/(.{400}).+/, '$1 …');
  const items = list.map((c, i) => `${i + 1}. Line ${c.line}, ${c.on ? `on "${short(c.on).slice(0, 160)}"` : 'on the text just before it'}${c.changed ? ' (those words have changed or gone since)' : ''}${c.occurrence ? ` (${c.occurrence})` : ''}${c.in ? `, in the ${c.in} above it${c.edit ? ` (${c.edit})` : ''}` : ''}: ${short(c.comment)}${c.replies.map(r => `\n   ${r.from === 'user' ? 'My answer' : r.from}: ${short(r.text)}`).join('')}`);
  return `Handle my ${list.length === 1 ? 'open comment' : `${list.length} open comments`} in ${file}. My comments are written inside the file as <!-- comment --> markers. They are not in this chat, so do not look for them with listComments.

${items.join('\n')}

For each one, change the document as asked and leave my comment where it is. Then add this straight after the comment:
<!-- resolved from Copilot: what you changed -->
If something is unclear, add this there instead:
<!-- reply from Copilot: your question -->`;
}
