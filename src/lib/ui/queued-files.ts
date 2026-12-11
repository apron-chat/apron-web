/**
 * A queued message's files (`QueuedMessage.files`): kept on this device until written, and the sequence that posts
 * the message and writes them, from wherever it got to (`sendWithFiles`). Loaded on demand, once a message with files
 * is queued or recalled.
 *
 * An upload's write URL comes only in the answer to the request that made its embed (§4.8.3), and is written once.
 * So a message with files goes as one request (`id`), which the server does once (§1.2), and its answer, or the same
 * request's again while the write is still to be had, gives each write; one lost, spent unfinished or expired is made
 * anew by a save of the message that attaches the file again in place of its pending embed (`reattachUploads`), at
 * most REATTACH_TRIES times. The posted message's id and its files' embeds are kept with it (`posted`), so a reload
 * goes on from there.
 */
import type { ChatClient } from '$lib/protocol/client';
import { RequestTimeout } from '$lib/protocol/client-internals';
import type { SendOptions, UploadFile } from '$lib/protocol/client-types';
import { uploadEmbeds, WriteError } from '$lib/protocol/embeds';
import { isJsonObject, type JsonObject, type MessageBody, type MessageRecord } from '$lib/protocol/types';
import { runStore } from './idb';
import { noteQueuedFilesKept, type QueuedEdit, type QueuedFile, type QueuedMessage, type QueuedPosting } from './storage';

const DB = 'apron-outbox';
const STORE = 'files';
/** How often a message's files may be attached again before it waits for you: each starts an upload, which counts against your daily uploads. */
export const REATTACH_TRIES = 3;
/** How long a request's answer may be had again by sending it again (the server's dedup window, 24 h on the reference server); less, to be safe. */
const SAME_REQUEST_MS = 20 * 3_600_000;
/** The most queued files may hold on this device, all together. */
export const QUEUED_FILES_MAX_BYTES = 100 * 1024 * 1024;
/** How old a kept file no queue names must be before it goes: a queue's own write may still be on its way (`DraftKeeper` saves within a second). */
const ORPHAN_MS = 5 * 60_000;

/** The files this visit has, by key: those queued here, and those read back. Kept or not, they're here until written or taken back. */
const held = new Map<string, Blob>();
/** Each held image's object URL, to show it in its message's place until it's written. */
const previews = new Map<string, string>();
/** Keys let go (`dropFiles`): a read of one still on its way is not held, nor shown, after it. */
const dropped = new Set<string>();

const run = <T>(mode: IDBTransactionMode, step: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => runStore(DB, STORE, mode, step);

/**
 * Holds `files` for queued message `actionId`, and keeps them on this device too where `persist` (drafts are kept):
 * what the queue names them by. Held at once; kept once `kept` settles, which fails where the device won't keep them
 * (they stay held for this visit).
 */
export function holdFiles(actionId: string, files: readonly UploadFile[], persist: boolean): { files: QueuedFile[]; kept: Promise<void> } {
	const queued = files.map(({ file, title, width, height }, index): QueuedFile => {
		const key = `${actionId}/${index}`;
		held.set(key, file);
		return { key, title: title || file.name, type: file.type, size: file.size, ...(width && height ? { width, height } : {}) };
	});
	if (persist && queued.length) noteQueuedFilesKept(true);
	const kept = persist
		? Promise.all(queued.map(({ key }) => run('readwrite', (store) => store.put({ blob: held.get(key), at: Date.now() }, key)))).then(() => undefined)
		: Promise.resolve();
	return { files: queued, kept };
}

/** The file kept under `key`: held this visit, else read back from this device. */
async function blobOf(key: string): Promise<Blob | undefined> {
	const blob = held.get(key);
	if (blob) return blob;
	try {
		const kept = (await run('readonly', (store) => store.get(key))) as { blob?: unknown } | undefined;
		// Let go meanwhile: not held again.
		if (dropped.has(key)) return undefined;
		if (kept?.blob instanceof Blob) {
			held.set(key, kept.blob);
			return kept.blob;
		}
	} catch {
		// Not readable: as not kept.
	}
	return undefined;
}

/** An image file's object URL, to show it in place until it's written: made once, kept until the file goes. */
export async function previewOf(file: QueuedFile): Promise<string | undefined> {
	if (!file.type.startsWith('image/')) return undefined;
	const made = previews.get(file.key);
	if (made) return made;
	const blob = await blobOf(file.key);
	if (!blob || previews.has(file.key) || dropped.has(file.key)) return previews.get(file.key);
	const url = URL.createObjectURL(blob);
	previews.set(file.key, url);
	return url;
}

/** A queued file as it was held, with its title and size: undefined if it's gone from this device. */
async function fileOf({ key, title, type, width, height }: QueuedFile): Promise<UploadFile | undefined> {
	const blob = await blobOf(key);
	return blob && { file: new File([blob], title, { type }), title, ...(width && height ? { width, height } : {}) };
}

/** The files to write, each with its preview: undefined if any is gone from this device. */
async function uploadFiles(files: readonly QueuedFile[]): Promise<UploadFile[] | undefined> {
	const read = await Promise.all(files.map(async (queued) => {
		const file = await fileOf(queued);
		const preview = file && (await previewOf(queued));
		return file && (preview ? { ...file, preview } : file);
	}));
	return read.every((each) => each !== undefined) ? read : undefined;
}

/** Lets `files` go: written, discarded, or taken back into the composer (which holds them itself). */
export function dropFiles(files: readonly QueuedFile[]): void {
	for (const { key } of files) {
		dropped.add(key);
		held.delete(key);
		const url = previews.get(key);
		// After a moment: what showed it may still be drawn until the server's own copy replaces it.
		if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000);
		previews.delete(key);
		run('readwrite', (store) => store.delete(key)).catch(() => undefined);
	}
}

