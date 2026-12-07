/**
 * Whether the browser has a network, as it says (`navigator.onLine`), now and as it changes: `onchange(true)` when it
 * knows it has none. It can say it's online with no way through (a captive portal, a dead router); it is right
 * about having none, which is all the page reads from it. Returns what stops watching.
 */
export function watchNetwork(onchange: (offline: boolean) => void): () => void {
	const update = (): void => onchange(globalThis.navigator?.onLine === false);
	update();
	globalThis.addEventListener?.('online', update);
	globalThis.addEventListener?.('offline', update);
	return () => {
		globalThis.removeEventListener?.('online', update);
		globalThis.removeEventListener?.('offline', update);
	};
}
