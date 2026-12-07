import { loadavg } from 'node:os';

const READY = '[data-testid=message-list] .ap-msg';

/** Networks to emulate: Chrome DevTools' presets' latency and download rate (Mbit/s). */
export const NETWORKS = {
	none: undefined,
	'4g': { latency: 150, down: 9 },
	'3g': { latency: 562.5, down: 1.44 }
};

/** Screens to load on: a laptop, and a phone (which hides the member list and, with a room open, the sidebar). */
export const DEVICES = {
	desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
	phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
};

/** The preview's busy account, as the `-busy` perf probes load it (scripts/qa/suites/main.js). */
export const BUSY = { manyRooms: 40, filler: { general: 1500 } };

/**
 * How long the preview takes to show its first messages, for several URLs, strictly interleaved (AB, BA, …), with
 * the CPU and network throttled: in wall time, so read the spread, and compare builds rather than trust one number.
 *
 * `visit`: `repeat` loads the page once unthrottled so its service worker installs and caches the app, then
 * measures a second load in the same profile, as most visits to an installed app are (nothing but the server's
 * data crosses the network); `first` blocks the service worker and starts from an empty cache; `deploy` is a repeat
 * visit after a deploy that changed the app's own code: before the measured load, the service worker's caches drop
 * each file a deploy renames (`changing`, per URL: `cacheSplit`'s), so those come from the network and the rest from
 * the cache: the best case, a deploy that changes only the app's own code (see `cacheSplit`). A real deploy's new
 * service worker also fetches what changed in the background, at low priority, while the page loads: not played here.
 * `rttMs` plays a server round trip in the preview's in-memory socket (`PreviewKnobs.rttMs`), so the load's waits on
 * the server count; without it the server answers at once, which no real one does.
 *
 * Reports `ready` (the first message in the DOM: the `apron:first-messages` mark), first contentful paint, each
 * `apron:*` startup mark (`$lib/startup-marks`), long-task time, and the main thread's script and task time. And what
 * the load fetched until then: `requests`, and the KB it took from the network (`networkKB`) and from the service
 * worker's cache (`cachedKB`), each file at its size as sent (brotli for text, as served).
 * `--build` serves brotli as a CDN does, over HTTP/1.1, where a first visit's parallel requests queue six at a time,
 * or over HTTP/2 (`serveDir`'s `http2`), as a CDN serves it.
 */
export async function runStartup({ browser, urls, labels = urls, changing = [], runs = 7, cpu = 4, net = 'none', visit = 'repeat', device = 'phone', rttMs = 0, busy = false, path = '/__preview', log = console.log }) {
	if (!(net in NETWORKS)) throw new Error(`--net is one of ${Object.keys(NETWORKS).join(', ')}`);
	if (!DEVICES[device]) throw new Error(`--device is one of ${Object.keys(DEVICES).join(', ')}`);
	if (!['repeat', 'first', 'deploy'].includes(visit)) throw new Error('--visit is repeat, first or deploy');
	if (visit === 'deploy' && urls.some((_, i) => !changing[i])) throw new Error('--visit deploy needs, for each URL, the files a deploy renames');
	const network = NETWORKS[net];
	const knobs = { ...(busy ? BUSY : {}), ...(rttMs ? { rttMs } : {}) };
	const samples = Object.fromEntries(labels.map((l) => [l, []]));
	const start = loadavg();
	for (let run = 0; run < runs; run++) {
		const order = urls.map((_, i) => (i + run) % urls.length);
		for (const i of order) samples[labels[i]].push(await measure(browser, new URL(path, urls[i]).href, { cpu, network, visit, device, knobs, changing: changing[i] }));
		log(`startup run ${run + 1}/${runs} done`);
	}
	const name = `${visit}-${device}${net === 'none' ? '' : `-${net}`}${rttMs ? `-rtt${rttMs}` : ''}${busy ? '-busy' : ''}`;
	const probes = { [name]: Object.fromEntries(labels.map((l) => [l, { stats: stats(samples[l]), samples: samples[l] }])) };
	return { labels, runs, cpu, net, visit, device, rttMs, busy, loadavg: { start, end: loadavg() }, probes };
}

/** Each file's size as served (`content-length`: brotli for text), by URL, across runs. */
const sizes = new Map();

