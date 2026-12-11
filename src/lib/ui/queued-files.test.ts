import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatClient } from '$lib/protocol/client';
import { RequestTimeout } from '$lib/protocol/client-internals';
import { WriteError } from '$lib/protocol/embeds';
import type { JsonObject, MessageRecord } from '$lib/protocol/types';
import { dropFiles, filesBack, holdFiles, REATTACH_TRIES, sendWithFiles, type FilesHost } from './queued-files';
import type { QueuedEdit, QueuedMessage } from './storage';

let count = 0;
/** What each file held in a test is kept by: done before the clock is moved. */
const keeping: Promise<void>[] = [];

/** A message queued with one image, held for this visit. */
function queued(text = 'look', persist = false): QueuedMessage {
	const id = `m-test-${++count}`;
	const { files, kept } = holdFiles(id, [{ file: new File(['png'], 'shot.png', { type: 'image/png' }), title: 'shot.png', width: 4, height: 3 }], persist);
	keeping.push(kept);
	return { kind: 'message', id, text, at: 1, files };
}

function record(embeds: JsonObject[], extra: Partial<MessageRecord> = {}): MessageRecord {
	return { message_id: 'msg1', log_id: 'msg1', room_id: 'r1', from: { user_id: 'me' }, body: { text: 'look', format: 'markdown', embeds }, ...extra } as MessageRecord;
}

interface Fake {
	host: FilesHost;
	chat: { send: ReturnType<typeof vi.fn>; editMessage: ReturnType<typeof vi.fn>; writeFiles: ReturnType<typeof vi.fn>; reattachUploads: ReturnType<typeof vi.fn> };
	updates: Array<QueuedMessage | QueuedEdit>;
}

