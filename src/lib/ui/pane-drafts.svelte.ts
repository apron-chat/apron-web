import type { UploadFile } from '$lib/protocol/client';
import { writtenRoles } from '$lib/protocol/markdown';
import type { QueuedAction, SavedDraft } from './storage';
import { joinQueue } from './send-queue';

/**
 * A file attached to a draft but not sent yet (capability `embed:upload`,
 * §4.8.4): it goes out as an `upload` embed with the draft's text.
 */
export interface StagedFile {
	/** Local to this page, for removing it before sending. */
	id: string;
	/** The file as picked, pasted or recorded; what the composer previews. */
	file: File;
	/** The file as it will be written: images shrunk and stripped of metadata. */
	prepared: Promise<UploadFile>;
	/** A name given before sending: the embed's `title`, in place of the file's name. */
	title?: string;
}

/**
 * A message of yours being edited in a pane's composer (`MessageEditor`), as far as it has got: kept per pane, as the
 * draft is, so going elsewhere and back finds it as it was. Only for this visit, as staged files are.
 */
export interface EditDraft {
	/** The message's `message_id`. */
	id: string;
	/** Its text as the edit opened, which saving with nothing changed only closes. */
	base: string;
	/** The text as edited. */
	text: string;
	/** Who its chips mention (`body.mentions`, §3.5). */
	mentions: string[];
	/** Embeds left out of the save, by `embed_id` (or value, on a server that keeps embeds as given). */
	removed: string[];
	/** Embeds renamed, by the same key: the new `title`. */
	titles: Record<string, string>;
	/** Files attached as it is edited, added after the embeds it keeps. */
	files: StagedFile[];
}

/** The edit has changed something: closing it loses that. */
export function editChanged(edit: EditDraft): boolean {
	return edit.text !== edit.base || edit.removed.length > 0 || Object.keys(edit.titles).length > 0 || edit.files.length > 0;
}

/** Where drafts are kept between visits (`DraftKeeper`): what a pane first opened this visit starts from. */
export interface DraftStore {
	/** Whether drafts are kept now: when not, a reload loses them. */
	keeps(): boolean;
	/** Whether it is known whose `key`'s draft is: until it is, what was kept of it isn't read. */
	knows(key: string): boolean;
	/** The draft kept for `key` from before, if any. */
	load(key: string): SavedDraft | undefined;
	/** `key`'s draft changed: the store reads it with `read` when it writes, so a change costs no more than saying so. */
	changed(key: string, read: (key: string) => SavedDraft): void;
	/**
	 * Every key with a draft here, and how to read each: for the store to write them all again, as keeping resumes. Each
	 * holder of drafts (the composer's, a room's edit) attaches its own.
	 */
	attach?(keys: () => Iterable<string>, read: (key: string) => SavedDraft): void;
	/** Every key with a draft kept here: what has actions waiting to send is looked for among them (`recallAll`). */
	keys?(): Iterable<string>;
}

/**
 * The composer's text, reply target, staged files and removed link previews, kept per destination:
 * each room, and each thread, since a thread is a room of its own. Keys are
 * opaque to this class; the page keys by server and `room_id`. With a `store`,
 * all but the files outlast the visit: a pane opened empty starts from what it
 * kept, and each change goes back to it, however it is made (typed, set from
 * outside, a preview removed).
 */
