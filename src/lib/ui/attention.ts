import { titled } from '$lib/naming';
import { DEFAULT_ROOM_ID } from '$lib/protocol/client-types';
import { withoutBidiOverrides } from '$lib/protocol/plain-text';

/** Pings closer together than this play once. */
const PING_GAP_MS = 2000;

let audio: AudioContext | undefined;
let lastPing = 0;

/**
 * A soft two-note chime for a mention while you're away, synthesized so no
 * asset ships. Browsers only let audio start after the page has had a user
 * gesture; before that, and anywhere audio is unavailable, it stays silent.
 */
export function playPing(now = Date.now()): void {
	if (now - lastPing < PING_GAP_MS) return;
	lastPing = now;
	try {
		audio ??= new AudioContext();
		if (audio.state === 'suspended') void audio.resume().catch(() => {});
		const start = audio.currentTime + 0.01;
		for (const [offset, frequency] of [[0, 880], [0.09, 1320]] as const) {
			const tone = audio.createOscillator();
			const gain = audio.createGain();
			tone.type = 'sine';
			tone.frequency.value = frequency;
			gain.gain.setValueAtTime(0, start + offset);
			gain.gain.linearRampToValueAtTime(0.06, start + offset + 0.01);
			gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.25);
			tone.connect(gain).connect(audio.destination);
			tone.start(start + offset);
			tone.stop(start + offset + 0.3);
		}
	} catch {
		// No Web Audio here: the title still flags the mention.
	}
}

/** Where you are, for the tab title. Each part is left out when there's none. */
export interface TabPlace {
	/** The server's title, else its address as people read it. */
	server?: string;
	/** The open room's name (`tabRoom`): its title, or for a private room named for its members, their names; `#room_id` if it has none. */
	room?: string;
	/** The open thread's name. */
	thread?: string;
}

/**
 * The tab title, most specific first, since a narrow tab cuts off the end: the unread count, then the thread, room
 * and server, then Apron. `(3) Deploy checklist · general · Example · Apron`; a mention while you're away flashes it.
 */
export function tabTitle(unread: number, flash: boolean, place: TabPlace = {}): string {
	if (flash) return '@ You were mentioned';
	const server = place.server && place.server !== 'Apron' ? place.server : undefined;
	const title = [place.thread, place.room, server, 'Apron'].filter(Boolean).join(' · ');
	return unread > 0 ? `(${unread > 999 ? '999+' : unread}) ${title}` : title;
}

/** A room as the tab title names it: its title, unprefixed, or for an untitled room `#` and its `room_id`, the way an id is written. */
export function tabRoom(room: { id: string; title: string; namedForMembers?: true; record?: { title?: unknown } }): string {
	// The default room before its id is known has none to show: the client calls it "Default room". A fallback: the
	// title leaves out a server's one room, and the default room is only ever alone.
	if (room.namedForMembers || room.id === DEFAULT_ROOM_ID) return room.title;
	const title = room.record?.title;
	// As `roomTitle` decides whether the record names it, so the two agree on a title of only bidi overrides.
	return typeof title === 'string' && titled(withoutBidiOverrides(title)) ? room.title : `#${room.id}`;
}

/**
 * Has the browser show the tab title again after Back or Forward within the page. Chrome keeps a title with each
 * history entry and shows it again on returning to the entry, though `document.title` hasn't changed since: a count
 * from before you read the room. Writing `document.title`, even another title and back, doesn't reach the tab then;
 * replacing the title's text does.
 */
export function showTitleAgain(doc: Document): void {
	const title = doc.querySelector('title');
	if (title) title.textContent = title.textContent;
}
