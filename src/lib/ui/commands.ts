import { TEXT_ID, textId } from '$lib/protocol/markdown';
import { isCommand } from '$lib/design/components/compose';
import type { MediaTypes, ServerMedia } from '$lib/protocol/client';

/**
 * What the composer does with its text (PROTOCOL.md §4.1). With capability `command`,
 * text that starts with one `/` is a command: `/nick`, `/join`, `/leave`,
 * `/topic`, `/kick` and `/invite` map to the requests they spell (all but the
 * first need capability `rooms`), and anything else goes to the server as a
 * `command`. `//` posts a message starting with `/`. Without capability `command`,
 * every text is a message. `/live` alone, with capability `embed:append`
 * (`caps.append`), is the client's own, with or without `command`: it puts the
 * composer in live typing mode. Names are case-sensitive. A command the server lists (`caps.serves`,
 * `ext:command_list`: a name all of whose words lead the draft, such as `topic clear`) is the server's: apron-web's own
 * by its first word goes to the server as a `command` instead.
 */
export type ComposerAction =
	| { kind: 'message'; text: string }
	| { kind: 'command'; text: string }
	| { kind: 'nick'; name: string }
	| { kind: 'join'; room: string }
	| { kind: 'leave'; room?: string }
	/** `room_set` with the room's new `description` (§4.2.4). */
	| { kind: 'topic'; description: string }
	/** `room_leave` with the `user_id` of the member to remove (§4.2.2). */
	| { kind: 'kick'; user: string }
	/** `room_join` with the `user_id` of the user to add (§4.2.2). */
	| { kind: 'invite'; user: string }
	/** `/live`, apron-web's own: the composer types its next message live, as an `append` embed (§4.8.5). */
	| { kind: 'live' };

/** Composer text that is a command: one leading `/`, not `//`. The design system's Composer reads it the same way. */
export { isCommand };

/** A lone user argument, written `@user_id` or as the bare ID, as a mention chip sends it (Appendix A.3). */
const USER_ARGUMENT = new RegExp(`^@?(${TEXT_ID.source})[.+@:-]*$`);

/**
 * `caps.members`: adding and removing other members (`room_join` and
 * `room_leave` with `user_id`) is worth trying; once the server answered it
 * `unsupported`, `/kick` and `/invite` go to the server as commands instead. `mentions`: the `user_id`s the draft's chips name,
 * exact where the text is not: in text, an ID ends with a letter, a digit, or
 * `_` (Appendix A.3), so `/kick @al-` names `al` unless a chip says `al-`.
 */
export function composerAction(text: string, caps: { command: boolean; rooms: boolean; members?: boolean; append?: boolean; serves?: (command: string) => boolean }, mentions: readonly string[] = []): ComposerAction {
	const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trimEnd());
	// The server's: a name it lists whose words lead the draft, exactly (`topic clear`). None of apron-web's own runs.
	const served = caps.command && match !== null && (caps.serves?.(text.slice(1)) ?? false);
	if (caps.append && !served && /^\/live\s*$/.test(text)) return { kind: 'live' };
	if (!caps.command) return { kind: 'message', text };
	if (text.startsWith('//')) return { kind: 'message', text: text.slice(1) };
	if (!isCommand(text) || served) return isCommand(text) ? { kind: 'command', text } : { kind: 'message', text };
	// Names are case-sensitive, as `ext:command_list` has them: `/NICK` is no command of apron-web's.
	const name = match?.[1];
	const argument = match?.[2]?.trim() ?? '';
	if (name === 'nick' && argument) return { kind: 'nick', name: argument };
	if (caps.rooms) {
		// A room may be written as its ID or `#ID`.
		if (name === 'join' && argument) return { kind: 'join', room: argument.replace(/^#/, '') };
		if (name === 'leave') return argument ? { kind: 'leave', room: argument.replace(/^#/, '') } : { kind: 'leave' };
		if (name === 'topic' && argument) return { kind: 'topic', description: argument };
		// Only a bare user maps to a request: a reason is something only the server's own command can carry.
		const written = USER_ARGUMENT.exec(argument)?.[1];
		const user = written === undefined ? undefined : mentions.length === 1 && textId(mentions[0]) === written ? mentions[0] : written;
		if (caps.members !== false && user) {
			if (name === 'kick') return { kind: 'kick', user };
			if (name === 'invite') return { kind: 'invite', user };
		}
	}
	return { kind: 'command', text };
}

/**
 * Whether the composer's action sets an avatar from its attachment: `/avatar`, `/avatar override` (§4.8.7) or
 * `/server avatar`. Its image is readied as the profile editor readies one (`prepareAvatar`), to the server's avatar
 * limits (`ext.media.avatar`), not to the limits of attachments.
 */
export function isAvatarCommand(action: ComposerAction): boolean {
	return action.kind === 'command' && /^\/(?:server\s+)?avatar(\s|$)/.test(action.text);
}

/**
 * The server's limits for files sent with `action` (`ext:media`, EXT.md §6):
 * `emoji` for a `/emoji add` command (`ext:emoji`) where the server states
 * them, else `upload`.
 */
export function attachmentLimits(action: ComposerAction, media: Pick<ServerMedia, 'upload' | 'emoji'>): MediaTypes | undefined {
	if (action.kind === 'command' && media.emoji && /^\/emoji\s+add(\s|$)/.test(action.text)) return media.emoji;
	return media.upload;
}

/**
 * Composer text that is `/debug-reveal-token` alone: apron-web's own, whatever the capabilities, unless the server
 * lists a command of that name. Hidden (no list or reference offers it), for debugging: the page shows this session's
 * token in a notice only it sees (`revealTokenNotice`), before `composerAction` reads the draft.
 */
export function isDebugRevealToken(text: string): boolean {
	return /^\/debug-reveal-token\s*$/.test(text);
}

/**
 * What `/debug-reveal-token` shows, as markdown: a warning, then the token as a code block (fenced past any backticks
 * in it), which a notice gives a Copy button; or that there is none.
 */
export function revealTokenNotice(token: string | undefined): string {
	if (!token) return 'This session has no token to show.';
	const longest = Math.max(0, ...(token.match(/`+/g) ?? []).map((run) => run.length));
	const fence = '`'.repeat(Math.max(3, longest + 1));
	return `**Keep this token safe:** it gives full access to your account. The server may rotate it, after which this one stops working.\n\n${fence}\n${token}\n${fence}`;
}
