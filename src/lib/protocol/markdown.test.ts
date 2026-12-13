// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { MediaCheck } from './sanitize';
import { maskSpoilers } from './spoiler';
import { toggleTask } from './task-list';
import { markdownRoles, markdownText, writtenRoles, renderBio, renderMarkdown, renderPlain, type EmojiResolver, type LinkResolver, type MentionResolver, mentionSegments, hasTaskItems } from './markdown';

const resolve: MentionResolver = (id) => {
	if (id === 'alice') return { kind: 'user', id, name: 'Alice Chen' };
	if (id === 'guest_1') return { kind: 'user', id, name: 'Sam', me: true };
	if (id === 'ops') return { kind: 'room', id, title: 'Ops & Co' };
	return undefined;
};

describe('bidi embeddings and overrides (§3.5.2)', () => {
	it('are dropped from text as it renders, in every form, the text itself left as written', () => {
		const text = 'evil\u202Egnp.exe \u202A**bold**\u202C';
		expect(renderMarkdown(text)).toBe('<p>evilgnp.exe <strong>bold</strong></p>\n');
		expect(renderPlain(text)).toBe('evilgnp.exe **bold**');
		expect(renderBio('bio\u202Etxt')).toBe('biotxt');
		expect(markdownText('a\u202Db')).toBe('ab');
		expect(mentionSegments('hi\u202E @alice', resolve)).toEqual(['hi ', { target: { kind: 'user', id: 'alice', name: 'Alice Chen' }, hash: false }]);
		expect(text).toContain('\u202E');
	});
});

describe('mentions (Appendix A.3)', () => {
	it('renders a known user_id with the latest name, marking the viewer’s own chip', () => {
		expect(renderMarkdown('Handing this to @alice.', resolve)).toBe('<p>Handing this to <button type="button" class="ap-chip ap-mention" data-user-id="alice" title="@alice">@Alice Chen</button>.</p>\n');
		// The viewer's own chip is marked.
		expect(renderMarkdown('@guest_1 can you look?', resolve)).toContain('class="ap-chip ap-mention ap-mention-me" data-user-id="guest_1"');
	});

	it('reads @ as a user only, so a room ID after @ stays text (Appendix A.3)', () => {
		expect(renderMarkdown('see @ops', resolve)).toBe('<p>see @ops</p>\n');
	});

	it('links #room IDs with a hash label, but leaves unknown or embedded hashtags alone', () => {
		expect(renderMarkdown('see #ops.', resolve)).toContain('<button type="button" class="ap-chip ap-mention ap-mention-room ap-mention-hash-room" data-room-id="ops" title="Open Ops &amp; Co">#Ops &amp; Co</button>.');
		expect(renderPlain('#nobody tag#ops', resolve)).toBe('#nobody tag#ops');
		expect(renderMarkdown('`#ops`', resolve)).toBe('<p><code>#ops</code></p>\n');	});

	it('links a thread by its all-digit ID, naming an untitled one’s ID on hover, and leaves numbers that name no room as text', () => {
		const threads = (id: string) => (id === '1790473611343' ? { kind: 'room' as const, id, title: 'Deploy checklist' } : undefined);
		expect(renderPlain('see #1790473611343, not #1.', undefined, threads)).toBe(
			'see <button type="button" class="ap-chip ap-mention ap-mention-room ap-mention-hash-room" data-room-id="1790473611343" title="Open Deploy checklist">#Deploy checklist</button>, not #1.'
		);
		// An untitled thread's ID is named on its chip's hover.
		const untitled = (id: string) => (id === '1790473611343' ? { kind: 'room' as const, id, title: 'Untitled', untitled: true as const } : undefined);
		expect(renderPlain('see #1790473611343', undefined, untitled)).toBe(
			'see <button type="button" class="ap-chip ap-mention ap-mention-room ap-mention-hash-room" data-room-id="1790473611343" title="Open Untitled (#1790473611343)">#Untitled</button>'
		);
	});

	it('resolves #room_id as a room even when @id resolves to a user', () => {
		const userResolver: MentionResolver = (id) => id === 'ops' ? { kind: 'user', id, name: 'Ops User' } : undefined;
		const roomResolver = (id: string) => id === 'ops' ? { kind: 'room' as const, id, title: 'Ops Room' } : undefined;
		const html = renderMarkdown('#ops @ops', userResolver, roomResolver);
		expect(html).toContain('data-room-id="ops" title="Open Ops Room">#Ops Room</button>');
		expect(html).toContain('data-user-id="ops" title="@ops">@Ops User</button>');
	});

	it('splits text around known mentions, for reply snippets', () => {
		const roomResolver = (id: string) => (id === 'ops' ? { kind: 'room' as const, id, title: 'Ops Room' } : undefined);
		expect(mentionSegments('ask @alice in #ops, not #nope.', resolve, roomResolver)).toEqual([
			'ask ',
			{ target: { kind: 'user', id: 'alice', name: 'Alice Chen' }, hash: false },
			' in ',
			{ target: { kind: 'room', id: 'ops', title: 'Ops Room' }, hash: true },
			', not #nope.'
		]);
	});

	it('ends an ID at its last letter, digit or _, and never reads a system identity as a mention', () => {
		expect(renderPlain('ask @alice-- now', resolve)).toBe('ask <button type="button" class="ap-chip ap-mention" data-user-id="alice" title="@alice">@Alice Chen</button>-- now');
		expect(renderPlain('@alice: @alice+ @alice@', resolve).match(/data-user-id="alice"/g)).toHaveLength(3);
		const any: MentionResolver = (id) => ({ kind: 'user', id, name: id });
		expect(renderPlain('ask ~server or @~server', any)).toBe('ask ~server or @~server');
	});

	it('reads email and federated forms as one ID: the longest run of ID characters', () => {
		const ids: string[] = [];
		const any: MentionResolver = (id) => (ids.push(id), { kind: 'user', id, name: id });
		renderPlain('@ada@example.com. @carol:b.example, @ada+chat@example.com @_x_ @.dot @@bob', any);
		expect(ids).toEqual(['ada@example.com', 'carol:b.example', 'ada+chat@example.com', '_x_', 'bob']);
		// Only the whole ID resolves: a known prefix of it is not a mention.
		expect(renderPlain('@alice@example.com and @alice:b.example', resolve)).toBe('@alice@example.com and @alice:b.example');
		expect(mentionSegments('#ops:b.example #ops', resolve, (id) => (id === 'ops' ? { kind: 'room', id, title: 'Ops' } : undefined))).toEqual([
			'#ops:b.example ',
			{ target: { kind: 'room', id: 'ops', title: 'Ops' }, hash: true }
		]);
	});

	it('leaves unknown IDs, emails, mentions inside code or links, and every mention without a resolver, as written', () => {
		expect(renderMarkdown('@nobody and mail@alice.com', resolve)).not.toContain('ap-mention');
		expect(renderMarkdown('`@alice` stays', resolve)).not.toContain('ap-mention');
		expect(renderMarkdown('```\n@alice\n```', resolve)).not.toContain('ap-mention');
		const html = renderMarkdown('[@alice](https://example.com/@alice)', resolve);
		expect(html).toContain('<a href="https://example.com/@alice" class="ap-link-labelled" rel="noreferrer noopener" target="_blank">');
		expect(html).not.toContain('ap-mention');
		// A plain body is escaped around its mentions, and without a resolver there are none.
		expect(renderPlain('<b>@alice</b>', resolve)).toBe('&lt;b&gt;<button type="button" class="ap-chip ap-mention" data-user-id="alice" title="@alice">@Alice Chen</button>&lt;/b&gt;');
		expect(renderMarkdown('@alice is here')).toBe('<p>@alice is here</p>\n');
	});
});

