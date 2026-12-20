import { describe, expect, it } from 'vitest';
import { cssPx, roleMore, roleMoreChars } from './components/util';

// Read from disk: Vitest hands CSS imports, `?raw` ones included, over empty. (The app has no Node types: hence the indirection.)
const fsModule = 'node:fs';
const { readFileSync, readdirSync } = await import(/* @vite-ignore */ fsModule) as { readFileSync: (path: URL, encoding: 'utf8') => string; readdirSync: (path: URL) => string[] };
const css = readFileSync(new URL('./apron.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every top-level rule as its selector list and declarations (at-rule blocks' inner rules included). */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
	selectors: selector.trim().split(/,(?![^(]*\))/).map((part) => part.trim()),
	declarations: new Map([...body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].map(([, property, value]) => [property, value.trim()]))
}));

/** The declarations of the rules naming exactly this selector, later ones winning. */
function style(selector: string): Map<string, string> {
	const merged = new Map<string, string>();
	for (const rule of rules) if (rule.selectors.includes(selector)) for (const [property, value] of rule.declarations) merged.set(property, value);
	return merged;
}

describe('apron.css: role badges', () => {
	it('stacked, size the count as roleMore counts it, which the fit trusts without measuring', () => {
		const width = style('.ap-role-more').get('width')!;
		for (const hidden of [1, 12]) for (const em of [10, 16]) {
			const css = cssPx(width.replace('var(--ap-role-more-chars)', String(roleMoreChars(hidden))), { em });
			expect(css, `${hidden} behind at ${em}px`).toBeCloseTo(roleMore(hidden, em));
		}
	});
});

describe('apron.css: text direction', () => {
	it('gives each paragraph of a message, description or welcome its own direction', () => {
		const block = rules.find((rule) => rule.selectors.some((selector) => selector.startsWith(':where(.ap-msg-text')))!;
		expect(block.declarations.get('unicode-bidi')).toBe('plaintext');
		expect(block.declarations.get('text-align')).toBe('start');
	});

	it('isolates every name, handle and sender a component shows, unless the component wraps it in <bdi> itself', () => {
		const inline = rules.find((rule) => rule.selectors.some((selector) => selector.startsWith(':where(.ap-msg-sender')))!;
		expect(inline.declarations.get('unicode-bidi')).toBe('plaintext');
		const isolated = new Set(inline.selectors[0].slice(':where('.length, -1).split(',').map((selector) => selector.trim().replace(/^\./, '')));
		const components = readdirSync(new URL('./components/', import.meta.url)).filter((name) => name.endsWith('.svelte'));
		/** Each element of a component's markup classed as a name, handle or sender, that shows text written in it. */
		const shown = components.flatMap((name) => {
			const markup = readFileSync(new URL(`./components/${name}`, import.meta.url), 'utf8');
			return [...markup.matchAll(/<(\w+)\s[^>]*class="[^"]*\b(ap-[a-z]+-(?:name|handle|sender))\b[^"]*"[^>]*>([^<]*)/g)]
				.filter(([, , , text]) => text.includes('{'))
				.map(([, tag, part]) => ({ where: `${name} .${part}`, part, bdi: tag === 'bdi' }));
		});
		expect(shown.length).toBeGreaterThan(10);
		expect(shown.filter(({ part, bdi }) => !bdi && !isolated.has(part)).map(({ where }) => where)).toEqual([]);
		// Under dir="rtl" the same strings keep the UI's alignment, on the right.
		const rtl = rules.find((rule) => rule.selectors.some((selector) => selector.startsWith(":where([dir='rtl']) :where(.ap-msg-sender")))!;
		expect(rtl.selectors[0]).toBe(`:where([dir='rtl']) ${inline.selectors[0]}`);
		expect(rtl.declarations.get('text-align')).toBe('right');
		// And the list holds no class that no component uses any more.
		const used = new Set(components.flatMap((name) => [...readFileSync(new URL(`./components/${name}`, import.meta.url), 'utf8').matchAll(/ap-[a-z-]+/g)].map(([part]) => part)));
		expect([...isolated].filter((part) => !used.has(part))).toEqual([]);
	});
});

