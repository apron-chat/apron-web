/**
 * Text written on another server (draft extension `ext:remote`, EXT.md §14): servers never rewrite a message's text,
 * so a remote user's reads as their own server, its origin, wrote it, with that server's IDs. Only the structured
 * IDs, `body.mentions` among them, are mapped to this server's.
 */

/**
 * The host of a server's address as the `user_id`s of its users end with it (`ext:remote`, "Addresses"): the host,
 * lowercased, and the port as written, even the scheme's own (`b.example:8443` of `wss://b.example:8443/ws`). Not the
 * host a client shows (`addressHost`), which leaves a default port out. Undefined for what is no such address: without
 * `scheme://` and a host, or with user information.
 */
export function idHost(address: string): string | undefined {
	const authority = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#@\s]+)(?:[/?#]|$)/.exec(address)?.[1];
	if (authority === undefined) return undefined;
	const colon = authority.lastIndexOf(':');
	return colon < 0 || authority.endsWith(']') ? authority.toLowerCase() : authority.slice(0, colon).toLowerCase() + authority.slice(colon);
}

/**
 * Who an `@id` in a remote user's text mentions here: the `user_id` in `mentions` (§3.5.5) it refers to, read
 * relative to its origin, whose host is `origin` (`idHost`). Undefined when it refers to no one `mentions` lists,
 * so it stays text.
 *
 * - `@x`, without `@`: the origin's user `x`, here `x@<origin>`.
 * - `@y@h`: this server's user `y` where `h` is this server's own host, else `y@h`, as a third server's users have
 *   the same ID on every server. Which of the two is told by `mentions`, as a client doesn't know its server's host
 *   as `user_id`s use it: `y@h` where it lists that, else `y` where it lists that. A server maps an ID ending in its
 *   own host to its own user's, so it never lists `y@h` for one of its own.
 */
export function originMention(id: string, origin: string | undefined, mentions: readonly string[]): string | undefined {
	const at = id.lastIndexOf('@');
	if (at < 0) {
		const there = origin === undefined ? undefined : `${id}@${origin}`;
		return there !== undefined && mentions.includes(there) ? there : undefined;
	}
	if (mentions.includes(id)) return id;
	const local = id.slice(0, at);
	return mentions.includes(local) ? local : undefined;
}