describe('the roles a message mentions', () => {
	it('finds them where they render: outside code and links, once each, in order', () => {
		expect(markdownRoles('@&mod and @&admin, again @&mod, not a@&ops nor @ada')).toEqual(['mod', 'admin']);
		expect(markdownRoles('Type `@&admin` to reach them, or [@&ops](https://example.com)\n\n```\n@&mod\n```\n\n**@&oncall**')).toEqual(['oncall']);
		// The quick scan finds them as written, code and links too, which markdownRoles then leaves out.
		expect(writtenRoles('Type `@&admin` to reach them, or [@&ops](https://example.com) and @&admin again, not a@&b')).toEqual(['admin', 'ops']);
		expect(writtenRoles('no roles here, @ada')).toEqual([]);
		expect(markdownRoles('no roles here')).toEqual([]);
	});
});

describe('line breaks', () => {
	it('keeps a typed line break inside a paragraph, and paragraphs apart', () => {
		expect(renderMarkdown('Deploy plan\nWe cut at 14:00')).toBe('<p>Deploy plan<br>\nWe cut at 14:00</p>\n');
		expect(renderMarkdown('one\n\ntwo')).toBe('<p>one</p>\n<p>two</p>\n');
		expect(renderMarkdown('```\na\nb\n```')).toBe('<pre><code>a\nb\n</code></pre>\n');
	});
});

describe('rendering the same source again', () => {
	it('links mentions with the current names', () => {
		const source = 'Handing **this** to @alice.';
		expect(renderMarkdown(source, resolve)).toContain('@Alice Chen');
		expect(renderMarkdown(source, (id) => (id === 'alice' ? { kind: 'user', id, name: 'Alice Park' } : undefined))).toContain('@Alice Park');
		expect(renderMarkdown(source)).toBe('<p>Handing <strong>this</strong> to @alice.</p>\n');
	});
});

