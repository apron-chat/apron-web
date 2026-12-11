import { describe, expect, it } from 'vitest';
import { continueList, continueQuote, expandTask, quotePasted } from './list-continue';

/** The text with `|` for the caret, and the change at it, the same way. */
function enter(marked: string): string | undefined {
	const at = marked.indexOf('|');
	const changed = continueList({ text: marked.replace('|', ''), start: at, end: at });
	return changed && `${changed.text.slice(0, changed.start)}|${changed.text.slice(changed.start)}`;
}

describe('continueList', () => {
	it('starts the next task unticked, whether this one is ticked or not', () => {
		expect(enter('- [ ] Foo|')).toBe('- [ ] Foo\n- [ ] |');
		expect(enter('- [x] Foo|')).toBe('- [x] Foo\n- [ ] |');
		expect(enter('* [X] Foo|')).toBe('* [X] Foo\n* [ ] |');
	});

	it('carries bullets and numbers on, a number one up', () => {
		expect(enter('- Foo|')).toBe('- Foo\n- |');
		expect(enter('9. Foo|')).toBe('9. Foo\n10. |');
		expect(enter('1) [ ] Foo|')).toBe('1) [ ] Foo\n2) [ ] |');
	});

	it('keeps the indentation and quotes it is under', () => {
		expect(enter('- a\n  - [ ] b|')).toBe('- a\n  - [ ] b\n  - [ ] |');
		expect(enter('> - [ ] quoted|')).toBe('> - [ ] quoted\n> - [ ] |');
	});

	it('splits an item at the caret, the rest going to the new one', () => {
		expect(enter('- [ ] Foo| bar')).toBe('- [ ] Foo\n- [ ] | bar');
	});

	it('ends the list on an empty item, with a blank line after it (in its quote), so what follows is not more of it', () => {
		expect(enter('- [ ] Foo\n- [ ] |')).toBe('- [ ] Foo\n\n|');
		expect(enter('- Foo\n- |\nafter')).toBe('- Foo\n\n|\nafter');
		expect(enter('> - [ ] a\n> - [ ] |')).toBe('> - [ ] a\n>\n> |');
		expect(enter('- a\n  - |')).toBe('- a\n\n|');
	});

	it('leaves a list in a code block alone', () => {
		expect(enter('```\n- name: web|')).toBeUndefined();
		expect(enter('```\nx\n```\n- out|')).toBe('```\nx\n```\n- out\n- |');
	});

	it('leaves a plain line break elsewhere', () => {
		expect(enter('Foo|')).toBeUndefined();
		expect(enter('-Foo|')).toBeUndefined();
		expect(enter('- [ |] Foo')).toBeUndefined();
		expect(continueList({ text: '- Foo', start: 2, end: 5 })).toBeUndefined();
	});
});

describe('expandTask', () => {
	const typed = (marked: string): string | undefined => {
		const at = marked.indexOf('|');
		const changed = expandTask({ text: marked.replace('|', ''), start: at, end: at });
		return changed && `${changed.text.slice(0, changed.start)}|${changed.text.slice(changed.start)}`;
	};

	it('writes a checklist item typed short at a line’s start out in full', () => {
		for (const short of ['[] ', '[ ] ', '-[] ', '-[ ] ', '- [] ', '* [] ']) expect(typed(`${short}|`), short).toBe('- [ ] |');
		expect(typed('Plan:\n-[] |')).toBe('Plan:\n- [ ] |');
		expect(typed('  > [] |rest')).toBe('  > - [ ] |rest');
	});

	it('leaves `- [ ] ` itself, a ticked box, and brackets anywhere but a line’s start', () => {
		expect(typed('- [ ] |')).toBeUndefined();
		expect(typed('[x] |')).toBeUndefined();
		expect(typed('see [] |')).toBeUndefined();
		expect(typed('[]|')).toBeUndefined();
		expect(typed('```\n[] |')).toBeUndefined();
	});
});

/** The text with `|` for the caret, and what pasting `pasted` there puts in, quoted. */
function paste(marked: string, pasted: string): string | undefined {
	return quotePasted(marked.replace('|', ''), marked.indexOf('|'), pasted);
}

