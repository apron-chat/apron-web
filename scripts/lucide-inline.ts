/**
 * Lucide's icons drawn as static markup, at build time. A component's `<Pencil size={15} aria-hidden="true" />`, where
 * `Pencil` is imported from `@lucide/svelte/icons/pencil`, becomes the `<svg>` lucide's `Icon` would draw for those
 * props, its shapes from lucide's own data: no component, props or effects at run time, only markup Svelte clones (a
 * lucide icon cost ~900 calls to draw). Nothing changes for whoever writes the component, and as the shapes come from
 * lucide each build, there is no copy of them to drift.
 *
 * A tag is inlined when it closes itself (`<X ... />`) and passes no spread or `absoluteStrokeWidth`; one that doesn't
 * is left to lucide's component (`lucideSharedIcon` in vite.config.ts), as is an icon passed around as a value. Once
 * none of an import's tags or other uses are left, the import goes. `lucide-inline.test.ts` checks that every
 * component's icons are inlined.
 */
import type { Plugin } from 'vite';

/** A shape of an icon: its element and attributes (`['path', { d: '…' }]`), as lucide lists them. */
export type Shape = [tag: string, attrs: Record<string, string>];
/** An icon's data, as lucide's own component reads it. */
export interface IconData {
	name: string;
	node: Shape[];
	aliases?: string[];
	size?: number;
}

// Node's fs and module resolution, without Node's types (the app has none).
const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync(path: URL, encoding: 'utf8'): string };
const moduleModule = 'node:module';
const { createRequire } = (await import(/* @vite-ignore */ moduleModule)) as { createRequire(from: string | URL): { resolve(id: string): string } };
const urlModule = 'node:url';
const { pathToFileURL } = (await import(/* @vite-ignore */ urlModule)) as { pathToFileURL(path: string): URL };

/** Lucide's icons, from its own files (not where Vite resolves it: `vite dev` resolves it to its prebundled copy). */
const ICONS = new URL('icons/', pathToFileURL(createRequire(import.meta.url).resolve('@lucide/svelte')));
const read = new Map<string, IconData>();

/**
 * An icon's data by its module's name (`pencil`), through an old name to the icon it now is (`smile` is
 * `face-slightly-smiling`). Throws if lucide's files aren't as this reads them, as after an upgrade that changed them.
 */
export function lucideIcon(name: string): IconData {
	let data = read.get(name);
	if (data) return data;
	const entry = new URL(`${name}.js`, ICONS);
	const component = /^export \{ default \} from "\.\/([a-z0-9-]+\.svelte)";$/m.exec(readFileSync(entry, 'utf8'))?.[1];
	const json = component && /^const iconData = (\{.*\});$/m.exec(readFileSync(new URL(component, entry), 'utf8'))?.[1];
	if (!json) throw new Error(`apron:lucide-inline: no icon data in lucide's ${name}; check what lucide's icons do now`);
	data = JSON.parse(json) as IconData;
	read.set(name, data);
	return data;
}

/**
 * Lucide's `defaultAttributes` other than its size, set once in apron.css on `.lucide` (`fill: none`, `stroke:
 * currentColor`, `stroke-width: 2`, round caps and joins) rather than on each icon: an icon given its own (`fill`,
 * `stroke`, `strokeWidth`) has them in its `style`, which outranks that rule as lucide's attributes outrank nothing.
 */
const STYLED: Record<string, string> = { fill: 'fill', stroke: 'stroke', color: 'stroke', strokeWidth: 'stroke-width' };

/** An attribute as written: its name, and its value as written (`"…"`, `'…'` or `{…}`), or none (`disabled`). */
type Attribute = [name: string, value: string | null];

/** Where the `{…}` opening at `start` closes, past strings in it; -1 if it doesn't. */
function braceEnd(code: string, start: number): number {
	let depth = 0;
	for (let i = start; i < code.length; i++) {
		const c = code[i];
		if (c === '"' || c === "'" || c === '`') {
			const end = code.indexOf(c, i + 1);
			if (end < 0) return -1;
			i = end;
		} else if (c === '{') depth++;
		else if (c === '}' && --depth === 0) return i;
	}
	return -1;
}