function fake(options: { send?: JsonObject; edit?: JsonObject; write?: () => Promise<void>; message?: MessageRecord; reattach?: JsonObject; uploaded?: Promise<void> } = {}): Fake {
	const chat = {
		send: vi.fn(() => ({ promise: Promise.resolve(options.send ?? { message_id: 'msg1', embeds: [{ embed_id: 'e1', kind: 'upload', write_url: 'https://up/e1' }] }) })),
		editMessage: vi.fn(() => ({ promise: Promise.resolve(options.edit ?? { message_id: 'msg0', embeds: [{ embed_id: 'e0', kind: 'upload', url: 'https://f/e0' }, { embed_id: 'e1', kind: 'upload', write_url: 'https://up/e1' }] }) })),
		writeFiles: vi.fn(options.write ?? (() => Promise.resolve())),
		reattachUploads: vi.fn(() => ({ sent: Promise.resolve(options.reattach ?? { embeds: [{ embed_id: 'e2', kind: 'upload', write_url: 'https://up/e2' }] }), uploaded: options.uploaded ?? Promise.resolve() }))
	};
	const updates: Array<QueuedMessage | QueuedEdit> = [];
	const host: FilesHost = { chat: chat as unknown as ChatClient, update: (next) => updates.push(next), message: async () => options.message };
	return { host, chat, updates };
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('sendWithFiles', () => {
	it('posts the message with its files as uploads, as the queued request, notes where it went, and writes them', async () => {
		const action = queued();
		const { host, chat, updates } = fake();
		await expect(sendWithFiles(host, 'r1', action, { replyTo: 'x' })).resolves.toEqual({});
		expect(chat.send).toHaveBeenCalledWith('r1', 'look', 'markdown', { replyTo: 'x', embeds: [{ kind: 'upload', title: 'shot.png' }], requestId: action.id });
		expect(updates.at(-1)?.posted).toMatchObject({ message: 'msg1', request: action.id, embeds: ['e1'] });
		const [written] = chat.writeFiles.mock.calls[0] as [Array<{ embedId: string; writeUrl: string; title: string; width: number; preview?: string }>];
		expect(written).toMatchObject([{ embedId: 'e1', writeUrl: 'https://up/e1', title: 'shot.png', width: 4 }]);
		expect(written[0].preview).toMatch(/^blob:/);
		expect(chat.reattachUploads).not.toHaveBeenCalled();
	});

	it('an edit is saved with its files added after the embeds it keeps, and writes them, its message the one edited', async () => {
		const { files, kept } = holdFiles(`e-test-${++count}`, [{ file: new File(['png'], 'shot.png', { type: 'image/png' }), title: 'shot.png' }], false);
		keeping.push(kept);
		const action: QueuedEdit = { kind: 'edit', id: 'edit-1', at: 1, target: 'msg0', text: 'look again', mentions: ['ada'], edits: { removed: [{ embed_id: 'old', kind: 'upload' }] }, about: { text: 'look' }, files };
		const { host, chat, updates } = fake();
		await expect(sendWithFiles(host, 'r1', action, {})).resolves.toEqual({});
		expect(chat.send).not.toHaveBeenCalled();
		expect(chat.editMessage).toHaveBeenCalledWith('msg0', 'look again', undefined, { removed: [{ embed_id: 'old', kind: 'upload' }], added: [{ kind: 'upload', title: 'shot.png' }] }, ['ada'], 'edit-1');
		expect(updates.at(-1)?.posted).toMatchObject({ message: 'msg0', request: 'edit-1', embeds: ['e1'] });
		expect(chat.writeFiles.mock.calls[0][0]).toMatchObject([{ embedId: 'e1', writeUrl: 'https://up/e1' }]);
	});

	it('goes after the link previews it was sent with', async () => {
		const action = queued();
		const { host, chat } = fake();
		await sendWithFiles(host, 'r1', action, { embeds: [{ kind: 'link', url: 'https://a.example' }] });
		expect(chat.send.mock.calls[0][3].embeds).toEqual([{ kind: 'link', url: 'https://a.example' }, { kind: 'upload', title: 'shot.png' }]);
	});

	it('a write cut short goes again in a moment, its message posted', async () => {
		const action = queued();
		const { host, updates } = fake({ write: () => Promise.reject(new WriteError(403)) });
		await expect(sendWithFiles(host, 'r1', action, {})).rejects.toBeInstanceOf(RequestTimeout);
		expect(updates.at(-1)?.posted).toMatchObject({ message: 'msg1', wrote: true });
	});

	it('a write from the request’s answer tried once: the next try attaches the file again, not writing to it twice', async () => {
		// A server answering the request again as it first did would give the spent write again.
		const base = queued();
		const action = { ...base, posted: { message: 'msg1', request: base.id, embeds: ['e1'], at: Date.now(), wrote: true as const } };
		const { host, chat } = fake({ message: record([{ embed_id: 'e1', kind: 'upload', title: 'shot.png' }]) });
		await sendWithFiles(host, 'r1', action, {});
		expect(chat.send).not.toHaveBeenCalled();
		expect(chat.writeFiles).not.toHaveBeenCalled();
		expect(chat.reattachUploads).toHaveBeenCalledTimes(1);
	});

	it('posted with fewer uploads listed than it had: noted as posted, never posted again, and the file attached again', async () => {
		const action = queued();
		const { host, chat, updates } = fake({ send: { message_id: 'msg1', embeds: [] }, message: record([]) });
		await sendWithFiles(host, 'r1', action, {});
		expect(chat.send).toHaveBeenCalledTimes(1);
		expect(updates[0].posted).toMatchObject({ message: 'msg1', request: action.id, embeds: [''] });
		expect(chat.reattachUploads).toHaveBeenCalledTimes(1);
		expect(updates.at(-1)?.posted?.embeds).toEqual(['e2']);
	});

	it('a file the server refuses is refused', async () => {
		const action = queued();
		const { host } = fake({ write: () => Promise.reject(new WriteError(413)) });
		await expect(sendWithFiles(host, 'r1', action, {})).rejects.toBeInstanceOf(WriteError);
	});

	it('posted, the same request again gives a write still to be had, without saving the message again', async () => {
		const action = { ...queued(), posted: { message: 'msg1', request: '', embeds: ['e1'], at: Date.now() } };
		action.posted.request = action.id;
		const { host, chat } = fake();
		await sendWithFiles(host, 'r1', action, {});
		expect(chat.send).toHaveBeenCalledTimes(1);
		expect(chat.writeFiles.mock.calls[0][0]).toMatchObject([{ embedId: 'e1' }]);
		expect(chat.reattachUploads).not.toHaveBeenCalled();
	});

	it('a write no longer to be had: the file is attached again in place of its pending upload', async () => {
		const base = queued();
		const action = { ...base, posted: { message: 'msg1', request: base.id, embeds: ['e1'], at: Date.now() } };
		const { host, chat, updates } = fake({ send: { message_id: 'msg1', embeds: [{ embed_id: 'e1', kind: 'upload' }] }, message: record([{ embed_id: 'e1', kind: 'upload', title: 'shot.png' }]) });
		await sendWithFiles(host, 'r1', action, {});
		expect(chat.writeFiles).not.toHaveBeenCalled();
		const [messageId, stale, files, body] = chat.reattachUploads.mock.calls[0] as [string, string[], Array<{ title: string }>, { text: string }];
		expect(messageId).toBe('msg1');
		expect(stale).toEqual(['e1']);
		expect(files.map((file) => file.title)).toEqual(['shot.png']);
		expect(body.text).toBe('look');
		expect(updates.map((each) => each.posted)).toEqual([
			expect.objectContaining({ reattached: 1, embeds: ['e1'] }),
			expect.objectContaining({ reattached: 1, embeds: ['e2'] })
		]);
	});

	it('posted long ago, or refused and tried as a new request: not sent again, attached again', async () => {
		const base = queued();
		const action = { ...base, posted: { message: 'msg1', request: 'm-earlier', embeds: ['e1'], at: Date.now() } };
		const { host, chat } = fake({ message: record([{ embed_id: 'e1', kind: 'upload' }]) });
		await sendWithFiles(host, 'r1', action, {});
		expect(chat.send).not.toHaveBeenCalled();
		expect(chat.reattachUploads).toHaveBeenCalledTimes(1);
	});

	it('written already: done, with nothing written or attached again', async () => {
		const base = queued();
		const action = { ...base, posted: { message: 'msg1', request: 'm-earlier', embeds: ['e1'], at: Date.now() } };
		const { host, chat } = fake({ message: record([{ embed_id: 'e1', kind: 'upload', url: 'https://cdn/e1' }]) });
		await expect(sendWithFiles(host, 'r1', action, {})).resolves.toEqual({});
		expect(chat.writeFiles).not.toHaveBeenCalled();
		expect(chat.reattachUploads).not.toHaveBeenCalled();
	});

	it(`attached again ${REATTACH_TRIES} times, it waits for you`, async () => {
		const base = queued();
		const action = { ...base, posted: { message: 'msg1', request: 'm-earlier', embeds: ['e1'], at: Date.now(), reattached: REATTACH_TRIES } };
		const { host, chat } = fake({ message: record([{ embed_id: 'e1', kind: 'upload' }]) });
		await expect(sendWithFiles(host, 'r1', action, {})).rejects.toThrow('The file didn’t upload');
		expect(chat.reattachUploads).not.toHaveBeenCalled();
	});

	it('its message deleted since, with its text: done', async () => {
		const base = queued();
		const action = { ...base, posted: { message: 'msg1', request: 'm-earlier', embeds: ['e1'], at: Date.now() } };
		const { host, chat } = fake({ message: record([], { deleted: true }) });
		await expect(sendWithFiles(host, 'r1', action, {})).resolves.toEqual({});
		expect(chat.reattachUploads).not.toHaveBeenCalled();
	});

	it('its message not to be had: it goes again in a moment', async () => {
		const base = queued();
		const action = { ...base, posted: { message: 'msg1', request: 'm-earlier', embeds: ['e1'], at: Date.now() } };
		const { host } = fake();
		await expect(sendWithFiles(host, 'r1', action, {})).rejects.toBeInstanceOf(RequestTimeout);
	});

	it('a file gone from this device is refused', async () => {
		const action: QueuedMessage = { kind: 'message', id: 'm-gone', text: '', at: 1, files: [{ key: 'm-gone/0', title: 'a.png', type: 'image/png', size: 3 }] };
		const { host, chat } = fake();
		await expect(sendWithFiles(host, 'r1', action, {})).rejects.toThrow('The attached file is no longer on this device');
		expect(chat.send).not.toHaveBeenCalled();
	});
});

describe('kept files', () => {
	it('kept on this device, they are read back in a later visit', async () => {
		const action = queued('look', true);
		vi.resetModules();
		const later = await import('./queued-files');
		const back = await later.filesBack(action.files ?? []);
		expect(back).toHaveLength(1);
		expect(back[0]).toMatchObject({ title: 'shot.png', width: 4, height: 3 });
		expect(await back[0].file.text()).toBe('png');
		later.dropFiles(action.files ?? []);
	});

	it('not kept (Don’t keep), a later visit has none', async () => {
		const action = queued('look', false);
		vi.resetModules();
		const later = await import('./queued-files');
		expect(await later.filesBack(action.files ?? [])).toEqual([]);
	});

	it('dropped, they are gone', async () => {
		const action = queued('look', true);
		dropFiles(action.files ?? []);
		expect(await filesBack(action.files ?? [])).toEqual([]);
	});

	it('the sweep forgets old files no queue names, and keeps those named or just saved', async () => {
		const named = queued('a', true);
		const orphan = queued('b', true);
		await Promise.all(keeping);
		vi.resetModules();
		const later = await import('./queued-files');
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
		// Saved just now, by a page that hasn't named it in its queue yet.
		const fresh = later.holdFiles('m-fresh', [{ file: new File(['c'], 'c.png', { type: 'image/png' }), title: 'c.png' }], true);
		await fresh.kept;
		vi.resetModules();
		const swept = await import('./queued-files');
		await swept.sweepFiles(new Set([named.files![0].key]));
		vi.restoreAllMocks();
		expect(await swept.filesBack(named.files ?? [])).toHaveLength(1);
		expect(await swept.filesBack(fresh.files)).toHaveLength(1);
		expect(await swept.filesBack(orphan.files ?? [])).toEqual([]);
		swept.dropFiles([...(named.files ?? []), ...fresh.files]);
	});

	it('the queues forgotten (Clear, Don’t keep), every file they don’t name goes at once, this visit’s too', async () => {
		const named = queued('a', true);
		const forgotten = queued('b', true);
		await Promise.all(keeping);
		const { sweepFiles } = await import('./queued-files');
		await sweepFiles(new Set([named.files![0].key]), true);
		vi.resetModules();
		const later = await import('./queued-files');
		expect(await later.filesBack(named.files ?? [])).toHaveLength(1);
		expect(await later.filesBack(forgotten.files ?? [])).toEqual([]);
		later.dropFiles(named.files ?? []);
	});
});

describe('holdFiles', () => {
	it('names each file by its message and place', () => {
		const { files } = holdFiles('m-x', [{ file: new File(['a'], 'a.txt', { type: 'text/plain' }), title: 'notes.txt' }], false);
		expect(files).toEqual([{ key: 'm-x/0', title: 'notes.txt', type: 'text/plain', size: 1 }]);
		dropFiles(files);
	});

	it('keeps them where drafts are kept', async () => {
		const { kept } = holdFiles('m-y', [{ file: new File(['a'], 'a.txt'), title: 'a.txt' }], true);
		await expect(kept).resolves.toBeUndefined();
	});
});
