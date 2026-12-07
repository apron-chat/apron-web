/** What the service worker's install needs from the browser, so the rule below can be tested without one. */
export interface PrecacheDeps {
	/** Whether a file is named for its contents (`_app/immutable/`), so the same name holds the same bytes. */
	immutable(path: string): boolean;
	/** The copy the deploys kept before this one hold, newest first; undefined where none does. */
	previous(path: string): Promise<Response | undefined>;
	/** Asks the network for the file, with `headers` (a validator, when a copy is kept). */
	fetch(path: string, headers: Record<string, string>): Promise<Response>;
	/** Keeps a response in this deploy's cache. */
	put(path: string, response: Response): Promise<void>;
}

/** How each file came: `copied` from an older cache unasked, `unchanged` as the server said (304), or `downloaded`. */
export interface PrecacheCounts {
	copied: number;
	unchanged: number;
	downloaded: number;
}

/**
 * Fills a deploy's cache from the deploys kept before it, so a returning visitor's service worker downloads only what
 * changed. A file under `_app/immutable/` is named for its contents: a copy kept under the same name holds the same
 * bytes, so it is copied without asking. Any other file (an icon, the manifest, a prerendered page) keeps its name when
 * its contents change: it is asked for with the kept copy's validator (`If-None-Match`, else `If-Modified-Since`), and
 * the copy kept when the server answers 304 Not Modified. A file with no copy, or no validator, is downloaded.
 *
 * Fails, as `cache.addAll` does, when any file can't be had, so the install fails and the last deploy's worker stays.
 */
export async function precache(paths: Iterable<string>, deps: PrecacheDeps): Promise<PrecacheCounts> {
	const counts: PrecacheCounts = { copied: 0, unchanged: 0, downloaded: 0 };
	await Promise.all([...paths].map(async (path) => {
		const kept = await deps.previous(path);
		if (kept && deps.immutable(path)) {
			await deps.put(path, kept);
			counts.copied++;
			return;
		}
		const etag = kept?.headers.get('etag');
		const modified = kept?.headers.get('last-modified');
		const validator: Record<string, string> = etag ? { 'if-none-match': etag } : modified ? { 'if-modified-since': modified } : {};
		const response = await deps.fetch(path, validator);
		if (response.status === 304 && kept && (etag || modified)) {
			await deps.put(path, kept);
			counts.unchanged++;
			return;
		}
		if (!response.ok) throw new Error(`${path}: ${response.status}`);
		await deps.put(path, response);
		counts.downloaded++;
	}));
	return counts;
}