describe('bare links', () => {
	const link = (url: string) => `<a href="${url}" rel="noreferrer noopener" target="_blank">${url}</a>`;

	it('links http and https URLs in markdown and plain bodies', () => {
		expect(renderMarkdown('see https://example.com/a?b=1&c=2 now')).toBe(`<p>see ${link('https://example.com/a?b=1&amp;c=2')} now</p>\n`);
		expect(renderPlain('go to http://example.com')).toBe(`go to ${link('http://example.com')}`);
	});

	it('links Apron links in their apron: form too, bare or in markdown (Appendix A.4)', () => {
		expect(renderPlain('see apron:?room=ops&message=1 now')).toBe(`see ${link('apron:?room=ops&amp;message=1')} now`);
		expect(renderPlain('APRON:?room=ops.')).toBe(`${link('APRON:?room=ops')}.`);
		// No other form: not web+apron:, nor apron: inside another word or scheme.
		for (const text of ['web+apron:?room=ops.', 'xapron:?room=ops', 'my_apron:?room=ops', 'x-apron:?room=ops', 'a.apron:?room=ops']) expect(renderPlain(text), text).toBe(text);
		expect(renderMarkdown('[ops](apron:?room=ops)')).toContain('<a href="apron:?room=ops"');
		// A bare scheme with no keys isn't a link, and other schemes stay unlinked.
		expect(renderPlain('apron: is a scheme')).toBe('apron: is a scheme');
		expect(renderMarkdown('[x](javascript:alert(1))')).not.toContain('href');
	});

	it('draws an Apron link written as its URL as the chip a resolver gives, still the link, and leaves one with its own text or in code', () => {
		const resolveLink: LinkResolver = (href) => {
			if (href === 'apron:?room=ops&message=1') return { kind: 'message', href, label: 'Message', detail: ' in #Ops & Co', title: 'A message in #Ops & Co' };
			if (href === 'apron:?server=wss://h/&room=ops') return { kind: 'room', elsewhere: true, href, label: 'h', detail: ' · Room', title: 'A room on h' };
			if (href.startsWith('https://link.apron.chat/#room=g')) return { kind: 'room', href, label: decodeURI(href).slice(-7), title: 'Open' };
			if (href === 'apron:?room=ops&user=alice') return { kind: 'user', href: 'apron:?server=wss://h/&room=ops&user=alice', label: '@Alice', title: 'Alice in #Ops & Co' };
			return undefined;
		};
		const chip = '<a href="apron:?room=ops&amp;message=1" rel="noreferrer noopener" target="_blank" class="ap-chip ap-mention ap-mention-room ap-linkchip ap-linkchip-message" title="A message in #Ops &amp; Co">Message<span class="ap-linkchip-detail"> in #Ops &amp; Co</span></a>';
		expect(renderPlain('see apron:?room=ops&message=1.', undefined, undefined, resolveLink)).toBe(`see ${chip}.`);
		expect(renderMarkdown('see <apron:?room=ops&message=1>', undefined, undefined, resolveLink)).toBe(`<p>see ${chip}</p>\n`);
		// The link under it is the one the resolver gives, where it gives one.
		expect(renderMarkdown('apron:?room=ops&user=alice', undefined, undefined, resolveLink))
			.toContain('<a href="apron:?server=wss://h/&amp;room=ops&amp;user=alice" rel="noreferrer noopener" target="_blank" class="ap-chip ap-mention ap-linkchip" title="Alice in #Ops &amp; Co">@Alice</a>');
		// Another server's is no mention.
		expect(renderPlain('apron:?server=wss://h/&room=ops', undefined, undefined, resolveLink)).toContain('class="ap-chip ap-linkchip ap-linkchip-elsewhere" title="A room on h">h<span class="ap-linkchip-detail"> · Room</span></a>');
		// Its own text stays, as does code, and a link the resolver leaves.
		expect(renderMarkdown('[that one](apron:?room=ops&message=1)', undefined, undefined, resolveLink)).toContain('>that one</a>');
		expect(renderMarkdown('`apron:?room=ops&message=1`', undefined, undefined, resolveLink)).not.toContain('<a');
		expect(renderPlain('apron:?room=other', undefined, undefined, resolveLink)).toBe(link('apron:?room=other'));
		// An autolink whose href Markdown percent-encodes, but not its text, is still its own URL.
		expect(renderMarkdown('<https://link.apron.chat/#room=général>', undefined, undefined, resolveLink)).toContain('class="ap-chip ap-mention ap-mention-room ap-linkchip ap-linkchip-room" title="Open">général</a>');
	});

	it('leaves trailing punctuation and an unmatched closing paren out', () => {
		expect(renderPlain('(see https://example.com/x).')).toBe(`(see ${link('https://example.com/x')}).`);
		expect(renderPlain('https://en.wikipedia.org/wiki/Foo_(bar), ok')).toBe(`${link('https://en.wikipedia.org/wiki/Foo_(bar)')}, ok`);
		expect(renderPlain('"https://example.com"')).toBe(`"${link('https://example.com')}"`);
	});

	it('stops at markup and escapes what it links', () => {
		expect(renderPlain('<https://example.com/"x>')).toBe(`&lt;${link('https://example.com/')}"x&gt;`);
		expect(renderMarkdown('**https://example.com**')).toBe(`<p><strong>${link('https://example.com')}</strong></p>\n`);
	});

	it('leaves links, code, other schemes and bare schemes alone', () => {
		expect(renderMarkdown('[docs](https://example.com)')).toBe('<p><a href="https://example.com" class="ap-link-labelled" rel="noreferrer noopener" target="_blank">docs</a></p>\n');
		expect(renderMarkdown('`https://example.com`')).toBe('<p><code>https://example.com</code></p>\n');
		expect(renderMarkdown('```\nhttps://example.com\n```')).not.toContain('<a ');
		expect(renderPlain('javascript:alert(1) ftp://example.com https://')).not.toContain('<a ');
	});

	it('opens markdown links and autolinks in a new tab too', () => {
		expect(renderMarkdown('[docs](https://example.com "Docs")')).toBe('<p><a href="https://example.com" title="Docs" class="ap-link-labelled" rel="noreferrer noopener" target="_blank">docs</a></p>\n');
		expect(renderMarkdown('<https://example.com>')).toBe(`<p>${link('https://example.com')}</p>\n`);
	});

	it('colours a link whose text is not simply where it goes', () => {
		const labelled = (href: string, text: string) => `<a href="${href}" class="ap-link-labelled" rel="noreferrer noopener" target="_blank">${text}</a>`;
		// Written [label](href), even with its URL for a label: the text is the writer's, not the link's.
		expect(renderMarkdown('[https://example.com](https://example.com)')).toBe(`<p>${labelled('https://example.com', 'https://example.com')}</p>\n`);
		// A host in another script, sent as punycode, written in Unicode or as punycode, bare or as an autolink.
		expect(renderPlain('https://y\u043Eutube.com/a')).toBe(labelled('https://y\u043Eutube.com/a', 'https://y\u043Eutube.com/a'));
		expect(renderPlain('https://xn--yutube-wqf.com/a')).toBe(labelled('https://xn--yutube-wqf.com/a', 'https://xn--yutube-wqf.com/a'));
		expect(renderMarkdown('<https://y\u043Eutube.com/a>')).toBe(`<p>${labelled('https://xn--yutube-wqf.com/a', 'https://y\u043Eutube.com/a')}</p>\n`);
		expect(renderMarkdown('<https://xn--yutube-wqf.com/a>')).toContain(' class="ap-link-labelled"');
		expect(renderMarkdown('<mailto:ann@xn--mnchen-3ya.de>')).toContain(' class="ap-link-labelled"');
		// A user name in front of the host: it reads as one site and opens another.
		expect(renderPlain('https://bank.example@evil.example/')).toBe(labelled('https://bank.example@evil.example/', 'https://bank.example@evil.example/'));
		// A URL that shows where it goes stays a plain link: bare, autolinked, or with an @ after its host.
		for (const text of ['https://example.com/@alice', '<https://example.com/é?q=1>', '<ann@example.com>', 'apron:?room=ops']) expect(renderMarkdown(text), text).not.toContain(' class="ap-link-labelled"');
	});

	it('does not turn an @ inside a URL into a mention', () => {
		const html = renderPlain('@alice https://example.com/@alice', resolve);
		expect(html).toContain(link('https://example.com/@alice'));
		expect(html.match(/ap-mention/g)).toHaveLength(1);
	});
});