async function measure(browser, url, { cpu, network, visit, device, knobs, changing }) {
	const context = await browser.newContext({ ...DEVICES[device], colorScheme: 'dark', serviceWorkers: visit === 'first' ? 'block' : 'allow' });
	try {
		await context.addInitScript((knobs) => {
			const w = /** @type {any} */ (window);
			if (Object.keys(knobs).length) w.__APRON_PREVIEW__ = knobs;
			w.__longtasks = [];
			new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__longtasks.push({ start: e.startTime, duration: e.duration }))).observe({ type: 'longtask', buffered: true });
		}, knobs);
		if (visit !== 'first') {
			// The first visit installs the service worker, which caches every file of the build before it activates.
			const first = await context.newPage();
			await first.goto(url);
			await first.waitForSelector(READY, { timeout: 30000 });
			await first.evaluate(async () => {
				await navigator.serviceWorker?.ready;
			});
			// A deploy renames these: the cache has none of them under their new names.
			if (visit === 'deploy')
				await first.evaluate(async (names) => {
					const renamed = new Set(names);
					for (const key of await caches.keys()) {
						const cache = await caches.open(key);
						for (const request of await cache.keys()) if (renamed.has(new URL(request.url).pathname.split('/').pop() ?? '')) await cache.delete(request);
					}
				}, changing);
			await first.close();
		}
		const page = await context.newPage();
		const cdp = await context.newCDPSession(page);
		await cdp.send('Performance.enable');
		await cdp.send('Network.enable');
		/** Where each response came from: the service worker's cache, or the network (through it or not). */
		const sources = new Map();
		cdp.on('Network.responseReceived', ({ response }) => {
			if (!/^https?:/.test(response.url)) return;
			const cached = response.fromServiceWorker ? response.serviceWorkerResponseSource === 'cache-storage' : response.fromDiskCache || response.fromPrefetchCache;
			sources.set(response.url, cached ? 'cache' : 'network');
		});
		if (network) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: network.latency, downloadThroughput: (network.down * 1024 * 1024) / 8 * 0.9, uploadThroughput: (0.675 * 1024 * 1024) / 8 * 0.9 });
		if (visit === 'first') await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
		await page.goto(url, { waitUntil: 'commit' });
		await page.waitForSelector(READY, { timeout: 60000 });
		// The marks after the first messages (a paint) land a frame later.
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0))));
		const m = await page.evaluate(() => {
			const w = /** @type {any} */ (window);
			const marks = Object.fromEntries(performance.getEntriesByType('mark').filter((e) => e.name.startsWith('apron:')).map((e) => [e.name.slice(6), e.startTime]));
			const ready = marks['first-messages'];
			return {
				ready,
				fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
				marks,
				longTaskMs: w.__longtasks.filter((t) => ready === undefined || t.start < ready).reduce((n, t) => n + t.duration, 0),
				fromCache: performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).every((r) => r.transferSize === 0),
				sw: Boolean(navigator.serviceWorker?.controller)
			};
		});
		if (visit !== 'first' && !m.sw) throw new Error(`${visit} visit: no service worker controls the page (is it a preview build with its service worker?)`);
		const perf = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
		const fetched = [...sources];
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		const unsized = fetched.map(([u]) => u).filter((u) => !sizes.has(u));
		const measured = await page.evaluate((urls) => Promise.all(urls.map(async (u) => [u, Number((await fetch(u, { method: 'HEAD', cache: 'no-store' })).headers.get('content-length') ?? 0)])), unsized);
		for (const [u, n] of measured) sizes.set(u, n);
		const kb = (from) => Math.round(fetched.filter(([, s]) => s === from).reduce((n, [u]) => n + (sizes.get(u) ?? 0), 0) / 102.4) / 10;
		return {
			ready: m.ready,
			fcp: m.fcp,
			...Object.fromEntries(Object.entries(m.marks).filter(([k]) => k !== 'first-messages').map(([k, v]) => [`mark:${k}`, v])),
			longTaskMs: m.longTaskMs,
			scriptMs: perf.ScriptDuration * 1000,
			taskMs: perf.TaskDuration * 1000,
			requests: fetched.length,
			networkKB: kb('network'),
			cachedKB: kb('cache')
		};
	} finally {
		await context.close();
	}
}

/** `median [min–max]` of each metric across samples, in the shape `formatPerf` reads. */
function stats(samples) {
	const keys = [...new Set(samples.flatMap((s) => Object.keys(s)))];
	return Object.fromEntries(keys.map((k) => {
		const v = samples.map((s) => s[k]).filter((x) => typeof x === 'number').sort((a, b) => a - b);
		return [k, v.length ? { median: v[Math.floor(v.length / 2)], min: v[0], max: v[v.length - 1] } : undefined];
	}).filter(([, s]) => s));
}