describe('apron.css: only what the app renders', () => {
	it('leaves BackendRail and AppShell\'s rail column, which the app never renders, to rail.css: in the design bundle, not the app', () => {
		// No rail rule but the tile ConnectPage shares, and no rail width.
		expect(rules.flatMap((rule) => rule.selectors).filter((selector) => /\.ap-rail(?!-tile\b)/.test(selector))).toEqual([]);
		expect(`${css}${tokens}`).not.toMatch(/--rail-w\b/);
		const rail = readFileSync(new URL('./rail.css', import.meta.url), 'utf8');
		expect(rail).toMatch(/--rail-w:/);
		expect(rail).toMatch(/\.ap-rail \{/);
		// The app's stylesheets are the layout's imports; the design bundle adds rail.css after apron.css.
		const layout = readFileSync(new URL('../../routes/+layout.svelte', import.meta.url), 'utf8');
		expect(layout).toContain("import '$lib/design/apron.css';");
		expect(layout).not.toContain('rail.css');
		expect(readFileSync(new URL('../../../scripts/design-bundle.js', import.meta.url), 'utf8')).toMatch(/\['apron\.css', 'rail\.css'\]/);
	});
});

describe('apron.css: labels centered on their capitals', () => {
	const components = readdirSync(new URL('./components/', import.meta.url)).filter((name) => name.endsWith('.svelte'));
	const sources: Record<string, string> = Object.fromEntries([
		...components.map((name) => [name, readFileSync(new URL(`./components/${name}`, import.meta.url), 'utf8')]),
		['markdown.ts', readFileSync(new URL('../protocol/markdown.ts', import.meta.url), 'utf8')]
	]);
	/** The other classes written beside `block` in one class list (`class="…"`, `class={[…]}` or a class string), anywhere. */
	function besides(block: string): Set<string> {
		const found = new Set<string>();
		for (const source of Object.values(sources))
			for (const [list] of source.matchAll(/class="[^"]*"|class=\{\[[^\]]*\]\}|'ap-[^']*'|`ap-[^`]*`/g)) {
				const names = [...list.matchAll(/ap-[a-z0-9-]+/g)].map(([name]) => name);
				if (names.includes(block)) for (const name of names) if (name !== block && !name.endsWith('-')) found.add(name);
			}
		return found;
	}
	/** Where an element styles what its block would: the composer's chips aren't .ap-chip, and size themselves. */
	const AWAY = ['.ap-composer-editable .ap-mention'];
	/** The rules that style `name` itself, in any context: their selector ends in `.name` or `tag.name`. */
	const own = (name: string) => rules.filter((rule) => rule.selectors.some((selector) => !AWAY.includes(selector) && new RegExp(`(?:^|[\\s>+~])(?:[a-z]+)?\\.${name}$`).test(selector)));
	const owned = { 'ap-pill': ['display', 'height', 'padding', 'padding-block', 'padding-top', 'padding-bottom', 'box-sizing'], 'ap-pill-label': ['padding', 'padding-block', 'margin', 'margin-block', 'display'], 'ap-chip': ['display', 'padding', 'padding-block', 'padding-top', 'padding-bottom', 'margin-block'] };

	it('leaves an element that takes a building block its size and colors: the block owns its display, height and block padding', () => {
		const taken = Object.entries(owned).flatMap(([block, properties]) => [...besides(block)].flatMap((name) => own(name).flatMap((rule) => properties.filter((property) => rule.declarations.has(property)).map((property) => `.${name} sets ${property} (.${block})`))));
		expect(besides('ap-pill').size).toBeGreaterThan(3);
		expect(besides('ap-chip').has('ap-mention')).toBe(true);
		expect(taken).toEqual([]);
	});

	it('gives every pill its height, --ap-pill-h', () => {
		const pills = [...besides('ap-pill')].filter((name) => !/-(?:at|quiet|count)$/.test(name) || name === 'ap-count');
		expect(pills.filter((name) => !own(name).some((rule) => rule.declarations.has('--ap-pill-h')))).toEqual([]);
	});

	/** Boxes of a fixed height that center what they hold, and why theirs isn't a label to center on its capitals. */
	const NOT_A_LABEL: Record<string, string> = {
		'.ap-iconbtn': 'an icon',
		'.ap-msg-check': 'a check mark, drawn',
		'.ap-jumpfab': 'an arrow',
		'.ap-jumpbar-mark': 'an @, whose ink hangs below the capitals: raised to its middle by hand'
	};
	/** Not yet centered on their capitals: their label is bare text in the box (Button.svelte, the composer). */
	const NOT_YET: Record<string, string> = {
		'.ap-btn': 'a button’s label',
		'.ap-composer-recording': 'the recording’s "Recording" and its time'
	};

	it('centers a box of a fixed height on its label’s capitals: a pill, or a box whose component draws an .ap-pill-label', () => {
		const boxes = rules
			.filter(({ declarations: d }) => /^(?:\d+(?:\.\d+)?px|var\(--(?:control|chip)[\w-]*\))$/.test(d.get('height') ?? '') && (d.get('align-items') === 'center' || d.get('place-items') === 'center') && (d.has('font-size') || d.has('font')))
			.flatMap((rule) => rule.selectors);
		const labeled = (selector: string) => Object.values(sources).some((source) => source.includes(selector.slice(1)) && source.includes('ap-pill-label'));
		expect(boxes.filter((selector) => !labeled(selector) && !(selector in NOT_A_LABEL) && !(selector in NOT_YET))).toEqual([]);
		// And neither list keeps a box that no longer is one.
		expect([...Object.keys(NOT_A_LABEL), ...Object.keys(NOT_YET)].filter((selector) => !boxes.includes(selector))).toEqual([]);
	});

	it('aligns an icon in a line of text by its size, --ap-icon-size, rather than by a length tried in one face', () => {
		const lengths = rules.filter((rule) => /\d(?:px|em)|calc/.test(rule.declarations.get('vertical-align') ?? '')).flatMap((rule) => rule.selectors);
		// A custom emoji is an emoji, aligned as the face's own are; the experimental badge isn't centered on its capitals yet.
		expect(lengths.filter((selector) => !['.ap-inline-icon', '.ap-media-ask-what::before', '.ap-cemoji', '.ap-pref-experimental'].includes(selector))).toEqual([]);
		expect(own('ap-lock').some((rule) => rule.declarations.has('--ap-icon-size'))).toBe(true);
	});

	it('keeps a fallback for each building block, where a box can’t be trimmed or there is no cap unit', () => {
		const fallback = css.slice(css.indexOf('@supports not (text-box: trim-both cap alphabetic)'));
		expect(css).toContain('@supports (text-box: trim-both cap alphabetic)');
		expect(fallback.length).toBeLessThan(css.length);
		// An icon's: in a block of its own, since a declaration holding var() is never dropped for the one after it.
		expect(css).toMatch(/@supports not \(height: 1cap\) \{ \.ap-inline-icon[^{]*\{ vertical-align: calc\(\(\.7em/);
		expect(rules.some((rule) => rule.selectors.includes('.ap-pill') && rule.declarations.get('height') === 'var(--ap-pill-h)')).toBe(true);
	});
});