describe('bios (ext:bio)', () => {
	/** The rendered bio, parsed: what a browser would build from it. */
	const parse = (source: string) => {
		const box = document.createElement('div');
		box.innerHTML = renderBio(source);
		return box;
	};

	it('links bare http(s) URLs to open in a new tab, without a referrer', () => {
		const box = parse('Ada.\nhttps://example.com/me and http://old.example.');
		const links = [...box.querySelectorAll('a')];
		expect(links.map((a) => [a.getAttribute('href'), a.textContent, a.target, a.rel])).toEqual([
			['https://example.com/me', 'https://example.com/me', '_blank', 'noreferrer noopener'],
			['http://old.example', 'http://old.example', '_blank', 'noreferrer noopener']
		]);
		expect(box.textContent).toBe('Ada.\nhttps://example.com/me and http://old.example.');
	});

	it('leaves everything else text: markup, other schemes, Apron links and mentions', () => {
		const source = '<img src=x onerror=alert(1)> <a href="https://evil.example">ok</a> [x](https://evil.example) javascript:alert(1) data:text/html,hi apron:?room=ops web+apron:?room=ops www.example.com @ada #general';
		const box = parse(source);
		expect(box.querySelectorAll('img, button, script, b').length).toBe(0);
		// Only the bare https URLs inside the markup are linked, each showing the address it opens.
		expect([...box.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent])).toEqual([
			['https://evil.example', 'https://evil.example'],
			['https://evil.example', 'https://evil.example']
		]);
		expect(box.textContent).toBe(source);
	});

	it('links only the URL in a quoted or bracketed one', () => {
		const box = parse('("https://example.com/a?b=1&c=2") <https://example.com/x>');
		expect([...box.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a?b=1&c=2', 'https://example.com/x']);
	});
});

describe('images (§5.5)', () => {
	const fromServer: MediaCheck = { key: 'chat.example', src: (src) => (typeof src === 'string' && src.startsWith('https://chat.example/') ? src : undefined) };
	const shown = (text: string) => renderMarkdown(text, undefined, undefined, undefined, undefined, fromServer);

	it('shows an image only where it may load from, and any other as a link to it with its alt text, else its URL', () => {
		expect(shown('![cat](https://chat.example/cat.png)')).toBe('<p><img src="https://chat.example/cat.png" alt="cat"></p>\n');
		expect(shown('![pixel](https://tracker.example/p.gif "Hi") and ![](https://tracker.example/q.gif)')).toBe(
			'<p><a href="https://tracker.example/p.gif" target="_blank" rel="noreferrer noopener" title="Hi">pixel</a> and <a href="https://tracker.example/q.gif" target="_blank" rel="noreferrer noopener">https://tracker.example/q.gif</a></p>\n'
		);
		// Linked, as a reference, or in a link: never a link in a link.
		expect(shown('[![badge](https://tracker.example/b.svg)](https://example.com)')).toBe('<p><a href="https://example.com" class="ap-link-labelled" rel="noreferrer noopener" target="_blank">badge</a></p>\n');
		expect(shown('![ref][r]\n\n[r]: https://tracker.example/r.png')).not.toContain('<img');
	});

	it('loads none without a gate, and asks with the URL as written', () => {
		expect(renderMarkdown('![cat](https://chat.example/cat.png)')).not.toContain('<img');
		const asked: unknown[] = [];
		renderMarkdown('![a](https://chat.example/a.png?x=1&y=2)', undefined, undefined, undefined, undefined, { key: 'ask', src: (src) => void asked.push(src) });
		expect(asked).toEqual(['https://chat.example/a.png?x=1&y=2']);
	});

	it('shows a custom emoji only where it may load from, else its key', () => {
		const emoji: EmojiResolver = (key) => (key === ':blob:' ? { src: 'https://tracker.example/blob.png', alt: ':blob:' } : undefined);
		expect(renderPlain('hi :blob:', undefined, undefined, undefined, emoji, fromServer)).toBe('hi :blob:');
		expect(renderPlain('hi :blob:', undefined, undefined, undefined, emoji, { key: 'any', src: (src) => src as string })).toContain('<img class="ap-cemoji"');
	});
});

describe('tables', () => {
	it('renders a GFM table with alignment, inline markdown, short rows padded and extra cells dropped', () => {
		expect(renderMarkdown('| Name | Count |\n| :-- | --: |\n| **a** | 1 |\n| b |')).toBe(
			'<div class="ap-table"><table>\n<thead>\n<tr>\n<th class="ap-align-left">Name</th>\n<th class="ap-align-right">Count</th>\n</tr>\n</thead>\n' +
				'<tbody>\n<tr>\n<td class="ap-align-left"><strong>a</strong></td>\n<td class="ap-align-right">1</td>\n</tr>\n' +
				'<tr>\n<td class="ap-align-left">b</td>\n<td class="ap-align-right"></td>\n</tr>\n</tbody>\n</table></div>\n'
		);
		// Extra cells are dropped, and a header-only table has no body.
		expect(renderMarkdown('| a |\n| - |')).not.toContain('<tbody>');
		expect(renderMarkdown('| a |\n| - |\n| 1 | 2 |')).toContain('<td>1</td>\n</tr>');
	});

	it('keeps the lines before the header as a paragraph, needs no outer pipes, and finds tables inside quotes and list items', () => {
		const html = renderMarkdown('Results\na | b\n--|--\n1 | 2');
		expect(html).toMatch(/^<p>Results<\/p>\n<div class="ap-table"><table>/);
		expect(html).toContain('<th>a</th>\n<th>b</th>');
		expect(html).toContain('<td>1</td>\n<td>2</td>');
		// Inside quotes and list items too.
		expect(renderMarkdown('> | a |\n> |---|')).toMatch(/^<blockquote>\n<div class="ap-table"><table>/);
		expect(renderMarkdown('- item\n\n  | a |\n  |---|')).toContain('<li>\n<p>item</p>\n<div class="ap-table">');
	});

	it('takes an escaped pipe as a literal, in code too, and links mentions in cells', () => {
		const html = renderMarkdown('| cmd | who |\n|---|---|\n| `a \\| b` | @alice |', resolve);
		expect(html).toContain('<td><code>a | b</code></td>');
		expect(html).toContain('data-user-id="alice"');
	});

	it('stays safe inside cells', () => {
		const html = renderMarkdown('| a | b |\n|---|---|\n| <img src=x onerror=alert(1)> | [x](javascript:alert(1)) |');
		expect(html).toContain('<td>&lt;img src=x onerror=alert(1)&gt;</td>');
		expect(html).not.toContain('<a');
	});

	it('leaves pipes that are not a table as text', () => {
		expect(renderMarkdown('a | b')).toBe('<p>a | b</p>\n');
		expect(renderMarkdown('| a | b |\n| --- |')).toBe('<p>| a | b |<br>\n| --- |</p>\n');
		expect(renderMarkdown('```\n| a |\n|---|\n```')).toBe('<pre><code>| a |\n|---|\n</code></pre>\n');
	});
});

describe('arbitrary HTML', () => {
	/** Every element the browser would build from the HTML. */
	const elements = (html: string) => {
		const template = document.createElement('template');
		template.innerHTML = html;
		return template.content.querySelectorAll('*');
	};
	/** Handlers, styles and non-http(s) links, as `tag attr=value`. */
	const unsafe = (html: string) =>
		[...elements(html)].flatMap((element) =>
			[...element.attributes]
				.filter(({ name, value }) => /^on|^style$/i.test(name) || (/^(href|src)$/i.test(name) && !/^https?:\/\//i.test(value)))
				.map(({ name, value }) => `${element.tagName} ${name}=${value}`)
		);

	const vectors = [
		'<script>alert(1)</script>',
		'<img src=x onerror=alert(1)>',
		'<div onclick="alert(1)">x</div>',
		'<iframe src="https://example.com"></iframe>',
		'<style>body{display:none}</style>',
		'<a href="javascript:alert(1)">x</a>',
		'hi <b onmouseover=alert(1)>there</b>',
		'<!-- comment --><svg onload=alert(1)>',
		'<details open ontoggle=alert(1)>',
		'> <script>alert(1)</script>',
		'- <img src=x onerror=alert(1)>',
		'# <span style="color:red">x</span>',
		'**<u>x</u>**'
	];

	it('shows raw HTML as text, in a paragraph, a quote, a list, a heading or bold', () => {
		for (const source of vectors) {
			const html = renderMarkdown(source);
			expect(html, source).toContain('&lt;');
			const tags = [...elements(html)].map((element) => element.tagName.toLowerCase());
			expect(tags.filter((tag) => !['p', 'br', 'strong', 'blockquote', 'ul', 'li', 'h1', 'a'].includes(tag)), source).toEqual([]);
			expect(unsafe(html), source).toEqual([]);
		}
	});

	it('does not link unsafe schemes', () => {
		for (const source of ['[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](vbscript:msgbox(1))', '[x](data:text/html;base64,PHNjcmlwdD4=)', '<javascript:alert(1)>', '![x](javascript:alert(1))']) {
			const html = renderMarkdown(source);
			expect(html, source).not.toMatch(/<a |<img /);
		}
		expect(renderMarkdown('[x](&#106;avascript:alert(1))')).not.toContain('<a ');
	});

	it('escapes attributes it does write', () => {
		expect(renderMarkdown('[x](https://example.com/"onmouseover="alert(1) "t\\"itle")')).not.toMatch(/"\s*onmouseover=/);
		expect(renderMarkdown('```js" onclick="alert(1)\nx\n```')).toBe('<pre><code class="language-js&quot;">x\n</code></pre>\n');
	});

	it('keeps linking bare URLs and mentions from breaking out of attributes', () => {
		for (const source of [
			'https://example.com/"onmouseover="alert(1)',
			'<a href="https://example.com/x"onmouseover="alert(1)">',
			'[x](https://example.com "t> https://example.com/y/onmouseover=alert(1)//")',
			'[x](https://example.com "@alice onmouseover=alert(1)")'
		]) {
			expect(unsafe(renderMarkdown(source, resolve)), source).toEqual([]);
			expect(unsafe(renderPlain(source, resolve)), source).toEqual([]);
		}
	});

	it('keeps inline styles and handlers out of rendered markup', () => {
		const html = renderMarkdown('| a |\n|:-:|\n| b |');
		expect(html).not.toContain('style=');
		expect(html).toContain('class="ap-align-center"');
	});
});

describe('emoji', () => {
	const emoji = (text: string) => `<span class="ap-emoji">${text}</span>`;

	it('wraps emoji in plain and markdown bodies, whole sequences at a time', () => {
		expect(renderPlain('ok 👍🏽 go')).toBe(`ok ${emoji('👍🏽')} go`);
		expect(renderMarkdown('**yes** ❤️')).toBe(`<p><strong>yes</strong> ${emoji('❤️')}</p>\n`);
		expect(renderPlain('👩‍👩‍👧 🇨🇦 1️⃣ 🏴󠁧󠁢󠁳󠁣󠁴󠁿')).toBe([emoji('👩‍👩‍👧'), emoji('🇨🇦'), emoji('1️⃣'), emoji('🏴󠁧󠁢󠁳󠁣󠁴󠁿')].join(' '));
		expect(renderPlain('🎉🎉')).toBe(emoji('🎉') + emoji('🎉'));
	});

	it('leaves text-default symbols, code and links alone', () => {
		expect(renderPlain('© ❤ ™ 1 #')).toBe('© ❤ ™ 1 #');
		expect(renderMarkdown('`🎉` [🎉](https://example.com)')).not.toContain('ap-emoji');
	});

	it('keeps mentions working beside emoji', () => {
		expect(renderPlain('🎉@alice', resolve)).toBe(`${emoji('🎉')}<button type="button" class="ap-chip ap-mention" data-user-id="alice" title="@alice">@Alice Chen</button>`);
	});
});

describe('custom emoji in text (ext:emoji)', () => {
	const images: Record<string, { src: string; alt: string; width?: number; height?: number }> = {
		':partyparrot:': { src: 'https://chat.example/e/parrot.gif', alt: ':partyparrot:' },
		':shipit:': { src: 'https://chat.example/e/shipit.png', alt: 'Squirrel in a hat', width: 64, height: 32 },
		':a:': { src: 'https://chat.example/e/a.png', alt: ':a:' },
		':b:': { src: 'https://chat.example/e/b.png', alt: ':b:' }
	};
	const emoji = (key: string) => images[key];
	/** Lets every image load: what is tested here is how they show, not where from. */
	const any: MediaCheck = { key: 'any', src: (src) => (typeof src === 'string' ? src : undefined) };
	const img = (key: string) => {
		const { src, alt, width, height } = images[key];
		return `<img class="ap-cemoji" src="${src}" alt="${alt}" title="${alt}" style="aspect-ratio: ${width && height ? `${width} / ${height}` : '1 / 1'}">`;
	};

	it('renders a key the catalog has as its image, with its alt as hover text and its aspect ratio, square without one', () => {
		expect(renderMarkdown('Shipped :partyparrot:', undefined, undefined, undefined, emoji, any)).toBe(`<p>Shipped ${img(':partyparrot:')}</p>\n`);
		expect(renderMarkdown(':shipit:', undefined, undefined, undefined, emoji, any)).toBe(`<p>${img(':shipit:')}</p>\n`);
		expect(renderPlain('plain :shipit:', undefined, undefined, undefined, emoji, any)).toBe(`plain ${img(':shipit:')}`);
	});

	it('scans left to right: adjacent keys, a time before a key, unknown keys as text', () => {
		expect(renderPlain(':a::b:', undefined, undefined, undefined, emoji, any)).toBe(img(':a:') + img(':b:'));
		expect(renderPlain('12:30:partyparrot:', undefined, undefined, undefined, emoji, any)).toBe(`12:30${img(':partyparrot:')}`);
		expect(renderPlain(':nope: :a: :Partyparrot:', undefined, undefined, undefined, emoji, any)).toBe(`:nope: ${img(':a:')} :Partyparrot:`);
		expect(renderPlain(':a:b:', undefined, undefined, undefined, emoji, any)).toBe(`${img(':a:')}b:`);
	});

	it('leaves keys in code spans and code blocks as text, and doesn\'t look without a catalog', () => {
		expect(renderMarkdown('`:a:` and\n\n```\n:b:\n```', undefined, undefined, undefined, emoji, any)).toBe('<p><code>:a:</code> and</p>\n<pre><code>:b:\n</code></pre>\n');
		expect(renderMarkdown('Shipped :partyparrot:')).toBe('<p>Shipped :partyparrot:</p>\n');
	});

	it('keeps a mention that runs into a key a mention, and the key after a space an image', () => {
		const people: MentionResolver = (id) => (id === 'ada' ? { kind: 'user', id, name: 'Ada' } : undefined);
		expect(renderPlain('@ada :a:', people, undefined, undefined, emoji, any)).toBe(`<button type="button" class="ap-chip ap-mention" data-user-id="ada" title="@ada">@Ada</button> ${img(':a:')}`);
	});

	it('lets no other style through the sanitizer', () => {
		const sneaky = (key: string) => (key === ':a:' ? { src: 'https://chat.example/a.png', alt: 'x" onerror="alert(1)' } : undefined);
		const html = renderMarkdown(':a:', undefined, undefined, undefined, sneaky, any);
		expect(html).not.toContain(' onerror="');
		expect(html).toContain('style="aspect-ratio: 1 / 1"');
		// Raw HTML stays text; an image of another class, or another style, keeps no style.
		expect(renderMarkdown('<img class="ap-cemoji" style="color: red">')).not.toContain('<img');
		const odd = (key: string) => (key === ':a:' ? { src: 'https://chat.example/a.png', alt: 'a', width: 1, height: Number.NaN } : undefined);
		expect(renderMarkdown(':a:', undefined, undefined, undefined, odd, any)).toContain('style="aspect-ratio: 1 / 1"');
	});
});

describe('role mentions (@&role)', () => {
	it('picks out @&role as a role, leaving @role a user mention and an & after a letter text', () => {
		expect(mentionSegments('ping @&mods and @alice', resolve)).toEqual([
			'ping ',
			{ target: { kind: 'role', id: 'mods' }, hash: false },
			' and ',
			{ target: { kind: 'user', id: 'alice', name: 'Alice Chen' }, hash: false }
		]);
		// `@mods` is a user ID (unknown here), never a role; `x@&mods` has no prefix.
		expect(mentionSegments('@mods x@&mods', resolve)).toEqual(['@mods x@&mods']);
		// Without resolving mentions at all, nothing is picked out.
		expect(mentionSegments('@&mods')).toEqual(['@&mods']);
	});

	it('renders a role as a chip that only reads, showing @role', () => {
		expect(renderPlain('hey @&mods.', resolve)).toBe('hey <span class="ap-chip ap-mention ap-mention-role" title="Everyone with the role mods">@mods</span>.');
	});

	it('leaves @&role as text for a resolver whose roles are another server’s (roles: false)', () => {
		const elsewhere = Object.assign((id: string) => resolve(id), { roles: false as const });
		expect(mentionSegments('ping @&mods and @alice', elsewhere)).toEqual(['ping @&mods and ', { target: { kind: 'user', id: 'alice', name: 'Alice Chen' }, hash: false }]);
		expect(renderPlain('hey @&mods.', elsewhere)).toBe('hey @&amp;mods.');
	});
});

describe('role mentions in Markdown', () => {
	it('chips @&role in rendered Markdown, but not inside code', () => {
		expect(renderMarkdown('**@&mods** `@&mods`', resolve)).toContain('<strong><span class="ap-chip ap-mention ap-mention-role" title="Everyone with the role mods">@mods</span></strong> <code>@&amp;mods</code>');
	});
});

describe('task lists', () => {
	it('draws `[ ]` and `[x]` items as disabled checkboxes, each with its source line', () => {
		const html = renderMarkdown('Todo:\n\n- [ ] Foo\n- [x] Bar\n- [X] Baz');
		expect(html).toContain('<li class="ap-task-item"><input type="checkbox" class="ap-task" data-task-line="2" disabled="">Foo</li>');
		expect(html).toContain('<li class="ap-task-item ap-task-done"><input type="checkbox" class="ap-task" data-task-line="3" checked="" disabled="">Bar</li>');
		expect(html).toContain('data-task-line="4" checked=""');
	});

	it('marks the lists that hold tasks, nested ones too, and no other', () => {
		const html = renderMarkdown('- [ ] a\n  - [x] b\n  - c\n\n1. plain');
		expect(html.match(/<ul class="ap-task-list">/g)).toHaveLength(2);
		expect(html).toContain('<ol>');
	});

	it('counts lines in nested lists and quotes, and keeps the text after the marker', () => {
		const html = renderMarkdown('> - a\n>   - [ ] **deep**');
		expect(html).toContain('data-task-line="1" disabled=""><strong>deep</strong>');
	});

	it('leaves anything else as text', () => {
		for (const source of ['- [ ]', '- [y] no', '- [x]no', '[ ] not a list', '- `[ ]` code', '- \\[ ] escaped']) {
			expect(renderMarkdown(source), source).not.toContain('<input');
		}
	});

	it('keeps an input out of a raw HTML body', () => {
		expect(renderMarkdown('<input type="text"> - [ ] x')).not.toContain('<input');
	});

	it('names the line `toggleTask` rewrites', () => {
		const source = 'a\n\n- b\n  - [ ] c\n\n> - [x] d';
		const lines = [...renderMarkdown(source).matchAll(/data-task-line="(\d+)"/g)].map((match) => Number(match[1]));
		expect(lines).toEqual([3, 5]);
		expect(toggleTask(source, 3, true)).toBe('a\n\n- b\n  - [x] c\n\n> - [x] d');
		expect(toggleTask(source, 5, false)).toBe('a\n\n- b\n  - [ ] c\n\n> - [ ] d');
	});

	it('leaves checkboxes out of plain text', () => {
		expect(markdownText('- [ ] Foo\n- [x] Bar')).toBe('Foo\nBar');
	});
});

describe('hasTaskItems', () => {
	it('finds a task list item as it renders: in a list item, with something after its marker', () => {
		expect(hasTaskItems('Lunch:\n\n- [ ] soup')).toBe(true);
		expect(hasTaskItems('> 1. [x] done')).toBe(true);
		expect(hasTaskItems('- \u202A[ ] milk')).toBe(true);
	});

	it('finds none where no checkbox renders: a bare marker, code, a quote in an item, or outside a list', () => {
		expect(hasTaskItems('* [X]')).toBe(false);
		expect(hasTaskItems('- [ ]   ')).toBe(false);
		expect(hasTaskItems('```\n- [ ] step\n```')).toBe(false);
		expect(hasTaskItems('    - [ ] code')).toBe(false);
		expect(hasTaskItems('- > [ ] x')).toBe(false);
		expect(hasTaskItems('[ ] not in a list')).toBe(false);
		expect(hasTaskItems('- [ ]x')).toBe(false);
	});
});

describe('spoilers', () => {
	const SPAN = '<span class="ap-spoiler" tabindex="0" role="button" aria-label="Spoiler" title="Spoiler">';

	it('hides `||text||` behind a button named only Spoiler', () => {
		expect(renderMarkdown('The butler ||did it||.')).toBe(`<p>The butler ${SPAN}did it</span>.</p>\n`);
	});

	it('nests with emphasis, links, code and mentions, and with itself', () => {
		expect(renderMarkdown('**||bold||** ||*it*|| ||`code`||')).toContain(`<strong>${SPAN}bold</span></strong> ${SPAN}<em>it</em></span> ${SPAN}<code>code</code></span>`);
		expect(renderMarkdown('||see [here](https://example.com)||')).toContain(`${SPAN}see <a href="https://example.com"`);
		expect(renderMarkdown('||@alice||', resolve)).toContain(`${SPAN}<button type="button" class="ap-chip ap-mention" data-user-id="alice"`);
		expect(renderMarkdown('||a ||b|| c||')).toContain(`${SPAN}a ${SPAN}b</span> c</span>`);
	});

	it('leaves bars that open or close nothing as text: spaced, single, unmatched, escaped, or in code', () => {
		for (const source of ['a || b', 'a | b', '||open', 'shut||', '\\||no\\||', '`||code||`', '||\n||']) {
			expect(renderMarkdown(source), source).not.toContain('ap-spoiler');
		}
		expect(renderMarkdown('|||odd|||')).toContain(`|${SPAN}odd</span>|`);
	});

	it('keeps table cells apart, where a spoiler needs its bars escaped', () => {
		const html = renderMarkdown('| a | b |\n|---|---|\n| \\|\\|x\\|\\| | y |');
		expect(html).toContain(`<td>${SPAN}x</span></td>`);
		expect(html).toContain('<td>y</td>');
	});

	it('shows none of a spoiler in plain text, however long it was', () => {
		expect(markdownText('The butler ||did **it**|| and ||a ||b|| c||.')).toBe('The butler ▒▒▒▒▒ and ▒▒▒▒▒.');
		expect(markdownText('a || b')).toBe('a || b');
	});
});

describe('maskSpoilers', () => {
	it('hides spoilers in Markdown as written, and leaves bars that hide nothing', () => {
		expect(maskSpoilers('||a|| and ||b c|| then a || b')).toBe('▒▒▒▒▒ and ▒▒▒▒▒ then a || b');
		expect(maskSpoilers('no bars')).toBe('no bars');
	});
});
