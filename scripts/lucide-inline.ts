/**
 * Lucide's icons drawn as static markup, at build time. A component's `<Pencil size={15} aria-hidden="true" />`, where
 * `Pencil` is imported from `@lucide/svelte/icons/pencil`, becomes the `<svg>` lucide's `Icon` would draw for those
 * props, its shapes from lucide's own data: no component, props or effects at run time, only markup Svelte clones (a
 * lucide icon cost ~900 calls to draw). Nothing changes for whoever writes the component, and as the shapes come from
 * lucide each build, there is no copy of them to drift.
 *
 * A tag is inlined when it closes itself (`<X ... />`) and passes no spread or `absoluteStrokeWidth`; one that doesn't
 * is left to lucide's component (`lucideSharedIcon` in vite.config.ts), as is an icon passed around as a value. Once
 * none of an import's tags or other uses are left (as Svelte's parser reads what's left), the import goes. The
 * edits come with a source map, so stack traces and Svelte's dev warnings point where the code is written.
 * `src/lib/design/lucide-inline.svelte.test.ts` checks the markup against lucide's and that every component's icons
 * are inlined.
 */
import MagicString from 'magic-string';
import { parse } from 'svelte/compiler';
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
const { readFileSync, readdirSync } = (await import(/* @vite-ignore */ fsModule)) as {
	readFileSync(path: URL, encoding: 'utf8'): string;
	readdirSync(path: URL, options: { recursive: true }): string[];
};
const cryptoModule = 'node:crypto';
const { createHash } = (await import(/* @vite-ignore */ cryptoModule)) as { createHash(algorithm: 'sha256'): { update(data: string): { digest(encoding: 'hex'): string } } };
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
 * currentColor`, `stroke-width: 2`, round caps and joins) rather than on each icon. An icon given its own has them in
 * its `style`, which outranks that rule as lucide's attributes outranked nothing: by lucide's prop names, or as
 * attributes written as such (`stroke-width="3"`).
 */
const STYLED: Record<string, string> = { fill: 'fill', strokeWidth: 'stroke-width', 'stroke-width': 'stroke-width', 'stroke-linecap': 'stroke-linecap', 'stroke-linejoin': 'stroke-linejoin' };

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
export function lucideMarkup(icon: IconData, props: Attribute[], sprite?: string): string | undefined {
	const box = icon.size ?? 24;
	let size: string | undefined, width: string | undefined, height: string | undefined, color: string | undefined, stroke: string | undefined;
	let className: string | null = null;
	const styled = new Map<string, string>();
	const rest: Attribute[] = [];
	for (const [name, value] of props) {
		if (['absoluteStrokeWidth', 'nonScalingStroke', 'iconNode', 'icon', 'children', 'style'].includes(name)) return undefined;
		if (value === null) rest.push([name, value]);
		else if (name === 'size') size = value;
		else if (name === 'width') width = value;
		else if (name === 'height') height = value;
		else if (name === 'color') color = value;
		else if (name === 'stroke') stroke = value;
		else if (name in STYLED) styled.set(STYLED[name], value);
		else if (name === 'class') className = value;
		else rest.push([name, value]);
	}
	// As lucide has it: `size` sets both, `width` and `height` over it, and 24 where an expression gives none; `stroke`
	// over `color`.
	const dimension = (value: string | undefined) => (value === undefined || quoted(value) || isNumber(value) ? value : `{(${value.slice(1, -1)}) ?? ${box}}`);
	const attrs = new Map<string, string | null>([
		['width', dimension(width) ?? dimension(size) ?? `"${box}"`],
		['height', dimension(height) ?? dimension(size) ?? `"${box}"`],
		['viewBox', `"0 0 ${box} ${box}"`]
	]);
	if (stroke ?? color) styled.set('stroke', (stroke ?? color)!);
	attrs.set('class', className === null ? '"lucide"' : quoted(className) ? `"lucide ${unquote(className)}"` : `{["lucide", ${className.slice(1, -1)}]}`);
	// A literal (`"currentColor"`, `{1.8}`) goes into `style`; an expression, a `style:` directive.
	const literal = [...styled].filter(([, value]) => quoted(value) || isNumber(value)).map(([name, value]) => `${name}:${quoted(value) ? unquote(value) : value.slice(1, -1).trim()}`);
	if (literal.length) attrs.set('style', `"${literal.join(';')}"`);
	for (const [name, value] of styled) if (!quoted(value) && !isNumber(value)) attrs.set(`style:${name}`, value);
	// Hidden from assistive tech unless it's named or given a role, as lucide's `hasA11yProp` decides.
	if (!rest.some(([name]) => name.startsWith('aria-') || name === 'role' || name === 'title')) attrs.set('aria-hidden', '"true"');
	for (const [name, value] of rest) attrs.set(name, value);
	const open = [...attrs].map(([name, value]) => (value === null ? name : `${name}=${value}`)).join(' ');
	// With a sprite, its symbol for the icon (`sprite` is where the sprite is: a URL, or '' for one in the page).
	return `<svg ${open}>${sprite === undefined ? shapes(icon) : `<use href="${sprite}#lucide-${icon.name}"/>`}</svg>`;
}

/** An icon's shapes as markup. */
function shapes(icon: IconData): string {
	return icon.node.map(([tag, shape]) => `<${tag} ${Object.entries(shape).filter(([name]) => name !== 'key').map(([name, value]) => `${name}="${value}"`).join(' ')}/>`).join('');
}

/** A value written as a number in braces: `{15}`, `{1.8}`. */
const isNumber = (value: string) => /^\{\s*-?[\d.]+\s*\}$/.test(value);

const IMPORT = /^[ \t]*import\s+(\w+)\s+from\s+['"]@lucide\/svelte\/icons\/([a-z0-9-]+)['"];?[ \t]*\r?\n/gm;

/** A component's source with its lucide icons inlined, as much as can be (see the top of this file): the edits. */
export function lucideEdits(code: string, icon: (name: string) => IconData = lucideIcon, sprite?: string): MagicString | undefined {
	const scripts = [...code.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/g)].map((m) => [m.index, m.index + m[0].length]);
	const inScript = (at: number) => scripts.some(([start, end]) => at >= start && at < end);
	const imports = [...code.matchAll(IMPORT)].filter((m) => inScript(m.index));
	if (imports.length === 0) return undefined;
	const edits = new MagicString(code);
	let inlined = false;
	for (const [, local, name] of imports) {
		for (const tag of code.matchAll(new RegExp(`<${local}(?=[\\s/>])`, 'g'))) {
			if (inScript(tag.index)) continue;
			const parsed = parseTag(code, tag.index + local.length + 1);
			const markup = parsed && lucideMarkup(icon(name), parsed.attrs, sprite);
			if (!parsed || !markup) continue;
			edits.overwrite(tag.index, parsed.end, markup);
			inlined = true;
		}
	}
	if (!inlined) return undefined;
	// An import none of whose uses are left goes, so lucide's module isn't bundled for it: as Svelte reads what's left,
	// so a use in a regex, a string's `${…}` or a tag it doesn't inline keeps it. Unread, every import stays.
	const used = namesUsed(edits.toString());
	for (const match of imports) if (used && !used.has(match[1])) edits.remove(match.index, match.index + match[0].length);
	return edits;
}

/** A component's source with its lucide icons inlined. */
export function inlineLucide(code: string, icon: (name: string) => IconData = lucideIcon): string {
	return lucideEdits(code, icon)?.toString() ?? code;
}

/** The names a component's code uses (identifiers and components, its imports aside), as Svelte parses it; none if it can't. */
function namesUsed(code: string): Set<string> | undefined {
	let ast: unknown;
	try {
		ast = parse(code, { modern: true });
	} catch {
		return undefined;
	}
	const names = new Set<string>();
	const seen = new Set<object>();
	const walk = (node: unknown): void => {
		if (!node || typeof node !== 'object' || seen.has(node)) return;
		seen.add(node);
		const { type, name } = node as { type?: string; name?: unknown };
		if (type === 'ImportDeclaration') return;
		if ((type === 'Identifier' || type === 'Component') && typeof name === 'string') names.add(name.split('.')[0]);
		for (const value of Object.values(node)) walk(value);
	};
	walk(ast);
	return names;
}

/**
 * A sprite of every lucide icon the components import, each a `<symbol id="lucide-<name>">` of its shapes once: what
 * `<use href="…#lucide-<name>">` draws. Its icons inherit fill and stroke from the `<svg>` that uses them (`.lucide`).
 */
export function lucideSprite(): string {
	const src = new URL('../src/', import.meta.url);
	const names = new Set<string>();
	for (const file of readdirSync(src, { recursive: true })) {
		if (!file.endsWith('.svelte')) continue;
		for (const [, name] of readFileSync(new URL(file, src), 'utf8').matchAll(/from ['"]@lucide\/svelte\/icons\/([a-z0-9-]+)['"]/g)) names.add(name);
	}
	const icons = new Map([...names].map((name) => lucideIcon(name)).map((icon) => [icon.name, icon]));
	const symbols = [...icons.values()].toSorted((a, b) => a.name.localeCompare(b.name)).map((icon) => `<symbol id="lucide-${icon.name}" viewBox="0 0 ${icon.size ?? 24} ${icon.size ?? 24}">${shapes(icon)}</symbol>`);
	return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${symbols.join('')}</svg>`;
}