/** The attributes of the tag whose name ends at `start`, and where it ends: none if it isn't one to inline. */
function parseTag(code: string, start: number): { attrs: Attribute[]; end: number } | undefined {
	const attrs: Attribute[] = [];
	let i = start;
	for (;;) {
		while (/\s/.test(code[i] ?? '')) i++;
		if (code.startsWith('/>', i)) return { attrs, end: i + 2 };
		if (code[i] === '{') {
			const end = braceEnd(code, i);
			const inner = end < 0 ? '' : code.slice(i + 1, end).trim();
			// `{name}` is `name={name}`; a spread can't be read here.
			if (!/^[A-Za-z_$][\w$]*$/.test(inner)) return undefined;
			attrs.push([inner, `{${inner}}`]);
			i = end + 1;
			continue;
		}
		const name = /^[A-Za-z_:][\w:.-]*/.exec(code.slice(i))?.[0];
		// `>`: it has children; anything else, it isn't markup this reads.
		if (!name) return undefined;
		i += name.length;
		if (code[i] !== '=') {
			attrs.push([name, null]);
			continue;
		}
		i++;
		const quote = code[i];
		const end = quote === '"' || quote === "'" ? code.indexOf(quote, i + 1) : quote === '{' ? braceEnd(code, i) : -1;
		if (end < 0) return undefined;
		attrs.push([name, code.slice(i, end + 1)]);
		i = end + 1;
	}
}

