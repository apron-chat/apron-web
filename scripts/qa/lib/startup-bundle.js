import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

/**
 * The JavaScript a production build loads to start the app at `/`: the files its prerendered page preloads
 * (`<link rel="modulepreload">`) and imports (`import("…")`), which SvelteKit writes for the page's own code and
 * everything it imports statically, so code loaded on demand isn't among them. How many there are, and their size
 * as the browser parses them (`startupJsKB`) and as a CDN sends them, brotli-compressed (`startupJsBrotliKB`).
 *
 * And what a visitor fetches again after a deploy (`cacheSplit`): a file's name carries a hash of its contents, and
 * the service worker keeps every file of the deploys a visitor has had, so a returning visitor fetches only files
 * whose names changed. `startupAppJsBrotliKB` is the part of the startup JS that changes with the app's own code: on
 * the first load after a deploy, it comes from the network again; the rest comes from the service worker's cache.
 * `jsBrotliKB` is all of the build's JS, which the service worker downloads in the background when it installs (on a
 * first visit), and `appJsBrotliKB` the part of it that it downloads again after each deploy.
 *
 * Read from the build itself, with no browser: what CI's production build (`npm run build`) checks in seconds,
 * against the budget's `production` row (`qa startup-budget`). The preview build's `startupJsKB` (`qa budget`)
 * also counts the preview's own code; this one counts what users load, so code meant for the preview reaching
 * production shows here.
 */
export function productionStartup(buildDir) {
	const page = join(buildDir, 'index.html');
	if (!existsSync(page)) throw new Error(`no ${page}: build first (npm run build)`);
	if (existsSync(join(buildDir, '__preview.html'))) throw new Error(`${buildDir} is a preview build (APRON_PREVIEW=1): startup-budget checks a production one (npm run build)`);
	const html = readFileSync(page, 'utf8');
	// Each preload link's href, whichever order its attributes come in.
	const preloads = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]).filter((tag) => /\brel="modulepreload"/.test(tag)).map((tag) => /\bhref="([^"]+\.js)"/.exec(tag)?.[1]);
	const imports = [...html.matchAll(/import\("([^"]+\.js)"\)/g)].map((m) => m[1]);
	const files = [...new Set([...preloads, ...imports].filter((file) => file !== undefined).map((file) => file.replace(/^\.?\//, '')))].sort();
	if (!files.length) throw new Error(`${page} preloads no JavaScript: has SvelteKit changed how it writes the page?`);
	const split = cacheSplit(buildDir);
	const sizes = new Map(split.files.map((f) => [f.file, f]));
	let raw = 0;
	let brotli = 0;
	let app = 0;
	for (const file of files) {
		const size = sizes.get(file) ?? measure(join(buildDir, file));
		raw += size.raw;
		brotli += size.brotli;
		if (!size.kept) app += size.brotli;
	}
	const all = split.files.reduce((n, f) => n + f.brotli, 0);
	const changing = split.files.filter((f) => !f.kept).reduce((n, f) => n + f.brotli, 0);
	return {
		files,
		split,
		counts: { startupFiles: files.length, startupJsKB: kb(raw), startupJsBrotliKB: kb(brotli), startupAppJsBrotliKB: kb(app), jsBrotliKB: kb(all), appJsBrotliKB: kb(changing) }
	};
}

const kb = (n) => Math.round((n / 1024) * 10) / 10;

/** A file's size, raw and brotli-compressed as a CDN sends it. */
function measure(path) {
	const bytes = readFileSync(path);
	return { raw: bytes.length, brotli: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length };
}

/**
 * Each JS file of the build, and whether a returning visitor keeps it across a deploy (`kept`): it holds only
 * dependencies, by the chunk map the build writes beside it (`chunkSources` in vite.config.ts), doesn't hold the
 * deploy's version, and names no file that doesn't keep. A file's contents name the files it imports, preloads or loads on demand, hash and all, so one
 * that changes renames every file that names it. One that holds the app's code changes with nearly every deploy.
 *
 * The best case, then: a deploy that changes only the app's own code. One that also has the app use a part of a
 * dependency it didn't (another of Svelte's exports) renames that dependency's chunk, which holds only the parts used,
 * and every chunk that imports it: Svelte's renames nearly all of the startup JS.
 *
 * The map is `.svelte-kit/output/chunk-sources.json` in the checkout `buildDir` was built in (beside it), else
 * `<buildDir>.chunk-sources.json`, for a build copied elsewhere with its map.
 */
export function cacheSplit(buildDir) {
	const beside = join(dirname(resolve(buildDir)), '.svelte-kit', 'output', 'chunk-sources.json');
	const copied = `${resolve(buildDir)}.chunk-sources.json`;
	const map = existsSync(copied) ? copied : beside;
	if (!existsSync(map)) throw new Error(`no ${relative(process.cwd(), beside)} beside ${buildDir}, nor ${relative(process.cwd(), copied)}: build it with this checkout's vite.config.ts (and copy a build with its map)`);
	const own = JSON.parse(readFileSync(map, 'utf8'));
	const dir = join(buildDir, '_app', 'immutable');
	const paths = readdirSync(dir, { recursive: true }).map((p) => String(p).replaceAll('\\', '/')).filter((p) => p.endsWith('.js')).map((p) => `_app/immutable/${p}`).sort();
	const missing = paths.filter((p) => !(p in own));
	if (missing.length) throw new Error(`${relative(process.cwd(), map)} isn't ${buildDir}'s (it doesn't list ${missing[0]}): build again`);
	const files = paths.map((file) => ({ file, text: readFileSync(join(buildDir, file), 'utf8'), own: own[file] }));
	// Every hashed file under _app/immutable, CSS included: a stylesheet a chunk preloads renames it too.
	const named = readdirSync(dir, { recursive: true }).map((p) => basename(String(p))).filter((name) => /\.(js|css)$/.test(name));
	const refs = new Map(files.map((f) => [f.file, named.filter((name) => name !== basename(f.file) && f.text.includes(`/${name}`))]));
	// SvelteKit's own runtime carries the deploy's version (to tell when a new one is out), so changes with each.
	const { version } = JSON.parse(readFileSync(join(buildDir, '_app', 'version.json'), 'utf8'));
	const changes = new Set(files.filter((f) => f.own || f.text.includes(version)).map((f) => basename(f.file)));
	// Stylesheets: no map says where they come from, so each counts as changing with the app's code.
	for (const name of named.filter((n) => n.endsWith('.css'))) changes.add(name);
	// What names a file that changes changes too, until nothing more does.
	for (let grew = true; grew; ) {
		grew = false;
		for (const f of files) {
			const name = basename(f.file);
			if (!changes.has(name) && refs.get(f.file).some((r) => changes.has(r))) {
				changes.add(name);
				grew = true;
			}
		}
	}
	return {
		files: files.map((f) => ({ file: f.file, ...measure(join(buildDir, f.file)), kept: !changes.has(basename(f.file)) })),
		/** The names of every file a deploy renames, stylesheets included. */
		changing: [...changes]
	};
}