describe('quotePasted', () => {
	it('quotes every line pasted on a quoted line', () => {
		expect(paste('> |', 'one\ntwo\nthree')).toBe('one\n> two\n> three');
		expect(paste('before\n> said |', 'one\r\ntwo')).toBe('one\n> two');
	});

	it('opens each line as the caret line is: nested, unspaced or indented', () => {
		expect(paste('> > |', 'one\ntwo')).toBe('one\n> > two');
		expect(paste('>>|', 'one\ntwo')).toBe('one\n>> two');
		expect(paste('  > |', 'one\ntwo')).toBe('one\n  > two');
	});

	it('keeps blank lines in the quote with a bare `>`, and opens the last line for what follows', () => {
		expect(paste('> |', 'one\n\ntwo')).toBe('one\n>\n> two');
		expect(paste('> |rest', 'one\n')).toBe('one\n> ');
	});

	it('quotes a quote pasted in a quote one level deeper', () => {
		expect(paste('> |', '> one\n> two')).toBe('> one\n> > two');
	});

	it('leaves one line, a line not quoted, a caret before the `>`, and a code block alone', () => {
		expect(paste('> |', 'one')).toBeUndefined();
		expect(paste('plain |', 'one\ntwo')).toBeUndefined();
		expect(paste('|> quoted', 'one\ntwo')).toBeUndefined();
		expect(paste('```\n> |', 'one\ntwo')).toBeUndefined();
		expect(paste('> |> said', 'one\ntwo')).toBeUndefined();
		expect(paste('    > |', 'one\ntwo'), 'four spaces: a code block').toBeUndefined();
	});

	it('quotes a paste in a code block inside the quote', () => {
		expect(paste('> ```\n> |', 'one\ntwo')).toBe('one\n> two');
		expect(paste('```\n> ```\n> |', 'one\ntwo'), 'in a fence outside the quote').toBeUndefined();
	});
});

/** The text with `|` for the caret, and Enter's change at it (`continueQuote`), the same way. */
function enterQuote(marked: string): string | undefined {
	const at = marked.indexOf('|');
	const changed = continueQuote({ text: marked.replace('|', ''), start: at, end: at });
	return changed && `${changed.text.slice(0, changed.start)}|${changed.text.slice(changed.start)}`;
}

describe('continueQuote', () => {
	it('carries the quote on, nested, unspaced or indented as it is', () => {
		expect(enterQuote('> said|')).toBe('> said\n> |');
		expect(enterQuote('> > said|')).toBe('> > said\n> > |');
		expect(enterQuote('>said|')).toBe('>said\n> |');
		expect(enterQuote('  > said|')).toBe('  > said\n  > |');
	});

	it('splits a line at the caret, the rest going to the new one', () => {
		expect(enterQuote('> one| two')).toBe('> one\n> | two');
	});

	it('ends the quote on an empty line, after a blank line where the line above has text', () => {
		expect(enterQuote('> said\n> |')).toBe('> said\n\n|');
		expect(enterQuote('> said\n>|')).toBe('> said\n\n|');
		expect(enterQuote('> |')).toBe('|');
		expect(enterQuote('> a\n>\n> |')).toBe('> a\n>\n|');
		expect(enterQuote('> said\n> |\n> more')).toBe('> said\n\n|\n> more');
	});

	it('ends one level of a nested quote, in the outer one', () => {
		expect(enterQuote('> > said\n> > |')).toBe('> > said\n>\n> |');
		expect(enterQuote('> > |')).toBe('> |');
	});

	it('leaves a line not quoted, a caret among its `>`s, and a code block alone', () => {
		expect(enterQuote('plain|')).toBeUndefined();
		expect(enterQuote('|> said')).toBeUndefined();
		expect(enterQuote('> |> said')).toBeUndefined();
		expect(enterQuote('```\n> said|')).toBeUndefined();
	});

	it('carries the quote on in a code block inside it', () => {
		expect(enterQuote('> ```\n> code|')).toBe('> ```\n> code\n> |');
	});

	it('keeps what is after the caret on an empty line it ends, as typing the change does', () => {
		expect(enterQuote('> said\n> |  ')).toBe('> said\n\n|  ');
	});
});
