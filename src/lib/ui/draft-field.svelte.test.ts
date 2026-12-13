// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import type { MentionPerson } from '$lib/protocol/markdown';
import { countWords, DraftField, LOSS_MIN_WORDS, readDraft, SWAP_MIN_WORDS } from './draft-field.svelte';
import { commandCompletion, commandInfo } from './command-autocomplete';
import type { CommandOffer, OfferedCommand } from './command-query';

/** A field for `@` mentions of Alan, whose picker shows only while `shown` says so (its code loads on demand). */
function field(shown: { value: boolean }, options: { newlineOnEnter?: boolean; outsiders?: MentionPerson[]; people?: MentionPerson[]; commands?: () => readonly OfferedCommand[] | undefined; offered?: () => boolean; oncommand?: () => void; onbrowse?: () => void; disabled?: { value: boolean }; pane?: string } = {}) {
	let value = $state('');
	let pane = $state(options.pane);
	let mentions = $state<string[]>([]);
	const submit = vi.fn();
	/** The caller's own keys (`DraftHost.key`): it takes none here. */
	const key = vi.fn((_event: KeyboardEvent) => false);
	let draft!: DraftField;
	const offer: CommandOffer | undefined = options.oncommand ? {
		get ready() { return options.commands?.() !== undefined; },
		complete: (found) => commandCompletion(options.commands?.() ?? [], found),
		describe: (text) => commandInfo(options.commands?.() ?? [], text),
		started: () => options.oncommand?.(),
		browse: () => options.onbrowse?.()
	} : undefined;
	const stop = $effect.root(() => {
		draft = new DraftField({
			get value() { return value; },
			set value(text) { value = text; },
			get mentions() { return mentions; },
			set mentions(ids) { mentions = ids; },
			people: options.people ?? [{ id: 'alan', name: 'Alan Turing' }],
			outsiders: options.outsiders,
			rooms: [],
			get pane() { return pane; },
			get disabled() { return options.disabled?.value ?? false; },
			submit,
			key: (event) => key(event),
			get pickerShown() { return shown.value; },
			newlineOnEnter: options.newlineOnEnter,
			// A field offers commands where it is told what to do as one starts; `offered`, once the offer itself is there.
			get commands() { return options.offered?.() === false ? undefined : offer; }
		}, 'test-suggestions');
	});
	const element = document.createElement('div');
	element.contentEditable = 'true';
	element.tabIndex = 0;
	document.body.append(element);
	draft.element = element;
	flushSync();
	// It reads a query only while it has the keyboard.
	element.focus();
	/** Types `text` at the end, the caret after it. */
	const type = (text: string) => {
		element.append(text);
		const range = document.createRange();
		range.setStart(element, element.childNodes.length);
		document.getSelection()!.removeAllRanges();
		document.getSelection()!.addRange(range);
		draft.input(new InputEvent('input', { bubbles: true }));
		flushSync();
	};
	const enter = () => {
		draft.keydown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
		flushSync();
	};
	/** The browser's own lines, as Chrome writes them into a `contenteditable` (one `<div>` per line after the first), read in. */
	const lines = (html: string) => {
		element.innerHTML = html;
		draft.input(new InputEvent('input', { bubbles: true }));
		flushSync();
	};
	/** The selection, as the draft's positions. */
	const selected = () => {
		const range = document.getSelection()!.getRangeAt(0);
		const at = (node: Node, offset: number) => {
			const before = document.createRange();
			before.setStart(element, 0);
			before.setEnd(node, offset);
			// A chip counts as its `@user_id`, as the draft does.
			const holder = document.createElement('div');
			holder.append(before.cloneContents());
			for (const chip of holder.querySelectorAll<HTMLElement>('[data-user-id]')) chip.textContent = `@${chip.dataset.userId}`;
			return holder.textContent!.length;
		};
		return [at(range.startContainer, range.startOffset), at(range.endContainer, range.endOffset)];
	};
	/** The draft set from outside, as sending it (`''`) or opening another pane's does. */
	const set = (text: string) => {
		value = text;
		flushSync();
	};
	/** Another pane opened, its draft shown, as the page does: both change at once, and the field is reset. */
	const open = (next: string, text: string) => {
		pane = next;
		value = text;
		draft.reset();
		flushSync();
	};
	return { draft, submit, key, type, enter, lines, selected, set, open, element, value: () => value, mentions: () => mentions, done: () => { stop(); element.remove(); } };
}

