import { fencedAt } from './draft';
import type { TextEdit } from './text-edit';

/**
 * A list item's start on a line: what opens its blocks (indentation, `>`), its marker (`-`, `*`, `+`, or a number and
 * `.` or `)`), the space after, and a task's `[ ]` or `[x]`.
 */
const ITEM = /^([ \t]*(?:>[ \t]?)*[ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/;

/**
 * A new line typed at the end of a list item carries the list on: the same marker after the same indentation and
 * quotes, a number one up, and a task unticked (`- [ ] `), ready to type. On an item with nothing in it yet the list
 * ends instead: its marker goes, and a blank line follows, for plain text after the list. Undefined, for a plain line break, anywhere else:
 * a selection, a line that isn't a list item, a caret inside the marker, or a line in a code block.
 */
export function continueList(edit: TextEdit): TextEdit | undefined {
	const { text, start, end } = edit;
	if (start !== end) return undefined;
	const from = text.lastIndexOf('\n', start - 1) + 1;
	const lineEnd = text.indexOf('\n', start);
	const line = text.slice(from, lineEnd < 0 ? text.length : lineEnd);
	const item = ITEM.exec(line);
	if (!item || start - from < item[0].length || fencedAt(text, from)) return undefined;
	const [marker, opens, bullet, number, close, space, task] = item;
	if (!line.slice(marker.length).trim()) {
		// Nothing in it: the list ends here. A blank line (in its quote, if it was in one) sets it apart from what comes
		// next, which would otherwise read as more of the last item.
		const quote = opens.replace(/[ \t]+/g, '');
		const ended = `${quote}\n${quote ? `${quote} ` : ''}`;
		const after = from + ended.length;
		return { text: text.slice(0, from) + ended + text.slice(from + line.length), start: after, end: after };
	}
	const next = `${opens}${bullet ?? `${Number(number) + 1}${close}`}${space}${task ? '[ ] ' : ''}`;
	const caret = start + 1 + next.length;
	return { text: `${text.slice(0, start)}\n${next}${text.slice(start)}`, start: caret, end: caret };
}

/**
 * A quote's start on a line: up to three spaces (four make it a code block), then one `>` or more (each with the space
 * after it, if any).
 */
const QUOTE = /^ {0,3}(?:>[ \t]?)+/;

/**
 * The quote the line at `start` opens with (`QUOTE`), its line, and where that starts; undefined for a line that isn't
 * quoted, a caret in among its `>`s, or a line in a code block outside the quote (one inside it is the quote's text).
 */
function quoteAt(text: string, start: number): { from: number; line: string; opens: string } | undefined {
	const from = text.lastIndexOf('\n', start - 1) + 1;
	const lineEnd = text.indexOf('\n', start);
	const line = text.slice(from, lineEnd < 0 ? text.length : lineEnd);
	const opens = QUOTE.exec(line)?.[0];
	if (!opens || start - from < opens.length || fencedAt(text, from, opens.split('>').length - 1)) return undefined;
	return { from, line, opens };
}

/**
 * A new line typed on a quoted line that isn't a list item (`continueList` takes those) carries the quote on: the same
 * `>`s, a space after, ready to type. On a quoted line with nothing in it yet the quote ends instead, one level of it:
 * its last `>` goes, after a blank line (in the outer quote, if any) when the line above has text, which the line typed
 * next would otherwise join. Undefined, for a plain line break, anywhere else: a selection, a line that isn't quoted,
 * a caret in among its `>`s, or a line in a code block outside the quote.
 */
export function continueQuote(edit: TextEdit): TextEdit | undefined {
	const { text, start, end } = edit;
	const quoted = start === end ? quoteAt(text, start) : undefined;
	if (!quoted) return undefined;
	const { from, line, opens } = quoted;
	const quote = opens.trimEnd();
	if (!line.slice(opens.length).trim()) {
		const outer = quote.slice(0, quote.lastIndexOf('>')).trimEnd();
		const kept = outer.trim() ? outer : '';
		const above = from > 0 ? text.slice(text.lastIndexOf('\n', from - 2) + 1, from - 1) : '';
		const apart = above.replace(QUOTE, '').trim() ? `${kept}\n` : '';
		const ended = `${apart}${kept ? `${kept} ` : ''}`;
		const after = from + ended.length;
		// What's after the caret stays, as typing the change keeps it (`typeChange`): on this line, only spaces.
		return { text: text.slice(0, from) + ended + text.slice(start), start: after, end: after };
	}
	const next = `${quote} `;
	const caret = start + 1 + next.length;
	return { text: `${text.slice(0, start)}\n${next}${text.slice(start)}`, start: caret, end: caret };
}

/**
 * A checklist item typed short, at a line's start (under any indentation or quotes): `[]`, `[ ]`, `-[]`, `- []` or
 * `-[ ]`, then a space. Written out as `- [ ] `, the caret after it; the rest of the line stays. Undefined anywhere
 * else, and for `- [ ] ` itself.
 */
const TASK_SHORTHAND = /^([ \t]*(?:>[ \t]?)*[ \t]*)(?:[-*+][ \t]?)?\[ ?\] $/;

export function expandTask(edit: TextEdit): TextEdit | undefined {
	const { text, start, end } = edit;
	if (start !== end || text[start - 1] !== ' ' || text[start - 2] !== ']') return undefined;
	const from = text.lastIndexOf('\n', start - 1) + 1;
	const typed = text.slice(from, start);
	const shorthand = TASK_SHORTHAND.exec(typed);
	if (!shorthand || fencedAt(text, from)) return undefined;
	const written = `${shorthand[1]}- [ ] `;
	if (written === typed) return undefined;
	const caret = from + written.length;
	return { text: text.slice(0, from) + written + text.slice(start), start: caret, end: caret };
}

/**
 * Text pasted at `start` on a quoted line, its own lines quoted too, so all of it stays in the quote: each line after the
 * first is opened as the caret's line is (`> `, `> > `), a blank one with the bare `>`, to keep the quote going past it.
 * The last line is opened whatever it holds, for the rest of the caret's line or what's typed next. Undefined for one
 * line, a caret before or among the quote's `>`s, a line that isn't quoted, or a line in a code block outside the quote.
 */
export function quotePasted(text: string, start: number, pasted: string): string | undefined {
	const lines = pasted.replace(/\r\n?/g, '\n').split('\n');
	if (lines.length < 2) return undefined;
	const quote = quoteAt(text, start)?.opens.trimEnd();
	if (!quote) return undefined;
	const last = lines.length - 1;
	return lines.map((line, at) => (at === 0 ? line : line || at === last ? `${quote} ${line}` : quote)).join('\n');
}