export class PaneDrafts {
	#text = $state('');
	/**
	 * The roles the open pane's draft names as written (`writtenRoles`), and whether it starts with `/` (it may be a
	 * command): kept as the text is set, each replaced only when it changes, so what reads them reruns only then, not on
	 * each key typed.
	 */
	roles = $state.raw<readonly string[]>([]);
	slashed = $state(false);
	#rolesKey = '';
	/** The open pane's draft, bound to the composer. */
	get text(): string {
		return this.#text;
	}
	set text(text: string) {
		this.#text = text;
		if (this.key !== undefined) this.store?.changed(this.key, this.read);
		// The roles as written, and what can put one in code or a link (backticks, `](`, `<`, an indented line): when
		// any of these change, whether the draft names a role outside code may have too.
		const roles = writtenRoles(text);
		const key = roles.length ? `${roles.join(' ')}|${text.split('`').length}|${text.split('](').length}|${text.split('<').length}|${text.split(/\n(?: {4}|\t)/).length}` : '';
		if (key !== this.#rolesKey) {
			this.#rolesKey = key;
			this.roles = roles;
		}
		const slashed = text.startsWith('/');
		if (slashed !== this.slashed) this.slashed = slashed;
	}
	#reply = $state<string | undefined>();
	/** The `message_id` the open pane's draft replies to. */
	get reply(): string | undefined {
		return this.#reply;
	}
	set reply(messageId: string | undefined) {
		this.#reply = messageId;
		if (this.key !== undefined) this.store?.changed(this.key, this.read);
	}
	/** The files the open pane's draft will be sent with, in order. */
	files = $state.raw<StagedFile[]>([]);
	/** The open pane's message being edited, if one is: the composer edits it in place of the draft, which waits. */
	edit = $state<EditDraft | undefined>();
	#dismissed = $state.raw<string[]>([]);
	/** The link previews removed from the open pane's draft, by URL: it goes out without them. */
	get dismissed(): string[] {
		return this.#dismissed;
	}
	set dismissed(urls: string[]) {
		this.#dismissed = urls;
		if (this.key !== undefined) this.store?.changed(this.key, this.read);
	}
	private key: string | undefined;
	private readonly texts = new Map<string, string>();
	private readonly replies = new Map<string, string | undefined>();
	private readonly staged = new Map<string, StagedFile[]>();
	private readonly edits = new Map<string, EditDraft>();
	private readonly dismissals = new Map<string, string[]>();
	/** Each pane's actions waiting for the connection, oldest first (`queue`): what a reload keeps of them, the store keeps. */
	private readonly queues = new Map<string, QueuedAction[]>();
	/**
	 * The keys with actions waiting to send, and how many each has: what sends them once connected reads this. A new map
	 * only as one changes, so that doesn't run again as a queued action changes in place.
	 */
	queueSizes = $state.raw<ReadonlyMap<string, number>>(new Map());
	/** Every pane's queue, by key: a new map as any of them changes, for what shows them (`PendingIndex`). */
	allQueued = $state.raw<ReadonlyMap<string, readonly QueuedAction[]>>(new Map());
	/** The keys with actions waiting to send. */
	get queuedKeys(): readonly string[] {
		return [...this.queueSizes.keys()];
	}
	/** The keys looked up in the store for whose they are now: each is, once, as it is opened, given back or claimed. */
	private readonly recalled = new Set<string>();

	/** What the store reads a changed draft with, as it writes it. */
	private readonly read = (key: string): SavedDraft => this.draftOf(key);

	constructor(private readonly store?: DraftStore) {
		store?.attach?.(() => new Set([...this.texts.keys(), ...this.replies.keys(), ...this.queues.keys(), ...(this.key === undefined ? [] : [this.key])]), this.read);
	}

	/** The open pane's key, if a pane is open. */
	get current(): string | undefined {
		return this.key;
	}

	/** Keeps the open pane's draft and shows `key`'s, or an empty one when there's no pane. */
	open(key: string | undefined): void {
		this.save();
		if (key !== undefined) this.recall(key);
		this.key = key;
		this.text = key !== undefined ? this.texts.get(key) ?? '' : '';
		this.reply = key !== undefined ? this.replies.get(key) : undefined;
		this.files = key !== undefined ? this.staged.get(key) ?? [] : [];
		this.dismissed = key !== undefined ? this.dismissals.get(key) ?? [] : [];
		this.edit = key !== undefined ? this.edits.get(key) : undefined;
	}

	/** `key`'s actions waiting to send, oldest first. */
	queuedIn(key: string): readonly QueuedAction[] {
		this.recall(key);
		return this.queues.get(key) ?? [];
	}

	/** Puts `action` on `key`'s queue, merged with what it replaces there (`joinQueue`). */
	queue(key: string, action: QueuedAction): void {
		this.recall(key);
		this.setQueue(key, joinQueue(this.queues.get(key) ?? [], action));
	}

	/**
	 * Puts `action` in place of the one with `id` (its own by default) in `key`'s queue: it went, or was refused, as it
	 * now says, or goes again as a new request.
	 */
	replaceQueued(key: string, action: QueuedAction, id = action.id): void {
		const queue = this.queues.get(key) ?? [];
		if (queue.some((each) => each.id === id)) this.setQueue(key, queue.map((each) => (each.id === id ? action : each)));
	}

	/** Takes action `id` off `key`'s queue: sent, given back to edit, or discarded. Returns it. */
	unqueue(key: string, id: string): QueuedAction | undefined {
		const queue = this.queues.get(key) ?? [];
		const message = queue.find((each) => each.id === id);
		if (message) this.setQueue(key, queue.filter((each) => each !== message));
		return message;
	}

	/**
	 * Looks in the store for every draft whose key passes `test`, now whose they are is known: what was queued in a
	 * pane not opened this visit (before a reload, or in another tab) is found, to send.
	 */
	recallAll(test: (key: string) => boolean): void {
		for (const key of this.store?.keys?.() ?? []) if (test(key)) this.recall(key);
	}

