#!/usr/bin/env node
/**
 * Visual and performance QA against the in-memory /__preview route. `npm run qa -- help` lists the
 * commands; scripts/qa/README.md explains the workflow and how to add a suite.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { ab } from './lib/ab.js';
import { int, list, parseArgs } from './lib/args.js';
import { changedOnly, compareBudget, countsOf, diffSamples, formatBudget, formatSamples, readBudget, samplesOf, shardOf, writeBudget, writeProduction } from './lib/budget.js';
import { launch } from './lib/browser.js';
import { compareDirs, diffDirs, formatDiff, summarize } from './lib/images.js';
import { extractInteropContract, interopDir } from './lib/interop-contract.js';
import { formatPerf, formatProfile, runPerf, runProfile, selectProbes, stats } from './lib/perf.js';
import { writeReport } from './lib/report.js';
import { serveDir } from './lib/serve.js';
import { runStartup } from './lib/startup.js';
import { cacheSplit, productionStartup } from './lib/startup-bundle.js';
import { renderSheet } from './lib/sheet.js';
import { cleanShots, shoot } from './lib/shoot.js';
import { qaDir, repoRoot, stamp } from './lib/snapshot.js';
import { expand, loadSuite, suiteNames } from './lib/suites.js';

const HELP = `npm run qa -- <command> [options]

  ab --base <ref>        Build <ref> and the working tree (or --head <ref>) in snapshots under .qa/snap,
                         serve both, shoot the suites on both, diff, crop, recheck changes, and write
                         .qa/runs/<time>/index.html.
                         [--suite main,stress,edge] [--filter s] [--perf [--runs 5] [--cpu 4] [--only p]]
                         [--jobs 2] [--retries 1] [--no-recheck] [--rebuild] [--install] [--keep] [--out dir]
  shoot --url <url>      Screenshot suites against a served build.
                         [--suite main] [--out .qa/shots] [--filter s] [--jobs 2] [--retries 1] [--clean]
  diff <before> <after>  Pixel-diff two shot directories; writes diff PNGs; exits 1 on any difference.
                         [--out <after>-diff] [--filter s]
  compare <before> <after> --out <dir>
                         Diff, plus before|after crops of each changed shot and <dir>/index.html.
  perf --url A --url B   Load and interaction metrics, strictly interleaved; medians and spread.
                         [--label a --label b] [--runs 5] [--cpu 4] [--suite main] [--only load,type-composer]
                         [--build dirA --build dirB] [--out file.json] [--calls: JS function calls too]
  budget --build <dir>   Check a preview build's counts (layouts, style recalcs, DOM nodes, requests,
                         bytes, the memory an interaction leaves behind) per perf probe against
                         scripts/qa/perf-budget.json; exits 1 when one is over. --update rewrites the baseline (--changed: only counts that moved past their slack,
                         and new ones). Counts JS function calls too, and times the
                         windows on Playwright's fake clock. One run per probe, and --recheck (2) more of a
                         probe over budget, whose medians decide; --update takes 3. [--runs 1] [--recheck 2]
                         [--cpu 4] [--only p] [--shard i/n]
                         [--out file.json]: every run's counts, to diff between machines. The check's
                         report is also kept in .qa/budget/report.txt (report-<i>of<n>.txt with --shard).
  startup-budget --build <dir>
                         Check a production build (npm run build) for the JS it loads to start: the files the
                         page preloads, their count and size, raw and brotli, and the part of it a returning
                         visitor fetches again after a deploy (the rest stays in the service worker's cache);
                         and all of the build's JS, and its part that changes with a deploy. Against
                         perf-budget.json's production row. No browser: CI runs it after its build. --update
                         rewrites that row (--changed: only counts that moved past their slack, and new ones).
  budget-diff <a.json> <b.json>
                         Two files written by budget --out, side by side: which counts match in every run.
  prof --url A --url B   CPU-profile page load; biggest per-function changes. [--runs 6] [--cpu 4]
  startup --build A --build B
                         Time to the first messages, in wall time, strictly interleaved: a repeat visit (the
                         service worker's cached app), a first one, or a return after a deploy (the files it
                         renames from the network), on a phone or a laptop, with the CPU and network throttled
                         and a server round trip played; startup marks (apron:*) per step; requests, and KB
                         from the network and from the service worker's cache. Over HTTP/1.1, or HTTP/2.
                         [--url A --url B in place of --build] [--label a --label b] [--runs 7] [--cpu 4]
                         [--visit repeat|first|deploy] [--device phone|desktop] [--net none|4g|3g] [--rtt ms] [--busy]
                         [--http 1.1|2, repeated to compare both]
                         [--out file.json]
  sheet <spec.json>      Render hand-picked before/after panels (title, note, crop box, scale) to a PNG.
                         [--out <spec>.png]
  serve <build dir>      Serve a build on a port (default: a free one). [--port n]
  contract               Read what apron-server-go's interop suite relies on (test ids, accessible names,
                         selectors) from its specs into e2e/interop-contract.json, for e2e/contract.spec.ts.
                         [--from <apron-server-go>/tests/interop, or APRON_INTEROP_DIR] [--check]
  suites                 List suites, their scenes and job counts (a job shoots one or more PNGs).
  clean                  Remove .qa/snap (cached builds); --all removes all of .qa.

Filters match any part of a shot id, <scene>--<viewport>--<theme>; commas give several.
Chromium: QA_CHROMIUM, else playwright-core's build under PLAYWRIGHT_BROWSERS_PATH. budget checks only in the
Chromium its baseline was recorded with.`;

const BOOLEAN = ['perf', 'recheck', 'rebuild', 'install', 'keep', 'clean', 'all', 'help', 'check', 'update', 'calls', 'busy', 'changed'];
const MULTI = ['url', 'label', 'build', 'suite', 'filter', 'only', 'http'];

async function main() {
	const [command, ...rest] = process.argv.slice(2);
	const o = parseArgs(rest, { boolean: BOOLEAN, multi: MULTI });
	const repo = repoRoot();
	const filters = list(o.filter);
	switch (command) {
		case 'ab': {
			if (!o.base) throw new Error('ab needs --base <git ref>');
			const r = await ab(repo, {
				base: o.base,
				head: o.head,
				suites: list(o.suite),
				filters,
				perf: !!o.perf,
				runs: int(o.runs, 5),
				cpu: int(o.cpu, 4),
				only: list(o.only),
				jobs: int(o.jobs, 2),
				retries: int(o.retries, 1),
				recheck: o.recheck !== false,
				rebuild: !!o.rebuild,
				install: !!o.install,
				keep: !!o.keep,
				out: o.out && resolve(o.out)
			});
			return r.failed ? 1 : 0;
		}
		case 'shoot': {
			if (!o.url?.length) throw new Error('shoot needs --url <served build>');
			const names = list(o.suite).length ? list(o.suite) : ['main'];
			const root = resolve(o.out ?? join(qaDir(repo), 'shots'));
			const browser = await launch();
			let failed = 0;
			try {
				for (const name of names) {
					const suite = await loadSuite(name);
					const out = o.out && names.length === 1 ? root : join(root, suite.name);
					if (o.clean) cleanShots(out);
					console.log(`${suite.name} → ${relative(process.cwd(), out) || '.'}`);
					const results = await shoot({ suite, targets: [{ name: 'shot', url: o.url[0], out }], browser, filters, jobs: int(o.jobs, 2), retries: int(o.retries, 1) });
					const bad = results.shot.filter((r) => !r.ok);
					failed += bad.length;
					console.log(`${suite.name}: ${results.shot.length - bad.length}/${results.shot.length} jobs ok`);
					for (const r of bad) console.log(`  FAIL ${r.id}: ${r.error}`);
					for (const r of results.shot.filter((r) => r.errors.length)) console.log(`  console errors in ${r.id}: ${r.errors.slice(0, 2).join(' / ')}`);
				}
			} finally {
				await browser.close();
			}
			return failed ? 1 : 0;
		}
		case 'diff': {
			const [before, after] = o._;
			if (!before || !after) throw new Error('diff needs <before dir> <after dir>');
			const rows = diffDirs(before, after, { diffDir: o.out ?? `${after.replace(/[/\\]+$/, '')}-diff`, filters });
			console.log(formatDiff(rows));
			return summarize(rows).same === rows.length ? 0 : 1;
		}
		case 'compare': {
			const [before, after] = o._;
			if (!before || !after || !o.out) throw new Error('compare needs <before dir> <after dir> --out <dir>');
			const out = resolve(o.out);
			const rows = compareDirs(resolve(before), resolve(after), out, { filters });
			const report = writeReport(join(out, 'index.html'), {
				title: o.title ?? `QA compare: ${before} → ${after}`,
				meta: [['Before', resolve(before)], ['After', resolve(after)], ...(filters.length ? [['Filter', filters.join(', ')]] : [])],
				sections: [{ name: 'shots', beforeDir: resolve(before), afterDir: resolve(after), compareDir: out, rows }]
			});
			console.log(formatDiff(rows));
			console.log(`report: ${relative(process.cwd(), report)}`);
			return 0;
		}
		case 'perf': {
			const urls = o.url ?? [];
			if (!urls.length) throw new Error('perf needs --url (twice or more to compare)');
			const labels = o.label?.length === urls.length ? o.label : urls.map((u) => u.replace(/^https?:\/\//, ''));
			const suite = await loadSuite(list(o.suite)[0] ?? 'main');
			const probes = selectProbes(suite, list(o.only));
			const browser = await launch();
			let result;
			try {
				result = await runPerf({ browser, urls, labels, runs: int(o.runs, 5), cpu: int(o.cpu, 4), probes, path: suite.path, builds: o.build ?? [], calls: !!o.calls, tab: true });
			} finally {
				await browser.close();
			}
			const out = resolve(o.out ?? join(qaDir(repo), 'perf', `${stamp()}.json`));
			mkdirSync(dirname(out), { recursive: true });
			writeFileSync(out, JSON.stringify(result, null, 1));
			console.log(formatPerf(result));
			console.log(`json: ${relative(process.cwd(), out)}`);
			return 0;
		}
		case 'budget': {
			const dir = o.build?.[0] ?? 'build';
			if (!existsSync(join(dir, '__preview.html'))) throw new Error(`budget needs a preview build: no ${join(dir, '__preview.html')} (APRON_PREVIEW=1 npm run build)`);
			const suite = await loadSuite('main');
			// `--shard 2/3`: this machine's share of the probes, checked against the same baseline; the first also
			// checks the bundle's size.
			const [index, count] = o.shard ? String(o.shard).split('/').map(Number) : [1, 1];
			if (!(Number.isInteger(index) && Number.isInteger(count) && index >= 1 && index <= count)) throw new Error(`--shard takes <index>/<count>, e.g. 2/3, not ${o.shard}`);
			if (o.update && (count > 1 || o.only)) throw new Error('--update rewrites the whole baseline: run it without --shard or --only');
			const probes = shardOf(selectProbes(suite, list(o.only)).filter((p) => p.budget !== false), index, count);
			if (!probes.length) throw new Error(`shard ${index}/${count} has no probes to check`);
			// Every count comes out the same run after run but a load's JS calls, which now and then step up for one run
			// (+1 to +9%): so one run decides, and a probe over budget runs --recheck more times and its medians decide.
			// A baseline (--update) takes the median of 3 from the start.
			const runs = int(o.runs, o.update ? 3 : 1);
			const recheck = int(o.recheck, 2);
			const cpu = int(o.cpu, 4);
			const path = join(repo, 'scripts/qa/perf-budget.json');
			const budget = readBudget(path);
			const server = await serveDir(dir);
			const browser = await launch();
			let result;
			const started = Date.now();
			try {
				// A Chromium other than the baseline's counts differently (one version to the next moves style recalcs
				// by a few per probe), so the check runs only on the baseline's.
				// With --out the counts are still written, to diff between machines, but not checked.
				if (!o.update && !o.out && budget.chromium && budget.chromium !== browser.version())
					throw new Error(`the baseline was recorded on Chromium ${budget.chromium}, this is ${browser.version()}: install playwright-core's build (\`npx playwright-core install chromium\`), or after upgrading Playwright, record a new baseline with --update`);
				// On the fake clock, so what lands in a window doesn't follow the machine's speed, and under reduced
				// motion, so an animation's layouts don't count once per frame drawn.
				const options = { browser, urls: [server.url], labels: ['now'], cpu, reducedMotion: 'reduce', path: suite.path, chunkBuilds: [dir], calls: true, clock: 'fake' };
				result = await runPerf({ ...options, runs, probes, builds: index === 1 ? [dir] : [] });
				const over = new Set(compareBudget(countsOf(result, probes), budget).filter((r) => r.status === 'over').map((r) => r.probe));
				const again = o.update ? [] : probes.filter((p) => over.has(p.name));
				if (again.length && recheck > 0) {
					console.log(`over budget after ${runs} run${runs > 1 ? 's' : ''}: ${again.map((p) => p.name).join(', ')}; ${recheck} more run${recheck > 1 ? 's' : ''} of each, judged by the median`);
					const extra = await runPerf({ ...options, runs: recheck, probes: again });
					for (const p of again) {
						const side = result.probes[p.name].now;
						side.samples.push(...extra.probes[p.name].now.samples);
						side.stats = stats(side.samples);
					}
				}
			} finally {
				await browser.close();
				await server.close();
			}
			const counts = countsOf(result, probes);
			if (o.out) {
				console.log(`${formatSamples(samplesOf(result, probes))}\n`);
				const out = resolve(o.out);
				mkdirSync(dirname(out), { recursive: true });
				const meta = { calls: true, clock: 'fake', runs, cpu, shard: `${index}/${count}`, seconds: Math.round((Date.now() - started) / 1000), chromium: browser.version(), cpus: cpus().length, cpuModel: cpus()[0]?.model, loadavg: result.loadavg };
				writeFileSync(out, `${JSON.stringify({ ...meta, probes: samplesOf(result, probes), bundle: counts.bundle }, null, 1)}\n`);
				console.log(`json: ${relative(process.cwd(), out)}`);
			}
			if (o.update && o.changed && budget.chromium && budget.chromium !== browser.version())
				throw new Error(`--changed keeps counts the baseline recorded on Chromium ${budget.chromium}, and this is ${browser.version()}: record the whole baseline with --update`);
			if (o.update) {
				// --changed: only what moved past its slack, or is new, takes this run's count.
				writeBudget(path, o.changed ? changedOnly(counts, budget) : counts, { runs, cpu, chromium: browser.version() });
				console.log(`wrote ${relative(process.cwd(), path)}${o.changed ? ' (only the counts that moved past their slack, and new ones)' : ''}`);
				return 0;
			}
			if (budget.chromium && budget.chromium !== browser.version()) {
				console.log(`Not checked: the baseline was recorded on Chromium ${budget.chromium}, this is ${browser.version()}.`);
				return 1;
			}
			const rows = compareBudget(counts, budget);
			const over = rows.filter((r) => r.status === 'over');
			let verdict = '';
			if (over.length) verdict = `${over.length} over budget:\n${over.map((r) => `  ${r.probe} ${r.metric}: ${r.value} (baseline ${r.base}, limit ${Math.round(r.limit * 10) / 10})`).join('\n')}\nIf that cost is meant, run \`npm run qa -- budget --update --changed\` and commit scripts/qa/perf-budget.json with the change.`;
			else if (rows.some((r) => r.status === 'under')) verdict = 'Some counts are well under budget: `npm run qa -- budget --update --changed` locks the gain in.';
			else verdict = 'Within budget.';
			// The whole report kept, so a console cut short (piped to `tail`, or scrolled away) doesn't mean running it again.
			const report = join(repo, '.qa/budget', count > 1 ? `report-${index}of${count}.txt` : 'report.txt');
			mkdirSync(dirname(report), { recursive: true });
			const rechecked = probes.filter((p) => result.probes[p.name].now.samples.length > runs).map((p) => p.name);
			const header = `qa budget, ${new Date().toISOString()}: ${probes.length} probes${o.only ? ` (--only ${o.only})` : ''}, shard ${index}/${count}, ${runs} run${runs > 1 ? 's' : ''}${rechecked.length ? ` (${runs + recheck} of ${rechecked.join(', ')})` : ''}, build ${dir}`;
			writeFileSync(report, `${header}\n\n${formatBudget(rows)}\n\n${verdict}\n`);
			console.log(formatBudget(rows));
			// Last, where `tail` sees it: the table lists the counts over budget first.
			console.log(`\n${verdict}\nreport: ${relative(process.cwd(), report)}`);
			return over.length ? 1 : 0;
		}
		case 'startup-budget': {
			const dir = o.build?.[0] ?? 'build';
			const path = join(repo, 'scripts/qa/perf-budget.json');
			const { files, split, counts } = productionStartup(dir);
			const size = new Map(split.files.map((f) => [f.file, f]));
			const kb = (n) => `${(n / 1024).toFixed(1)} KB`.padStart(9);
			const row = (f) => `  ${kb(size.get(f)?.brotli ?? 0)}  ${size.get(f)?.kept ? 'kept   ' : 'fetched'}  ${f}`;
			console.log(`${files.length} files at startup (brotli; after a deploy, kept from the service worker's cache or fetched again):\n${files.map(row).join('\n')}\n`);
			const cached = Math.round((counts.startupJsBrotliKB - counts.startupAppJsBrotliKB) * 10) / 10;
			console.log(`After a deploy that changes only the app's own code (the best case), a returning visitor's load takes ${cached} KB of its ${counts.startupJsBrotliKB} KB from the service worker's cache (${Math.round((cached / counts.startupJsBrotliKB) * 100)}%) and fetches ${counts.startupAppJsBrotliKB} KB.\n`);
			const later = split.files.filter((f) => !files.includes(f.file));
			console.log(`${later.length} more files, loaded on demand (the service worker installs them all): ${later.filter((f) => !f.kept).length} fetched again after a deploy, ${later.filter((f) => f.kept).length} kept\n`);
			if (o.update) {
				// --changed: only what moved past its slack, or is new, takes this build's count.
				writeProduction(path, o.changed ? changedOnly({ probes: {}, production: counts }, readBudget(path)).production : counts);
				console.log(`wrote the production row of ${relative(process.cwd(), path)}${o.changed ? ' (only the counts that moved past their slack, and new ones)' : ''}`);
				return 0;
			}
			const rows = compareBudget({ probes: {}, production: counts }, readBudget(path));
			console.log(formatBudget(rows));
			const over = rows.filter((r) => r.status === 'over');
			if (over.length) console.log(`\n${over.length} over budget. If that cost is meant, run \`npm run qa -- startup-budget --update --changed\` and commit scripts/qa/perf-budget.json with the change.`);
			else if (rows.some((r) => r.status === 'under' || r.status === 'new')) console.log('\nSome counts are new or well under budget: `npm run qa -- startup-budget --update --changed` records them.');
			return over.length || rows.some((r) => r.status === 'new') ? 1 : 0;
		}
		case 'budget-diff': {
			const [a, b] = o._;
			if (!a || !b) throw new Error('budget-diff needs two files written by `budget --out`');
			const [ja, jb] = [a, b].map((f) => JSON.parse(readFileSync(f, 'utf8')));
			for (const [f, j] of [[a, ja], [b, jb]]) if (!j.probes || !j.shard) throw new Error(`${f} wasn't written by \`budget --out\``);
			for (const [name, j] of [['a', ja], ['b', jb]]) console.log(`${name}: ${j.clock ?? 'wall'} clock${j.calls ? ', calls' : ''}, cpu ${j.cpu}, ${j.runs} runs, shard ${j.shard}, ${j.chromium}, ${j.cpus}x ${j.cpuModel}, ${j.seconds}s`);
			console.log(diffSamples(ja, jb).text);
			return 0;
		}
		case 'prof': {
			const urls = o.url ?? [];
			if (urls.length < 2) throw new Error('prof needs two --url');
			const browser = await launch();
			try {
				const totals = await runProfile({ browser, urls, runs: int(o.runs, 6), cpu: int(o.cpu, 4) });
				console.log(formatProfile(urls, totals));
			} finally {
				await browser.close();
			}
			return 0;
		}
		case 'startup': {
			const protocols = list(o.http).length ? list(o.http) : ['1.1'];
			if (protocols.some((p) => p !== '1.1' && p !== '2')) throw new Error('--http is 1.1 or 2 (repeat it to compare both)');
			const visit = o.visit ?? 'repeat';
			const builds = (o.build ?? []).map((dir) => {
				if (!existsSync(join(dir, '__preview.html'))) throw new Error(`startup needs preview builds: no ${join(dir, '__preview.html')} (APRON_PREVIEW=1 npm run build)`);
				return { dir, changing: visit === 'deploy' ? cacheSplit(dir).changing : undefined };
			});
			if (visit === 'deploy' && o.url?.length) throw new Error('--visit deploy needs --build: it reads which files a deploy renames from the build');
			if (!builds.length && !o.url?.length) throw new Error('startup needs --build or --url (twice or more to compare)');
			const names = o.label?.length === builds.length + (o.url?.length ?? 0) ? o.label : [...builds.map((b) => b.dir), ...(o.url ?? [])];
			// Each build over each protocol asked for; a --url as it is.
			const targets = [];
			for (const [i, build] of builds.entries())
				for (const p of protocols) targets.push({ build, http2: p === '2', label: protocols.length > 1 ? `${names[i]} HTTP/${p}` : names[i], changing: build.changing });
			for (const [i, url] of (o.url ?? []).entries()) targets.push({ url, label: names[builds.length + i] });
			const servers = await Promise.all(targets.filter((t) => t.build).map(async (t) => Object.assign(t, { server: await serveDir(t.build.dir, { compress: true, http2: t.http2 }) })));
			const browser = await launch({ insecure: targets.some((t) => t.http2) });
			let result;
			try {
				result = await runStartup({ browser, urls: targets.map((t) => t.url ?? t.server.url), labels: targets.map((t) => t.label), changing: targets.map((t) => t.changing), runs: int(o.runs, 7), cpu: int(o.cpu, 4), net: o.net ?? 'none', visit, device: o.device ?? 'phone', rttMs: int(o.rtt, 0), busy: !!o.busy });
			} finally {
				await browser.close();
				await Promise.all(servers.map((t) => t.server.close()));
			}
			const out = resolve(o.out ?? join(qaDir(repo), 'startup', `${stamp()}.json`));
			mkdirSync(dirname(out), { recursive: true });
			writeFileSync(out, JSON.stringify(result, null, 1));
			console.log(`${result.visit} visit, ${result.device}, network ${result.net}${result.rttMs ? `, server round trip ${result.rttMs} ms` : ''}${result.busy ? ', busy account' : ''}; times in ms from navigation, sizes in KB as sent`);
			console.log(formatPerf(result));
			console.log(`json: ${relative(process.cwd(), out)}`);
			return 0;
		}
		case 'sheet': {
			const [spec] = o._;
			if (!spec) throw new Error('sheet needs a spec file (see scripts/qa/README.md)');
			const out = resolve(o.out ?? spec.replace(/\.json$/, '') + '.png');
			const browser = await launch();
			try {
				await renderSheet(browser, spec, out);
			} finally {
				await browser.close();
			}
			console.log(`sheet: ${relative(process.cwd(), out)}`);
			return 0;
		}
		case 'serve': {
			const [dir] = o._;
			if (!dir) throw new Error('serve needs a build directory');
			const s = await serveDir(dir, { port: int(o.port, 0) });
			console.log(`serving ${dir} at ${s.url}/__preview (Ctrl-C stops)`);
			await new Promise(() => {});
			return 0;
		}
		case 'contract': {
			const dir = interopDir(repo, o.from);
			if (!dir) throw new Error('no interop suite found: pass --from <apron-server-go>/tests/interop or set APRON_INTEROP_DIR');
			const out = join(repo, 'e2e', 'interop-contract.json');
			const text = `${JSON.stringify({ from: 'apron-server-go/tests/interop', ...extractInteropContract(dir) }, null, '\t')}\n`;
			const counts = (c) => `${Object.keys(c.testIds).length} test ids, ${Object.keys(c.names).length} names, ${Object.keys(c.selectors).length} selectors`;
			if (o.check) {
				const same = existsSync(out) && readFileSync(out, 'utf8') === text;
				console.log(same ? `${relative(process.cwd(), out)} is current with ${dir}` : `${relative(process.cwd(), out)} is stale: run \`npm run qa -- contract --from ${dir}\``);
				return same ? 0 : 1;
			}
			writeFileSync(out, text);
			console.log(`${relative(process.cwd(), out)}: ${counts(JSON.parse(text))}, from ${dir}`);
			return 0;
		}
		case 'suites': {
			for (const name of suiteNames()) {
				const suite = await loadSuite(name);
				console.log(`${name}: ${expand(suite).length} jobs — ${suite.scenes.length} scenes × ${Object.keys(suite.viewports).join('/')} × ${suite.themes.join('/')}${suite.interactions.length ? `; perf probes: ${suite.interactions.map((p) => p.name).join(', ')}` : ''}`);
				if (suite.description) console.log(`  ${suite.description}`);
			}
			return 0;
		}
		case 'clean': {
			const target = o.all ? qaDir(repo) : join(qaDir(repo), 'snap');
			if (existsSync(target)) rmSync(target, { recursive: true, force: true });
			console.log(`removed ${relative(process.cwd(), target)}`);
			return 0;
		}
		case undefined:
		case 'help':
		case '--help':
		case '-h':
			console.log(HELP);
			return 0;
		default:
			console.error(`unknown command ${command}\n\n${HELP}`);
			return 2;
	}
}

main().then(
	(code) => process.exit(code),
	(e) => {
		console.error(`qa: ${e instanceof Error ? e.message : e}`);
		if (process.env.QA_DEBUG) console.error(e);
		process.exit(1);
	}
);