/**
 * The Vite plugin: each `.svelte` file's lucide icons inlined before Svelte compiles it. With `sprite`, each icon is
 * `<use>` of a sprite instead of its shapes: `file`, the sprite a file of its own, hashed and cached as the app's code
 * is; `dom`, the sprite drawn once in the page, at the root layout's end.
 */
export function lucideInline(options: { sprite?: 'file' | 'dom' } = {}): Plugin {
	const sprite = options.sprite ? lucideSprite() : undefined;
	const file = sprite && `_app/immutable/assets/lucide.${createHash('sha256').update(sprite).digest('hex').slice(0, 8)}.svg`;
	const href = options.sprite === 'file' ? `/${file}` : options.sprite === 'dom' ? '' : undefined;
	return {
		name: 'apron:lucide-inline',
		enforce: 'pre',
		transform(code, id) {
			if (!id.endsWith('.svelte') || id.includes('/node_modules/')) return;
			const edits = lucideEdits(code, lucideIcon, href);
			if (options.sprite === 'dom' && /[\\/]src[\\/]routes[\\/]\+layout\.svelte$/.test(id)) {
				const layout = edits ?? new MagicString(code);
				layout.append(`\n${sprite}\n`);
				return { code: layout.toString(), map: layout.generateMap({ hires: true, source: id, includeContent: true }) };
			}
			return edits && { code: edits.toString(), map: edits.generateMap({ hires: true, source: id, includeContent: true }) };
		},
		generateBundle() {
			if (options.sprite === 'file' && file && sprite) this.emitFile({ type: 'asset', fileName: file, source: sprite });
		},
		configureServer(server) {
			if (options.sprite === 'file' && sprite) server.middlewares.use(`/${file}`, (_request, response) => response.setHeader('Content-Type', 'image/svg+xml').end(sprite));
		}
	};
}