	private sizesChanged(): void {
		this.allQueued = new Map(this.queues);
		const sizes = new Map([...this.queues].map(([key, queue]) => [key, queue.length]));
		if (sizes.size === this.queueSizes.size && [...sizes].every(([key, size]) => this.queueSizes.get(key) === size)) return;
		this.queueSizes = sizes;
	}

	private setQueue(key: string, queue: QueuedAction[]): void {
		if (queue.length) this.queues.set(key, queue);
		else this.queues.delete(key);
		this.sizesChanged();
		this.persist(key);
	}

	/** Keeps the open pane's draft and reply. */
	save(): void {
		if (this.key === undefined) return;
		this.texts.set(this.key, this.text);
		this.replies.set(this.key, this.reply);
		this.staged.set(this.key, this.files);
		this.dismissals.set(this.key, this.dismissed);
		if (this.edit) this.edits.set(this.key, this.edit);
		else this.edits.delete(this.key);
		this.persist(this.key);
	}

	/** Keeps the open pane's text as it is typed. */
	saveText(): void {
		if (this.key !== undefined) this.texts.set(this.key, this.text);
	}

	setReply(messageId: string | undefined): void {
		this.reply = messageId;
		this.save();
	}

	/** Adds files to `key`'s draft (the open pane's by default), after any already there. */
	stage(files: StagedFile[], key = this.key): void {
		if (key === undefined || files.length === 0) return;
		this.recall(key);
		const next = [...(key === this.key ? this.files : this.staged.get(key) ?? []), ...files];
		this.staged.set(key, next);
		if (key === this.key) this.files = next;
	}

	/** Takes a staged file off whichever draft holds it. */
	unstage(id: string): void {
		for (const [key, files] of this.staged) {
			if (files.some((staged) => staged.id === id)) this.staged.set(key, files.filter((staged) => staged.id !== id));
		}
		if (this.files.some((staged) => staged.id === id)) this.files = this.files.filter((staged) => staged.id !== id);
	}

	/** Renames a staged file on whichever draft holds it: it is sent with `title`. */
	rename(id: string, title: string): void {
		const renamed = (files: StagedFile[]) => files.map((staged) => (staged.id === id ? { ...staged, title } : staged));
		for (const [key, files] of this.staged) {
			if (files.some((staged) => staged.id === id)) this.staged.set(key, renamed(files));
		}
		if (this.files.some((staged) => staged.id === id)) this.files = renamed(this.files);
	}

	/** Empties the composer and `key`'s kept draft, once it has been sent. */
	clear(key: string): void {
		this.text = '';
		this.reply = undefined;
		this.files = [];
		this.dismissed = [];
		this.texts.set(key, '');
		this.replies.set(key, undefined);
		this.staged.set(key, []);
		this.dismissals.set(key, []);
		this.persist(key);
	}

	/**
	 * Empties `key`'s kept text and reply, and the composer's when `key` is open: they went out some other way, as a
	 * live message. Staged files stay.
	 */
	forget(key: string): void {
		this.texts.set(key, '');
		this.replies.set(key, undefined);
		this.dismissals.set(key, []);
		this.persist(key);
		if (this.key !== key) return;
		this.text = '';
		this.reply = undefined;
		this.dismissed = [];
	}

	/**
	 * A failed send gives `key`'s draft back, with the link previews that were
	 * removed from it, unless something else has been typed or attached there
	 * since; the composer shows it again when `key` is still open and empty.
	 * Returns whether it did.
	 */
	restore(key: string, text: string, reply: string | undefined, files: StagedFile[] = [], dismissed: string[] = []): boolean {
		const open = this.key === key;
		this.recall(key);
		if (!this.texts.get(key) && !this.replies.get(key) && !this.staged.get(key)?.length && !(open && this.busy())) {
			this.texts.set(key, text);
			this.replies.set(key, reply);
			this.staged.set(key, files);
			this.dismissals.set(key, dismissed);
			this.persist(key);
		}
		if (!open || this.busy()) return false;
		this.text = this.texts.get(key) ?? '';
		this.reply = this.replies.get(key);
		this.files = this.staged.get(key) ?? [];
		this.dismissed = this.dismissals.get(key) ?? [];
		return true;
	}