describe('DraftField', () => {
	it('asks the caller only about keys that type nothing, outside a composition and a picker, before Enter sends', () => {
		const shown = $state({ value: true });
		const f = field(shown);
		const press = (init: KeyboardEventInit) => f.draft.keydown(new KeyboardEvent('keydown', { cancelable: true, ...init }));
		press({ key: 'a' });
		press({ key: 'ArrowUp', isComposing: true });
		expect(f.key).not.toHaveBeenCalled();
		press({ key: 'ArrowUp' });
		expect(f.key).toHaveBeenCalledTimes(1);
		// Taken by the caller, Enter doesn't send.
		f.key.mockReturnValueOnce(true);
		f.enter();
		expect(f.submit).not.toHaveBeenCalled();
		f.enter();
		expect(f.submit).toHaveBeenCalledOnce();
		// A picker open takes its keys first.
		f.key.mockClear();
		f.type('@al');
		press({ key: 'Escape' });
		expect(f.key).not.toHaveBeenCalled();
		f.done();
	});

	it('looks for a query only near an `@`, `#` or `:`, however far along the line, and closes it once past', () => {
		const f = field({ value: true });
		f.type('x'.repeat(80));
		expect(f.draft.pickerOpen).toBe(false);
		f.type(' @al');
		expect(f.draft.pickerOpen).toBe(true);
		// Moving off the query with a key that types nothing reads it again (at `keyup`).
		f.type('\nplain');
		f.draft.keyup(new KeyboardEvent('keyup', { key: 'ArrowLeft' }));
		expect(f.draft.pickerOpen).toBe(false);
		f.done();
	});

	it('sends nothing on the Enter that commits a composition, as Safari sends it after `compositionend`', () => {
		const f = field({ value: true });
		const press = (init: KeyboardEventInit) => {
			const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
			f.draft.keydown(event);
			return event;
		};
		expect(press({ key: 'Enter', isComposing: true }).defaultPrevented).toBe(false);
		// Safari: no longer composing, but the input method's key code.
		expect(press({ key: 'Enter', keyCode: 229 }).defaultPrevented).toBe(false);
		expect(f.submit).not.toHaveBeenCalled();
		// Nor takes a suggestion in the picker.
		f.type('@al');
		expect(press({ key: 'Enter', keyCode: 229 }).defaultPrevented).toBe(false);
		expect(f.mentions()).toEqual([]);
		expect(f.key).not.toHaveBeenCalled();
		f.done();
	});

	it('takes no keys for a picker that isn’t drawn yet: Enter sends, and the field names no picker', () => {
		const shown = $state({ value: false });
		const f = field(shown);
		f.type('hi @al');
		expect(f.draft.pickerOpen).toBe(true);
		expect(f.draft.aria['aria-controls']).toBeUndefined();
		f.enter();
		expect(f.submit).toHaveBeenCalledOnce();
		expect(f.mentions()).toEqual([]);
		f.done();
	});

	it('keeps a blank line typed between lines, as Chrome draws it (`<div><br></div>`)', () => {
		const f = field({ value: false });
		f.lines('one<div>two</div><div><br></div><div>three</div>');
		expect(f.value()).toBe('one\ntwo\n\nthree');
		f.lines('one<div><br></div><div><br></div><div>two</div>');
		expect(f.value()).toBe('one\n\n\ntwo');
		f.lines('<div><br></div><div>one</div>');
		expect(f.value()).toBe('\none');
		// Ending the field, an empty line is where the caret sits: the line break before it, kept once.
		f.lines('one<div><br></div>');
		expect(f.value()).toBe('one\n');
		f.lines('one<div>two</div>');
		expect(f.value()).toBe('one\ntwo');
		f.done();
	});

	it('starts a block’s line only where the text before it hasn’t ended one: a chip ends none, an empty text node changes nothing', () => {
		const f = field({ value: false });
		f.lines('one\n<div>two</div>');
		expect(f.value()).toBe('one\ntwo');
		f.lines('one\n<span data-user-id="alan" contenteditable="false">Alan Turing</span><div>two</div>');
		expect(f.value()).toBe('one\n@alan\ntwo');
		f.element.innerHTML = 'one\n';
		f.element.append(document.createTextNode(''));
		f.element.insertAdjacentHTML('beforeend', '<div>two</div>');
		f.draft.input(new InputEvent('input', { bubbles: true }));
		flushSync();
		expect(f.value()).toBe('one\ntwo');
		f.done();
	});

	it('once the picker is drawn, Enter picks from it rather than sending', () => {
		const shown = $state({ value: false });
		const f = field(shown);
		f.type('hi @al');
		shown.value = true;
		flushSync();
		expect(f.draft.aria['aria-controls']).toBe('test-suggestions');
		f.enter();
		expect(f.submit).not.toHaveBeenCalled();
		expect(f.mentions()).toEqual(['alan']);
		f.done();
	});

	it('with `newlineOnEnter`, Enter starts a line and Ctrl+Enter or ⌘+Enter sends', () => {
		const f = field({ value: true }, { newlineOnEnter: true });
		document.execCommand = vi.fn(() => true);
		f.type('one');
		f.enter();
		expect(f.submit).not.toHaveBeenCalled();
		expect(document.execCommand).toHaveBeenCalledWith('insertText', false, '\n');
		f.draft.keydown(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true }));
		f.draft.keydown(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, cancelable: true }));
		expect(f.submit).toHaveBeenCalledTimes(2);
		// @ts-expect-error: jsdom has no editing commands; put it back as it was.
		delete document.execCommand;
		f.done();
	});

	it('carries a list on to a new line: a task unticked, ready to type', () => {
		const f = field({ value: true }, { newlineOnEnter: true });
		document.execCommand = vi.fn(() => true);
		f.type('- [x] Foo');
		f.enter();
		// Typed as the browser types, so its Undo takes it back (jsdom has no editing commands to do it).
		expect(document.execCommand).toHaveBeenCalledWith('insertText', false, '\n- [ ] ');
		// @ts-expect-error: jsdom has no editing commands; put it back as it was.
		delete document.execCommand;
		f.done();
	});

	it('quotes every line pasted on a quoted line, typed in as one change that is still a paste', () => {
		const f = field({ value: true });
		/** Whether the change typed in was still read as a paste (`commit`'s loss check), as the browser's own insert announces itself. */
		let stillPasting: boolean | undefined;
		document.execCommand = vi.fn(() => {
			f.draft.beforeinput(new InputEvent('beforeinput', { inputType: 'insertText' }));
			stillPasting = (f.draft as unknown as { pasting: boolean }).pasting;
			return true;
		});
		/** A paste of `text`, as the browser announces it before putting it in. */
		const paste = (text: string) => {
			const event = new InputEvent('beforeinput', { inputType: 'insertFromPaste', cancelable: true });
			Object.defineProperty(event, 'dataTransfer', { value: { getData: (type: string) => (type === 'text/plain' ? text : '') } });
			f.draft.beforeinput(event);
			return event.defaultPrevented;
		};
		f.type('> ');
		expect(paste('one\ntwo'), 'taken over').toBe(true);
		expect(document.execCommand).toHaveBeenCalledWith('insertText', false, 'one\n> two');
		expect(stillPasting, 'its own insert is still the paste').toBe(true);
		vi.mocked(document.execCommand).mockClear();
		expect(paste('one'), 'one line: the browser pastes it').toBe(false);
		f.set('plain ');
		f.type('');
		expect(paste('one\ntwo'), 'not in a quote').toBe(false);
		expect(document.execCommand).not.toHaveBeenCalled();
		// @ts-expect-error: jsdom has no editing commands; put it back as it was.
		delete document.execCommand;
		f.done();
	});

	it('writes a checklist item typed short (`-[] `) out in full as its space is typed', () => {
		const f = field({ value: true });
		document.execCommand = vi.fn(() => true);
		f.type('-[] ');
		f.draft.input(new InputEvent('input', { data: ' ', inputType: 'insertText' }));
		// What differs from the shorthand is selected and typed over: `[] ` becomes ` [ ] ` after the `-`.
		expect(document.execCommand).toHaveBeenCalledWith('insertText', false, ' [ ] ');
		expect(document.getSelection()!.toString()).toBe('[] ');
		// @ts-expect-error: jsdom has no editing commands; put it back as it was.
		delete document.execCommand;
		f.done();
	});

	it('draws a checklist item as its checkbox, ticks it on a click, and copies it as its Markdown', () => {
		const f = field({ value: true });
		f.type('Plan:\n- [ ] Ship');
		const box = () => f.element.querySelector<HTMLElement>('[data-task]')!;
		expect(box().getAttribute('aria-label')).toBe('Checklist item');
		// Its ring, in the span a rendered check comes in.
		expect(box().classList.contains('ap-task-box')).toBe(true);
		const ring = box().querySelector('.ap-task-chip')!;
		expect(ring).not.toBeNull();
		// A click on the ring itself ticks it.
		const click = new MouseEvent('click', { cancelable: true });
		Object.defineProperty(click, 'target', { value: ring });
		f.draft.click(click);
		expect(f.value()).toBe('Plan:\n- [x] Ship');
		expect(box().getAttribute('aria-label')).toBe('Checklist item, done');
		// Copying it all gives its Markdown.
		const range = document.createRange();
		range.selectNodeContents(f.element);
		document.getSelection()!.removeAllRanges();
		document.getSelection()!.addRange(range);
		const data = new Map<string, string>();
		const copy = Object.assign(new Event('copy', { cancelable: true }), { clipboardData: { setData: (type: string, text: string) => data.set(type, text) } }) as unknown as ClipboardEvent;
		f.draft.copy(copy);
		expect(copy.defaultPrevented).toBe(true);
		expect(data.get('text/plain')).toBe('Plan:\n- [x] Ship');
		f.done();
	});

	it('applies a formatting change around the selection, keeping chips, and selects what it returns', () => {
		const f = field({ value: true });
		f.type('ask @alan \nthen go');
		expect(f.element.querySelector('[data-user-id="alan"]')).not.toBeNull();
		// Select from inside the first line to inside the second, as a reader would drag.
		const text = f.element.childNodes;
		document.getSelection()!.setBaseAndExtent(text[0], 1, text[text.length - 1], 3);
		const applied = f.draft.apply((edit) => {
			expect(edit).toEqual({ text: 'ask @alan \nthen go', start: 1, end: 12 });
			return { text: '> ask @alan \n> then go', start: 0, end: 22 };
		});
		flushSync();
		expect(applied).toBe(true);
		expect(f.value()).toBe('> ask @alan \n> then go');
		expect(f.element.querySelector('[data-user-id="alan"]')).not.toBeNull();
		expect(f.selected()).toEqual([0, 22]);
		// A change with nothing to do changes nothing.
		expect(f.draft.apply(() => undefined)).toBe(false);
		f.done();
	});

	it('applies a change to the selection the field had when it lost focus, as from a toolbar reached with Tab', () => {
		const f = field({ value: true });
		f.type('bold me');
		document.getSelection()!.setBaseAndExtent(f.element.firstChild!, 0, f.element.firstChild!, 4);
		f.draft.blur();
		document.getSelection()!.removeAllRanges();
		f.draft.apply((edit) => ({ text: `**${edit.text.slice(edit.start, edit.end)}**${edit.text.slice(edit.end)}`, start: 2, end: 6 }));
		flushSync();
		expect(f.value()).toBe('**bold** me');
		expect(f.selected()).toEqual([2, 6]);
		f.done();
	});

	it('puts a mention from outside the field after a selection it had as it lost focus, never over it, a space before it', () => {
		const long = 'A reply long enough to matter. '.repeat(10).trim();
		const f = field({ value: true });
		f.type(long);
		// Everything selected, then something else clicked: the field loses focus, and the selection no longer shows.
		document.getSelection()!.selectAllChildren(f.element);
		f.draft.blur();
		document.getSelection()!.removeAllRanges();
		f.draft.mention('alan');
		flushSync();
		expect(f.value()).toBe(`${long} @alan `);
		expect(f.mentions()).toEqual(['alan']);
		expect(f.draft.loss).toBeUndefined();
		f.done();
	});

	it('puts an emoji from outside the field after a selection it had as it lost focus, never over it', () => {
		const f = field({ value: true });
		f.type('keep all of this');
		document.getSelection()!.setBaseAndExtent(f.element.firstChild!, 0, f.element.firstChild!, 4);
		f.draft.blur();
		f.draft.insert('🎉');
		flushSync();
		expect(f.value()).toBe('keep🎉 all of this');
		f.done();
	});

	it('keeps the draft as it was when one change takes a lot out, which Restore puts back, chips and all, the caret where it was', () => {
		const head = 'Dear @alan ';
		const body = 'word '.repeat(LOSS_MIN_WORDS + 3).trim();
		const f = field({ value: true });
		f.type(`${head}${body} the end`);
		expect(f.element.querySelector('[data-user-id="alan"]')).not.toBeNull();
		// Fewer words than that keep nothing, however many characters.
		f.lines(f.element.innerHTML.replace(' the end', ''));
		f.lines(f.element.innerHTML.replace('word word ', ''));
		expect(f.draft.loss).toBeUndefined();
		const kept = f.value();
		// The rest of the body selected and typed over: what's taken out is kept, and stays kept as typing goes on.
		// One word typed in place of the rest, which takes out one more than the cutoff: the bar names all it took.
		const rest = 'word '.repeat(LOSS_MIN_WORDS + 1).trim();
		f.lines(f.element.innerHTML.replace(rest, 'y'));
		expect(f.value()).toBe(`${head}y`);
		expect(f.draft.loss).toMatchObject({ words: LOSS_MIN_WORDS + 1 });
		f.type(' and a good deal more typed after it, which goes on and on');
		expect(f.draft.loss).toBeDefined();
		f.draft.restore();
		flushSync();
		expect(f.value()).toBe(kept);
		expect(f.mentions()).toEqual(['alan']);
		expect(f.element.querySelector('[data-user-id="alan"]')).not.toBeNull();
		expect(f.selected()).toEqual([kept.length, kept.length]);
		f.done();
	});

	it('offers back, in the same words, the draft a restore replaced, so the two swap; a stray key typed over it all, it doesn’t', () => {
		const long = 'word '.repeat(LOSS_MIN_WORDS + 5).trim();
		const f = field({ value: true });
		f.type(long);
		f.lines('oops typed over it');
		expect(f.draft.loss).toMatchObject({ words: LOSS_MIN_WORDS + 5 });
		f.draft.restore();
		flushSync();
		expect(f.value()).toBe(long);
		expect(f.draft.loss).toMatchObject({ words: 4 });
		f.draft.restore();
		flushSync();
		expect(f.value()).toBe('oops typed over it');
		expect(f.draft.loss).toMatchObject({ words: LOSS_MIN_WORDS + 5 });
		f.draft.restore();
		flushSync();
		expect(f.value()).toBe(long);

		// Fewer than SWAP_MIN_WORDS typed over it: restored, nothing to offer back.
		f.lines('k'.concat(' k'.repeat(SWAP_MIN_WORDS - 2)));
		f.draft.restore();
		flushSync();
		expect(f.value()).toBe(long);
		expect(f.draft.loss).toBeUndefined();
		f.done();
	});

	it('lets the kept draft go as ✕ or Escape is pressed, or as the draft is sent', () => {
		const f = field({ value: true });
		const lose = () => {
			f.type('word '.repeat(LOSS_MIN_WORDS + 1));
			f.lines('a');
			expect(f.draft.loss).toBeDefined();
		};
		lose();
		f.draft.forgetLoss();
		flushSync();
		expect(f.draft.loss).toBeUndefined();

		// Escape takes it first, before the caller's own Escape; the next one is the caller's.
		f.set('');
		lose();
		const escape = () => new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
		const first = escape();
		f.draft.keydown(first);
		flushSync();
		expect(first.defaultPrevented).toBe(true);
		expect(f.draft.loss).toBeUndefined();
		expect(f.key).not.toHaveBeenCalled();
		f.draft.keydown(escape());
		expect(f.key).toHaveBeenCalledTimes(1);

		f.set('');
		lose();
		f.set('');
		expect(f.draft.loss, 'sent').toBeUndefined();
		f.done();
	});

	it('keeps each pane’s kept draft with it as the field goes from pane to pane, and lets it go as it is sent', () => {
		const long = 'word '.repeat(LOSS_MIN_WORDS + 5).trim();
		const f = field({ value: true }, { pane: 'a' });
		f.type(long);
		f.lines('');
		expect(f.draft.loss).toMatchObject({ words: LOSS_MIN_WORDS + 5 });
		// A pane whose draft reads the same (empty): its own, with nothing kept.
		f.open('b', '');
		expect(f.draft.loss).toBeUndefined();
		f.open('c', 'a draft of its own');
		expect(f.draft.loss).toBeUndefined();
		f.open('a', '');
		expect(f.draft.loss).toMatchObject({ words: LOSS_MIN_WORDS + 5 });
		f.draft.restore();
		flushSync();
		expect(f.value()).toBe(long);
		// Typed over again, then sent, in its own pane: nothing left to restore, there or on coming back.
		f.lines('k');
		expect(f.draft.loss).toBeDefined();
		f.set('');
		expect(f.draft.loss).toBeUndefined();
		f.open('b', '');
		f.open('a', '');
		expect(f.draft.loss).toBeUndefined();
		f.done();
	});

	it('puts the caret back after what was taken out beside a chip, counting the chip as its `@user_id`', () => {
		const body = ' word'.repeat(LOSS_MIN_WORDS + 2);
		const f = field({ value: true });
		f.lines(`Hi<span data-user-id="alan">Alan</span>${body} end`);
		f.lines(`Hi<span data-user-id="alan">Alan</span> end`);
		expect(f.draft.loss).toBeDefined();
		f.draft.restore();
		flushSync();
		// Just before ` end`: the space either side of what was taken out stays, and the chip counts as its `@user_id`.
		const at = 'Hi@alan'.length + body.length + 1;
		expect(f.selected()).toEqual([at, at]);
		f.done();
	});

	it('lets the kept draft go as the draft comes back to it another way, as the browser’s own undo brings it', () => {
		const f = field({ value: true });
		const html = `${'word '.repeat(LOSS_MIN_WORDS + 2)}end`;
		f.lines(html);
		f.lines('k');
		expect(f.draft.loss).toBeDefined();
		f.lines(html);
		expect(f.draft.loss).toBeUndefined();
		f.done();
	});

	it('measures a composition from the draft as it began, at its end: kana turned to kanji keep nothing, a word typed over everything does', () => {
		const f = field({ value: true });
		const compose = (text: string) => {
			f.element.textContent = text;
			f.draft.input(new InputEvent('input', { bubbles: true, isComposing: true }));
			flushSync();
		};
		const end = () => {
			f.draft.compositionend();
			flushSync();
		};
		f.type('Hello ');
		compose('Hello わたしはだいがくでけいざいがくをべんきょうしています');
		compose('Hello 私は大学で経済学を勉強しています');
		expect(f.draft.loss).toBeUndefined();
		end();
		expect(f.draft.loss).toBeUndefined();

		// A phone keyboard's word, typed over a draft all selected: kept as the word ends.
		const long = 'word '.repeat(LOSS_MIN_WORDS + 2).trim();
		f.set(long);
		compose('k');
		compose('ke');
		expect(f.draft.loss, 'not while composing').toBeUndefined();
		end();
		expect(f.draft.loss).toMatchObject({ words: LOSS_MIN_WORDS + 2 });
		f.draft.restore();
		flushSync();
		expect(f.value()).toBe(long);
		f.done();
	});

	it('keeps nothing for a formatting change, which the same format takes back, nor for words typed in place of as many', () => {
		const code = 'const total = items.reduce((sum, item) => sum + item.price, 0);';
		const f = field({ value: true });
		f.type(`\`\`\`\n${code}\n\`\`\``);
		f.draft.apply((edit) => ({ text: code, start: 0, end: code.length }));
		flushSync();
		expect(f.value()).toBe(code);
		expect(f.draft.loss).toBeUndefined();

		// Typed over: what counts is the words taken out less those put in.
		const ten = 'one two three four five six seven eight nine ten';
		f.set(ten);
		f.lines('uno dos tres');
		expect(f.draft.loss, '10 out, 3 in').toBeUndefined();
		f.lines(ten);
		f.lines('uno');
		expect(f.draft.loss, 'the cutoff on the 9 net, the bar naming the 10 taken out').toMatchObject({ words: 10 });
		f.done();
	});

	it('keeps the draft a paste or a drop replaces, though what comes in is longer, and lets a typed change go by the net', () => {
		const ten = 'one two three four five six seven eight nine ten';
		const longer = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu';
		const f = field({ value: true });
		for (const inputType of ['insertFromPaste', 'insertFromDrop']) {
			f.set(ten);
			f.draft.beforeinput(new InputEvent('beforeinput', { inputType }));
			f.lines(longer);
			expect(f.draft.loss, `${inputType}: 10 out, 12 in`).toMatchObject({ words: 10, text: ten });
			f.draft.restore();
			flushSync();
			expect(f.value()).toBe(ten);
			f.draft.forgetLoss();
		}

		// The same change typed (an input method's, say) is net of what it put in; the paste before it doesn't carry over.
		f.set(ten);
		f.draft.beforeinput(new InputEvent('beforeinput', { inputType: 'insertText' }));
		f.lines(longer);
		expect(f.draft.loss).toBeUndefined();
		f.set(ten);
		f.draft.beforeinput(new InputEvent('beforeinput', { inputType: 'insertFromPaste' }));
		f.lines(`${ten} and more`);
		expect(f.draft.loss, 'a paste that adds to the draft takes nothing out').toBeUndefined();
		f.lines(longer);
		expect(f.draft.loss, 'the paste was the change before this one').toBeUndefined();

		// A longer paste undone (the browser's own undo shortens the draft back to what's kept): nothing left to restore.
		f.set(ten);
		f.draft.beforeinput(new InputEvent('beforeinput', { inputType: 'insertFromPaste' }));
		f.lines(longer);
		expect(f.draft.loss).toMatchObject({ text: ten });
		f.draft.beforeinput(new InputEvent('beforeinput', { inputType: 'historyUndo' }));
		f.lines(ten);
		expect(f.draft.loss, 'undone').toBeUndefined();

		// A paste that changes nothing leaves no mark on the change after it.
		f.set(ten);
		f.draft.beforeinput(new InputEvent('beforeinput', { inputType: 'insertFromPaste' }));
		f.lines(ten);
		f.lines(longer);
		expect(f.draft.loss, 'typed, net of what it put in').toBeUndefined();
		f.done();
	});

	it('counts words as the language splits them, one written without spaces too', () => {
		expect(countWords('hello, world: two words')).toBe(4);
		expect(countWords('今日は良い天気です')).toBeGreaterThan(1);
	});

	it('offers people who aren’t here after those who are, and only once something is typed', () => {
		const outsiders: MentionPerson[] = [{ id: 'ada', name: 'Ada Outside', outside: true }, { id: 'grace', name: 'Grace', outside: true }];
		const { draft, type, done } = field({ value: true }, { outsiders });
		type('@');
		expect(draft.matches.map((match) => ('id' in match ? match.id : match.role))).toEqual(['alan']);
		type('a');
		expect(draft.matches.map((match) => ('id' in match ? match.id : match.role))).toEqual(['alan', 'ada']);
		done();
	});

	it('offers a role held only outside after everyone and everything here, in what room is left', () => {
		const people: MentionPerson[] = Array.from({ length: 9 }, (_, n) => ({ id: `a${n}`, name: `Ann ${n}` }));
		const outsiders: MentionPerson[] = [{ id: 'ada', name: 'Ada', roles: ['admin'], outside: true }];
		const { draft, type, done } = field({ value: true }, { people, outsiders });
		type('@a');
		const ids = draft.matches.map((match) => ('id' in match ? match.id : `&${match.role}`));
		// Eight places, all for the people here: neither Ada nor her role takes one from them.
		expect(ids).toEqual(people.slice(0, 8).map((person) => person.id));
		done();
	});
});