/** What's inside a value as written: a quoted one's text, or `{…}` as is. */
const quoted = (value: string) => /^["']/.test(value);
const unquote = (value: string) => value.slice(1, -1);

/**
 * The `<svg>` lucide's `Icon` draws for `icon` with these props (`buildLucideIconNode`), as markup: its size and
 * `viewBox`, `lucide` and its own classes, its own fill and stroke as its `style` (`.lucide` has lucide's), and hidden
 * from assistive tech unless it's named. None if it can't be drawn so.
 */
export function lucideMarkup(icon: IconData, props: Attribute[]): string | undefined {
	const size = `"${icon.size ?? 24}"`;
	const attrs = new Map<string, string | null>([['width', '"24"'], ['height', '"24"'], ['viewBox', `"0 0 ${size.slice(1, -1)} ${size.slice(1, -1)}"`]]);
	const styles: string[] = [];
	const directives: [string, string][] = [];
	const rest: Attribute[] = [];
	let className: string | null = null;
	for (const [name, value] of props) {
		if (['absoluteStrokeWidth', 'nonScalingStroke', 'iconNode', 'icon', 'children', 'style'].includes(name)) return undefined;
		if (value === null) rest.push([name, value]);
		else if (name === 'size') attrs.set('width', value).set('height', value);
		else if (name === 'width' || name === 'height') attrs.set(name, value);
		else if (name in STYLED) {
			// A literal (`"currentColor"`, `{1.8}`) goes into `style`; an expression, a `style:` directive.
			const literal = quoted(value) ? unquote(value) : /^\{\s*-?[\d.]+\s*\}$/.test(value) ? value.slice(1, -1).trim() : undefined;
			if (literal !== undefined) styles.push(`${STYLED[name]}:${literal}`);
			else directives.push([`style:${STYLED[name]}`, value]);
		} else if (name === 'class') className = value;
		else rest.push([name, value]);
	}
	attrs.set('class', className === null ? '"lucide"' : quoted(className) ? `"lucide ${unquote(className)}"` : `{["lucide", ${className.slice(1, -1)}]}`);
	if (styles.length) attrs.set('style', `"${styles.join(';')}"`);
	for (const [name, value] of directives) attrs.set(name, value);
	// Hidden from assistive tech unless it's named or given a role, as lucide's `hasA11yProp` decides.
	if (!rest.some(([name]) => name.startsWith('aria-') || name === 'role' || name === 'title')) attrs.set('aria-hidden', '"true"');
	for (const [name, value] of rest) attrs.set(name, value);
	const open = [...attrs].map(([name, value]) => (value === null ? name : `${name}=${value}`)).join(' ');
	const shapes = icon.node.map(([tag, shape]) => `<${tag} ${Object.entries(shape).filter(([name]) => name !== 'key').map(([name, value]) => `${name}="${value}"`).join(' ')}/>`).join('');
	return `<svg ${open}>${shapes}</svg>`;
}

const IMPORT = /^[ \t]*import\s+(\w+)\s+from\s+['"]@lucide\/svelte\/icons\/([a-z0-9-]+)['"];?[ \t]*\r?\n/gm;

/** A component's source with its lucide icons inlined, as much as can be (see the top of this file). */
export function inlineLucide(code: string, icon: (name: string) => IconData = lucideIcon): string {
	const scripts = [...code.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/g)].map((m) => [m.index, m.index + m[0].length]);
	const inScript = (at: number) => scripts.some(([start, end]) => at >= start && at < end);
	const imports = [...code.matchAll(IMPORT)].filter((m) => inScript(m.index));
	if (imports.length === 0) return code;
	const edits: [start: number, end: number, text: string][] = [];
	for (const [, local, name] of imports) {
		for (const tag of code.matchAll(new RegExp(`<${local}(?=[\\s/>])`, 'g'))) {
			if (inScript(tag.index)) continue;
			const parsed = parseTag(code, tag.index + local.length + 1);
			const markup = parsed && lucideMarkup(icon(name), parsed.attrs);
			if (parsed && markup) edits.push([tag.index, parsed.end, markup]);
		}
	}
	let out = code;
	for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + text + out.slice(end);
	// An import none of whose uses are left goes, so lucide's module isn't bundled for it.
	for (const [line, local] of imports) {
		const rest = out.replace(line, '');
		if (!refersTo(rest, local)) out = rest;
	}
	return out;
}

/** A script without its comments and its strings' text (a template's `${…}` kept), so a word in them isn't a use. */
function codeOnly(script: string): string {
	return script.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|\$\{[^}]*\}|[^`\\])*`/g, (match) =>
		match.startsWith('`') ? ` ${match.match(/\$\{[^}]*\}/g)?.join(' ') ?? ''} ` : ' '
	);
}

/** Whether code can still use `name`: in a script, an expression in the markup (`{…}`) or a tag; not in its text. */
function refersTo(code: string, name: string): boolean {
	const word = new RegExp(`(?<![\\w$.])${name}(?![\\w$])`);
	if (new RegExp(`<${name}(?=[\\s/>])`).test(code.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ''))) return true;
	let i = 0;
	while (i < code.length) {
		const script = /<script\b[^>]*>/g;
		script.lastIndex = i;
		const open = code.indexOf('{', i);
		const tag = script.exec(code);
		if (tag && (open < 0 || tag.index < open)) {
			const end = code.indexOf('</script>', tag.index);
			if (word.test(codeOnly(code.slice(tag.index + tag[0].length, end < 0 ? undefined : end)))) return true;
			i = end < 0 ? code.length : end + 9;
			continue;
		}
		if (open < 0) return false;
		const end = braceEnd(code, open);
		if (end < 0) return word.test(code.slice(open));
		if (word.test(codeOnly(code.slice(open, end + 1)))) return true;
		i = end + 1;
	}
	return false;
}

/** The Vite plugin: each `.svelte` file's lucide icons inlined before Svelte compiles it. */
export function lucideInline(): Plugin {
	return {
		name: 'apron:lucide-inline',
		enforce: 'pre',
		transform(code, id) {
			if (!id.endsWith('.svelte') || id.includes('/node_modules/')) return;
			const out = inlineLucide(code);
			return out === code ? undefined : { code: out, map: null };
		}
	};
}