	/**
	 * Puts `text` in `key`'s draft, open or not, after what is already there (a blank line between), replying to `reply`
	 * unless that draft replies to something already. Returns whether there was a draft before it.
	 */
	add(key: string, text: string, reply?: string): boolean {
		const open = this.key === key;
		this.recall(key);
		const before = (open ? this.text : this.texts.get(key) ?? '').trimEnd();
		const joined = before ? `${before}\n\n${text}` : text;
		const replyTo = (open ? this.reply : this.replies.get(key)) ?? reply;
		if (open) {
			this.text = joined;
			this.reply = replyTo;
		} else {
			this.texts.set(key, joined);
			this.replies.set(key, replyTo);
			this.persist(key);
		}
		return before !== '';
	}

	/**
	 * Drops every draft here whose key passes `goes`, the open pane's too: the session they were written in signed
	 * out, or another account signed in. The store forgets its own (`DraftKeeper.forget`, `claim`).
	 */
	forgetWhere(goes: (key: string) => boolean): void {
		for (const map of [this.texts, this.replies, this.staged, this.dismissals, this.queues, this.edits]) {
			for (const key of [...map.keys()]) if (goes(key)) map.delete(key);
		}
		this.sizesChanged();
		if (this.key === undefined || !goes(this.key)) return;
		this.text = '';
		this.reply = undefined;
		this.files = [];
		this.dismissed = [];
		this.edit = undefined;
	}

	/**
	 * Looks again in the store for the drafts whose key passes `test`, now whose they are is known (`DraftKeeper.claim`):
	 * each kept one fills its pane where it is empty. With `again`, whose they are changed (a guest signed in): those
	 * looked up already are looked up for the new account, and every one is marked changed, to be kept as theirs.
	 */
	recallWhere(test: (key: string) => boolean, again: boolean): void {
		const keys = new Set([...this.texts.keys(), ...this.replies.keys(), ...this.queues.keys(), ...this.recalled, ...(this.key === undefined ? [] : [this.key])]);
		for (const key of keys) {
			if (!test(key)) continue;
			if (again) this.recalled.delete(key);
			this.recall(key);
			if (again) this.persist(key);
		}
	}

	/**
	 * Some draft has what reloading would lose: files or a changed edit, which are never kept, or text, where the store
	 * doesn't keep it; the open pane's, or one kept for another. Reactive through the open pane's, which every kept draft
	 * passes through.
	 */
	get unsent(): boolean {
		if (this.files.length || (this.edit && editChanged(this.edit))) return true;
		for (const [key, files] of this.staged) if (key !== this.key && files.length) return true;
		for (const [key, edit] of this.edits) if (key !== this.key && editChanged(edit)) return true;
		if (this.store?.keeps()) return false;
		if (this.text.trim() || this.queues.size) return true;
		for (const [key, text] of this.texts) if (key !== this.key && text.trim()) return true;
		return false;
	}

	/** The open pane's draft has something in it. */
	private busy(): boolean {
		return Boolean(this.text || this.reply || this.files.length);
	}

	/**
	 * The first time `key` is asked for once whose it is is known, what the store kept of it, where this visit has
	 * nothing of its own there: the open pane shows it at once.
	 */
	private recall(key: string): void {
		if (!this.store || this.recalled.has(key) || !this.store.knows(key)) return;
		this.recalled.add(key);
		const open = key === this.key;
		const kept = this.store.load(key);
		// What was queued goes before anything queued since, which was sent after it.
		if (kept?.queued?.length) this.setQueue(key, [...kept.queued, ...(this.queues.get(key) ?? []).filter((each) => !kept.queued!.some((queued) => queued.id === each.id))]);
		if (open ? this.text.trim() || this.reply : this.texts.get(key)?.trim() || this.replies.get(key)) return;
		if (!kept) return;
		this.texts.set(key, kept.text);
		this.replies.set(key, kept.reply);
		this.dismissals.set(key, kept.dismissed ?? []);
		if (!open) return;
		this.text = kept.text;
		this.reply = kept.reply;
		this.dismissed = kept.dismissed ?? [];
	}

	/** Tells the store `key`'s draft changed. */
	private persist(key: string): void {
		this.store?.changed(key, this.read);
	}

	/** `key`'s draft as it now is: the open pane's as shown, which is ahead of what `save` last kept of it. */
	private draftOf(key: string): SavedDraft {
		const queued = this.queues.get(key);
		if (key === this.key) return { text: this.text, reply: this.reply, dismissed: this.dismissed, ...(queued ? { queued } : {}) };
		return { text: this.texts.get(key) ?? '', reply: this.replies.get(key), dismissed: this.dismissals.get(key) ?? [], ...(queued ? { queued } : {}) };
	}
}

/** The page's drafts, for what sits outside the page: the update notice says when reloading would lose one. */
export const pageDrafts = $state<{ current?: PaneDrafts }>({});