describe('DraftField: commands', () => {
	const COMMANDS: OfferedCommand[] = [
		{ name: 'emoji add', description: 'Add a custom emoji', hint: ':name:' },
		{ name: 'emoji remove', description: 'Remove a custom emoji', hint: ':name:' },
		{ name: 'help', description: 'List the commands that you can use' },
		{ name: 'nick', description: 'Change your display name', hint: '<name>', own: true }
	];
	const tab = (f: ReturnType<typeof field>) => {
		f.draft.keydown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
		flushSync();
	};
	/** The commands listed, without the Browse all commands row that ends every list. */
	const listed = (f: ReturnType<typeof field>) => (f.draft.commandPickerOpen ? f.draft.commandMatches.filter((match) => !match.browse).map((match) => match.name) : undefined);

	it('offers the first word of each command, puts in `/name ` as one is picked, and then its forms', () => {
		const oncommand = vi.fn();
		const f = field({ value: true }, { commands: () => COMMANDS, oncommand });
		f.type('/');
		expect(oncommand).toHaveBeenCalledOnce();
		expect(listed(f)).toEqual(['emoji', 'help', 'nick']);
		f.type('em');
		expect(listed(f)).toEqual(['emoji']);
		tab(f);
		expect(f.value()).toBe('/emoji ');
		expect(listed(f)).toEqual(['emoji add', 'emoji remove']);
		f.type('r');
		f.enter();
		expect(f.value()).toBe('/emoji remove ');
		// Named in full, its arguments next: its entry alone shows, which takes no keys.
		expect(f.draft.commandInfo?.name).toBe('emoji remove');
		expect(f.draft.commandMatches).toEqual([]);
		expect(f.submit).not.toHaveBeenCalled();
		// Once a command is started, it isn't asked for again while it is typed.
		expect(oncommand).toHaveBeenCalledOnce();
		f.done();
	});

	it('leaves Enter to send a command named in full, or with nothing typed of the word', () => {
		const f = field({ value: true }, { commands: () => COMMANDS, oncommand: () => {} });
		f.type('/help');
		expect(listed(f)).toEqual(['help']);
		f.enter();
		expect(f.submit).toHaveBeenCalledOnce();
		f.done();
		const g = field({ value: true }, { commands: () => COMMANDS, oncommand: () => {} });
		g.type('/he');
		g.enter();
		expect(g.value()).toBe('/help ');
		expect(g.submit).not.toHaveBeenCalled();
		g.enter();
		expect(g.submit).toHaveBeenCalledOnce();
		g.done();
	});

	it('waits for the commands before it shows any, and offers none where commands aren’t (the message editor)', () => {
		let commands = $state<readonly OfferedCommand[] | undefined>();
		const oncommand = vi.fn();
		const f = field({ value: true }, { commands: () => commands, oncommand });
		f.type('/ni');
		expect(oncommand).toHaveBeenCalledOnce();
		expect(f.draft.commandPickerOpen).toBe(false);
		commands = COMMANDS;
		flushSync();
		expect(listed(f)).toEqual(['nick']);
		f.done();
		const editor = field({ value: true }, { commands: () => COMMANDS });
		editor.type('/ni');
		expect(editor.draft.commandPickerOpen).toBe(false);
		editor.done();
	});

	it('ends with Browse all commands where offered, which Enter takes, leaving the draft as it is', () => {
		const onbrowse = vi.fn();
		const f = field({ value: true }, { commands: () => COMMANDS, oncommand: () => {}, onbrowse });
		f.type('/emoji r');
		expect(listed(f)).toEqual(['emoji remove']);
		expect(f.draft.commandMatches.at(-1)?.browse).toBe(true);
		f.draft.keydown(new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }));
		flushSync();
		f.enter();
		expect(onbrowse).toHaveBeenCalledOnce();
		expect(f.submit).not.toHaveBeenCalled();
		expect(f.draft.commandPickerOpen).toBe(false);
		expect(f.value()).toBe('/emoji r');
		// A command used from there: `/name ` in place of what was typed of the command, its forms next.
		f.draft.putCommand('emoji');
		expect(f.value()).toBe('/emoji ');
		expect(listed(f)).toEqual(['emoji add', 'emoji remove']);
		f.done();
		// Nothing typed that matches: the row is all there is, and Enter sends what was typed, as a command no one lists.
		const g = field({ value: true }, { commands: () => COMMANDS, oncommand: () => {}, onbrowse });
		g.type('/zap');
		expect(listed(g)).toEqual([]);
		expect(g.draft.commandMatches).toHaveLength(1);
		g.enter();
		expect(g.submit).toHaveBeenCalledOnce();
		expect(onbrowse).toHaveBeenCalledOnce();
		// Used with no Browse first: the draft's first word, a command's, goes; text that's no command stays after it.
		g.draft.putCommand('help');
		expect(g.value()).toBe('/help ');
		g.lines('hello there');
		g.draft.putCommand('nick');
		expect(g.value()).toBe('/nick hello there');
		g.done();
	});

	it('keeps the entry of the command named shown while its arguments are typed, which Enter sends and Escape puts away', () => {
		const f = field({ value: true }, { commands: () => COMMANDS, oncommand: () => {} });
		f.type('/nick');
		expect(listed(f)).toEqual(['nick']);
		f.type(' Ada');
		expect(f.draft.commandInfo).toEqual({ name: 'nick', hint: '<name>', description: 'Change your display name' });
		// No list: the card alone.
		expect(f.draft.commandPickerOpen).toBe(false);
		// Tab and the arrows are the field's; Enter sends.
		const tab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
		f.draft.keydown(tab);
		expect(tab.defaultPrevented).toBe(false);
		f.type(' Lovelace');
		expect(f.draft.commandInfo?.name).toBe('nick');
		f.enter();
		expect(f.submit).toHaveBeenCalledOnce();
		// Escape puts it away for that name, however the arguments go on.
		f.draft.keydown(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
		flushSync();
		expect(f.draft.commandInfo).toBeUndefined();
		f.type(' more');
		expect(f.draft.commandInfo).toBeUndefined();
		f.done();
		// A name that names nothing: the list says so while it is typed, and nothing shows past it.
		const g = field({ value: true }, { commands: () => COMMANDS, oncommand: () => {} });
		g.type('/nope');
		expect(listed(g)).toEqual([]);
		expect(g.draft.commandPickerOpen).toBe(true);
		g.type(' arg');
		expect(g.draft.commandPickerOpen).toBe(false);
		expect(g.draft.commandInfo).toBeUndefined();
		g.done();
	});

	it('lists the commands anew as they change, for the same command typed, and names them anew in its entry', () => {
		let commands = $state<readonly OfferedCommand[]>([{ name: 'help', description: 'Help' }]);
		const f = field({ value: true }, { commands: () => commands, oncommand: () => {} });
		f.type('/he');
		expect(listed(f)).toEqual(['help']);
		commands = [{ name: 'help', description: 'Help' }, { name: 'hello', description: 'Say hello' }];
		flushSync();
		expect(listed(f)).toEqual(['help', 'hello']);
		f.type('llo there');
		expect(f.draft.commandInfo?.description).toBe('Say hello');
		commands = [{ name: 'hello', description: 'Wave' }];
		flushSync();
		expect(f.draft.commandInfo?.description).toBe('Wave');
		f.done();
	});

	it('puts the highlight back on the best match as what’s typed changes, so Enter takes it and sends nothing half typed', () => {
		const commands: OfferedCommand[] = [{ name: 'kick', description: 'Kick' }, { name: 'kill', description: 'Kill' }];
		const onbrowse = vi.fn();
		const f = field({ value: true }, { commands: () => commands, oncommand: () => {}, onbrowse });
		f.type('/ki');
		expect(listed(f)).toEqual(['kick', 'kill']);
		// Up to Browse all commands, then a letter more: the list narrows, and the highlight is on `kick` again.
		f.draft.keydown(new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }));
		flushSync();
		expect(f.draft.activeIndex).toBe(2);
		f.type('c');
		expect(listed(f)).toEqual(['kick']);
		expect(f.draft.activeIndex).toBe(0);
		f.enter();
		expect(f.submit).not.toHaveBeenCalled();
		expect(onbrowse).not.toHaveBeenCalled();
		expect(f.value()).toBe('/kick ');
		f.done();
	});

	it('shows the card as the commands arrive while a command’s arguments are typed, and opens the @ picker in them before and after', () => {
		let commands = $state<readonly OfferedCommand[] | undefined>(undefined);
		const f = field({ value: true }, { commands: () => commands, oncommand: () => {} });
		f.type('/nick Ada');
		expect(f.draft.commandInfo).toBeUndefined();
		commands = COMMANDS;
		flushSync();
		expect(f.draft.commandInfo?.name).toBe('nick');
		f.done();
		// A mention in the arguments: its picker opens while the commands are on their way, and stays as they arrive.
		commands = undefined;
		const g = field({ value: true }, { commands: () => commands, oncommand: () => {} });
		g.type('/nick @Al');
		expect(g.draft.pickerOpen).toBe(true);
		commands = COMMANDS;
		flushSync();
		expect(g.draft.pickerOpen).toBe(true);
		expect(g.draft.matches.map((match) => ('id' in match ? match.id : ''))).toEqual(['alan']);
		g.done();
		// And with them known.
		const h = field({ value: true }, { commands: () => COMMANDS, oncommand: () => {} });
		h.type('/nick @Al');
		expect(h.draft.pickerOpen).toBe(true);
		h.done();
	});

	it('asks for the commands and lists them as their offer arrives, for a command typed before it was there', () => {
		// The offer comes with the commands' code, which loads on demand: `/` typed before it isn't a command yet, and
		// nothing asks for the commands (`started`) until it is read as one.
		let offered = $state(false);
		let commands = $state<readonly OfferedCommand[] | undefined>(undefined);
		const started = vi.fn();
		const f = field({ value: true }, { commands: () => commands, offered: () => offered, oncommand: started });
		f.type('/');
		expect(started).not.toHaveBeenCalled();
		offered = true;
		flushSync();
		expect(started).toHaveBeenCalledOnce();
		expect(f.draft.commandPickerOpen).toBe(false);
		commands = COMMANDS;
		flushSync();
		expect(f.draft.commandPickerOpen).toBe(true);
		expect(f.draft.commandMatches.at(-1)?.browse).toBe(true);
		f.done();
		// An offer that comes with them known lists them at once.
		offered = false;
		const g = field({ value: true }, { commands: () => COMMANDS, offered: () => offered, oncommand: () => {} });
		g.type('/');
		offered = true;
		flushSync();
		expect(g.draft.commandPickerOpen).toBe(true);
		g.done();
		// Its arguments typed before it came: asked for all the same, and its card shows as they arrive.
		offered = false;
		commands = undefined;
		started.mockClear();
		const k = field({ value: true }, { commands: () => commands, offered: () => offered, oncommand: started });
		k.type('/nick Ada');
		offered = true;
		flushSync();
		expect(started).toHaveBeenCalledOnce();
		commands = COMMANDS;
		flushSync();
		expect(k.draft.commandInfo?.name).toBe('nick');
		k.done();
		// And a command pasted whole, the offer there already.
		started.mockClear();
		const p = field({ value: true }, { commands: () => undefined, oncommand: started });
		p.type('/nick Ada');
		expect(started).toHaveBeenCalledOnce();
		p.type('!');
		expect(started).toHaveBeenCalledOnce();
		p.done();
		// Nor is a draft that isn't one read as one.
		started.mockClear();
		offered = false;
		const h = field({ value: true }, { commands: () => COMMANDS, offered: () => offered, oncommand: started });
		h.type('hello /');
		offered = true;
		flushSync();
		expect(h.draft.commandPickerOpen).toBe(false);
		expect(started).not.toHaveBeenCalled();
		h.done();
	});

	it('lists a command’s forms as the commands arrive, once a later word is typed', () => {
		let commands = $state<readonly OfferedCommand[] | undefined>(undefined);
		const f = field({ value: true }, { commands: () => commands, oncommand: () => {} });
		f.type('/emoji r');
		expect(f.draft.commandPickerOpen).toBe(false);
		commands = COMMANDS;
		flushSync();
		expect(listed(f)).toEqual(['emoji remove']);
		f.done();
	});
});