/** The queued files as they were held, to go back into the composer (Edit). */
export async function filesBack(files: readonly QueuedFile[]): Promise<UploadFile[]> {
	return (await Promise.all(files.map(fileOf))).filter((file) => file !== undefined);
}

/**
 * Forgets the kept files no queue names (`live`, every queued file's key on this device), once old enough not to be
 * one still being saved: those of a message that went, or was taken back, as the page was left. None left, there's
 * nothing to look through next time (`queuedFilesKept`). `now`: the queues kept here were forgotten (Clear, a
 * sign-out that doesn't keep history, Retention's Don't keep): every file they don't name goes at once, those of
 * this visit too, which it still holds for as long as it lasts.
 */
export async function sweepFiles(live: ReadonlySet<string>, now = false): Promise<void> {
	try {
		const all = (await run('readonly', (store) => store.getAllKeys())).filter((key): key is string => typeof key === 'string');
		const old = now ? Infinity : Date.now() - ORPHAN_MS;
		let left = 0;
		for (const key of all) {
			if (live.has(key) || (held.has(key) && !now)) {
				left += 1;
				continue;
			}
			const kept = (await run('readonly', (store) => store.get(key))) as { at?: unknown } | undefined;
			const at = kept?.at;
			if (typeof at !== 'number' || at < old) await run('readwrite', (store) => store.delete(key));
			else left += 1;
		}
		if (!left) noteQueuedFilesKept(false);
	} catch {
		// Not readable: nothing to sweep.
	}
}

/** What `sendWithFiles` asks of the page. */
export interface FilesHost {
	readonly chat: ChatClient;
	/** The action as it now is, with where its files got to: kept in its place in the queue. */
	update(action: QueuedMessage | QueuedEdit): void;
	/** The message `messageId`, loaded back to if it isn't loaded: undefined if it can't be. */
	message(messageId: string): Promise<MessageRecord | undefined>;
}

/** The upload embeds a result lists, in order: each with its write, where one is to be had. */
function uploadsIn(result: JsonObject): Array<{ embedId: string; writeUrl?: string }> {
	return (Array.isArray(result.embeds) ? result.embeds : []).flatMap((embed) =>
		isJsonObject(embed) && embed.kind === 'upload' && typeof embed.embed_id === 'string'
			? [{ embedId: embed.embed_id, ...(typeof embed.write_url === 'string' ? { writeUrl: embed.write_url } : {}) }]
			: []);
}

/** A write that failed for good (the file itself refused: too large, a type not taken), rather than one to make anew. */
function refusedFile(cause: unknown): boolean {
	return cause instanceof WriteError && (cause.status === 413 || cause.status === 415 || cause.status === 411);
}

/** Files being written: one refused is a refusal; one spent unfinished is attached again on the next try. */
async function writing(written: Promise<void>): Promise<void> {
	try {
		await written;
	} catch (cause) {
		if (refusedFile(cause)) throw cause;
		throw new RequestTimeout('upload');
	}
}

/**
 * Posts `action` to `roomId` with its files and writes them, going on from where it got to (`posted`): settles once
 * every file is written. An edit is saved with them added after the embeds it keeps, and goes on as a message would. A file gone from this device, or refused, is a refusal (it waits for you); anything else is
 * a try to make again in a moment (`RequestTimeout`), the connection's loss as the connection's.
 */
