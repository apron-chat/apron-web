/**
 * The page's IndexedDB stores (kept views, queued files), each in a database of its own holding one object store,
 * opened for each use and closed after it. `push-store.ts` opens its own the same way: it starts with the app in
 * another chunk, and sharing this with it would add a file to fetch at startup.
 */

/** Where a store is: this browser's IndexedDB, unless a caller passes another. */
export type Databases = Pick<IDBFactory, 'open'>;

/** Opens database `name`, making its one store `store` the first time. */
export function openStore(name: string, store: string, databases: Databases = globalThis.indexedDB): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = databases.open(name, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(store);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

/**
 * One request (`step`) on database `name`'s store `store`, in a transaction of its own: its result, once the
 * transaction has committed. A write can still fail then (no room left for a large file), after its request succeeded.
 */
export async function runStore<T>(name: string, store: string, mode: IDBTransactionMode, step: (store: IDBObjectStore) => IDBRequest<T>, databases?: Databases): Promise<T> {
	const db = await openStore(name, store, databases);
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(store, mode);
			const request = step(transaction.objectStore(store));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onerror = transaction.onabort = () => reject(transaction.error ?? request.error);
		});
	} finally {
		db.close();
	}
}