describe('readDraft', () => {
	/** A field holding `html`, in the document, so a selection can be in it. */
	function holder(html: string): HTMLDivElement {
		const root = document.createElement('div');
		root.contentEditable = 'true';
		root.innerHTML = html;
		document.body.append(root);
		return root;
	}
	/** The node at `path` (child indexes from `root`), as Chromium's selection named it. */
	const at = (root: Node, path: number[]) => path.reduce<Node>((node, index) => node.childNodes[index], root);
	const select = (focus: [Node, number], anchor: [Node, number] = focus) => document.getSelection()!.setBaseAndExtent(anchor[0], anchor[1], focus[0], focus[1]);

	it('reads the field as Chromium leaves it after each kind of edit, the caret where it put it', () => {
		// Each `innerHTML` and selection as Chromium left them in the composer (`contenteditable="plaintext-only"`).
		const cases: Array<{ html: string; focus: number[]; offset: number; text: string; caret: number }> = [
			// Shift+Enter twice between three lines.
			{ html: 'one<div>two</div><div>three</div>', focus: [2, 0], offset: 5, text: 'one\ntwo\nthree', caret: 13 },
			// A blank line typed between two.
			{ html: 'one<div><br></div><div>three</div>', focus: [2, 0], offset: 5, text: 'one\n\nthree', caret: 10 },
			// A new line at the end, then another: the caret on the last, empty one.
			{ html: 'one<div><br></div>', focus: [1], offset: 0, text: 'one\n', caret: 4 },
			{ html: 'one<div><br></div><div><br></div>', focus: [2], offset: 0, text: 'one\n\n', caret: 5 },
			// Shift+Enter in the middle of a line.
			{ html: 'one <div>two</div>', focus: [1, 0], offset: 0, text: 'one \ntwo', caret: 5 },
			// Backspace at a line's start joins it to the one above.
			{ html: 'onetwo', focus: [0], offset: 3, text: 'onetwo', caret: 3 },
			// Lines put in at once by `insertText`, a blank one among them.
			{ html: 'x<div>y</div><div><br></div><div>z</div>', focus: [3, 0], offset: 1, text: 'x\ny\n\nz', caret: 6 },
			// Lines pasted (Ctrl+V), a blank one among them: one text node, its line breaks in it; into a line's block, the same.
			{ html: 'start a\nb\n\nc end', focus: [0], offset: 16, text: 'start a\nb\n\nc end', caret: 16 },
			{ html: 'one<div>twox\ny</div>', focus: [1, 0], offset: 6, text: 'one\ntwox\ny', caret: 10 },
			// Ctrl+Z taking the last line back: the caret after the field's last child.
			{ html: 'one<div>two</div>', focus: [], offset: 2, text: 'one\ntwo', caret: 7 },
			// A letter typed at the top of a draft of lines.
			{ html: 'Xone<div>two</div>', focus: [0], offset: 1, text: 'Xone\ntwo', caret: 1 },
			// A break with a block after it: that break ends the line, and the block doesn't start another.
			{ html: 'a<br><div>c</div>', focus: [2, 0], offset: 1, text: 'a\nc', caret: 3 }
		];
		for (const { html, focus, offset, text, caret } of cases) {
			const root = holder(html);
			select([at(root, focus), offset]);
			const read = readDraft(root);
			expect(read.parts.join(''), html).toBe(text);
			expect([read.caret, read.anchor], html).toEqual([caret, caret]);
			root.remove();
		}
	});

	it('reads chips and checkboxes as `draw` leaves them, a selection from text to beside a chip', () => {
		const chip = '<span class="ap-mention" contenteditable="false" data-user-id="grace" title="@grace">@Grace Hopper</span>';
		const task = '<span class="ap-task-box" contenteditable="false" data-task=" " role="img"><span class="ap-task-chip"></span></span>';
		const root = holder(`hi ${chip} there\nnext ${chip} ${task}milk`);
		select([root, 4], [root.childNodes[0], 1]);
		expect(readDraft(root)).toEqual({ parts: ['hi ', { id: 'grace' }, ' there\nnext ', { id: 'grace' }, ' ', { id: '', task: ' ' }, 'milk'], caret: 27, anchor: 1 });
		root.remove();
	});
});