export async function sendWithFiles(host: FilesHost, roomId: string, action: QueuedMessage | QueuedEdit, options: SendOptions): Promise<unknown> {
	const { chat } = host;
	const files = action.files?.length ? await uploadFiles(action.files) : undefined;
	if (!files) throw new Error('The attached file is no longer on this device');
	let posted: QueuedPosting | undefined = action.posted;
	const save = (next: QueuedPosting) => {
		posted = next;
		host.update({ ...action, posted: next });
	};
	/** Each file's write, where one is to be had now, by its embed. */
	const writes = new Map<string, string>();
	// Posted as this request, or posting it: the request again, which the server does once, gives each write still to be
	// had. Not once a write from it was tried: that one's spent, and a server answering the request again as it first
	// did would give it again, so what's unwritten is attached again instead.
	if (!posted || (posted.request === action.id && !posted.wrote && posted.at > Date.now() - SAME_REQUEST_MS)) {
		const result = action.kind === 'edit'
			? await chat.editMessage(action.target, action.text, undefined, { ...action.edits, added: uploadEmbeds(files) }, action.mentions, action.id).promise
			: await chat.send(roomId, action.text, 'markdown', { ...options, embeds: [...(options.embeds ?? []), ...uploadEmbeds(files)], requestId: action.id }).promise;
		const listed = uploadsIn(result).slice(-files.length);
		if (!posted) {
			const id = action.kind === 'edit' ? action.target : result.message_id;
			if (typeof id !== 'string') throw new Error('The server didn’t accept the attachment');
			// Posted, whatever it listed: noted first, so it's never posted again. A file it didn't list is attached again below.
			const embeds = listed.length === files.length ? listed.map((each) => each.embedId) : files.map(() => '');
			save({ message: id, request: action.id, embeds, at: Date.now() });
		}
		if (listed.length === files.length) for (const { embedId, writeUrl } of listed) if (writeUrl) writes.set(embedId, writeUrl);
	}
	const at = posted as QueuedPosting;
	// What each file's embed is now: written (its `url`), to write, or to attach again.
	const toWrite: Array<UploadFile & { embedId: string; writeUrl: string }> = [];
	const again: number[] = [];
	const unwritten = (message: MessageRecord | undefined, embedId: string) => {
		const embed = message?.body?.embeds?.find((each) => each.embed_id === embedId);
		return !embed?.url;
	};
	let message = writes.size === files.length ? undefined : await host.message(at.message);
	// Deleted since, with its text (an edit's always had some, or another embed): nothing to attach to.
	if (message?.deleted && (action.kind === 'edit' || action.text.trim())) return {};
	at.embeds.forEach((embedId, index) => {
		const writeUrl = writes.get(embedId);
		if (writeUrl) toWrite.push({ ...files[index], embedId, writeUrl });
		else if (!message || unwritten(message, embedId)) again.push(index);
	});
	if (toWrite.length) {
		save({ ...(posted as QueuedPosting), wrote: true });
		await writing(chat.writeFiles(toWrite));
	}
	if (!again.length) return {};
	if (!message) message = await host.message(at.message);
	if (!message) throw new RequestTimeout('message');
	const tries = at.reattached ?? 0;
	if (tries >= REATTACH_TRIES) throw new Error('The file didn’t upload');
	save({ ...(posted as QueuedPosting), reattached: tries + 1 });
	// Every pending upload of it but those just written is one whose write is lost (only this tab sends its queue):
	// left out, so the server lets it go.
	const written = new Set(toWrite.map((each) => each.embedId));
	const stale = (message.body?.embeds ?? []).flatMap((embed) => (embed.kind === 'upload' && !embed.url && embed.embed_id && !written.has(embed.embed_id) ? [embed.embed_id] : []));
	const body: MessageBody = { text: action.text, format: 'markdown', ...(action.mentions?.length ? { mentions: action.mentions } : {}), ...(options.embeds?.length ? { embeds: options.embeds } : {}) };
	const attaching = again.map((index) => files[index]);
	const { sent, uploaded } = chat.reattachUploads(at.message, stale, attaching, body);
	const result = await sent;
	const listed = uploadsIn(result).filter((each) => each.writeUrl).slice(-attaching.length);
	if (listed.length === attaching.length) {
		const embeds = [...(posted as QueuedPosting).embeds];
		again.forEach((index, place) => (embeds[index] = listed[place].embedId));
		save({ ...(posted as QueuedPosting), embeds });
	}
	await writing(uploaded);
	return {};
}
