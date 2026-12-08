/**
 * How long a page load waits on the network before the service worker answers with the page it cached. A bad
 * connection, which the browser still counts as online, would otherwise hold the app back until the browser gives up
 * on it (tens of seconds); a good one answers well within this.
 */
export const PAGE_WAIT_MS = 3_000;

/**
 * The app's page for a navigation: the network's, so a reload gets the latest deploy, unless it fails or takes longer
 * than `waitMs`, when the cached one (`cached`) answers instead. With nothing cached, the network's, however long it
 * takes. The network's answer, once it comes, is left to the browser's cache as any other: the next load asks again.
 */
export async function pageWithin(network: Promise<Response>, cached: () => Promise<Response | undefined>, waitMs = PAGE_WAIT_MS): Promise<Response> {
	// A late failure, once the cached page has answered, is nobody's to handle.
	network.catch(() => undefined);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<undefined>((resolve) => (timer = setTimeout(resolve, waitMs)));
	try {
		const first = await Promise.race([network, late]);
		if (first) return first;
	} catch {
		// No network: the cached page, if there is one.
	} finally {
		clearTimeout(timer);
	}
	return (await cached()) ?? network.catch(() => Response.error());
}
