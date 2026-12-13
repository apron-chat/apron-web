// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { NOWHERE, sanitizeHtml, type MediaCheck } from './sanitize';

const fromServer: MediaCheck = { key: 'chat.example', src: (src) => (typeof src === 'string' && src.startsWith('https://chat.example/') ? src : undefined) };
const embed = (html: string, media = fromServer) => sanitizeHtml(html, 'embed', media);

describe('sanitizeHtml: media in an HTML embed (§4.8)', () => {
	it('keeps an image from where media may load, and makes any other a link to it', () => {
		expect(embed('<img src="https://chat.example/a.png" alt="A">')).toBe('<img src="https://chat.example/a.png" alt="A">');
		expect(embed('<p><img src="https://tracker.example/t.gif" alt="Pixel"></p>')).toBe('<p><a href="https://tracker.example/t.gif" target="_blank" rel="noreferrer noopener">Pixel</a></p>');
	});

	it('drops every other way to load: srcset, background, data, ping, and a poster from elsewhere', () => {
		const html = embed('<img src="https://chat.example/a.png" srcset="https://tracker.example/2x.png 2x"><table background="https://tracker.example/bg.png"><tbody><tr><td>x</td></tr></tbody></table><a href="https://example.com" ping="https://tracker.example/ping">go</a><video src="https://chat.example/v.mp4" poster="https://tracker.example/p.jpg"></video>');
		expect(html).not.toContain('tracker.example');
		expect(html).toContain('<video src="https://chat.example/v.mp4"></video>');
	});

	it('takes a video or audio from elsewhere for a link, and drops its sources and captions from elsewhere', () => {
		expect(embed('<audio src="https://tracker.example/a.mp3"></audio>')).toBe('<a href="https://tracker.example/a.mp3" target="_blank" rel="noreferrer noopener">https://tracker.example/a.mp3</a>');
		expect(embed('<video><source src="https://tracker.example/v.mp4"><source src="https://chat.example/v.mp4"><track src="https://tracker.example/c.vtt"></video>')).toBe('<video><source src="https://chat.example/v.mp4"></video>');
	});

	it('loads nothing with no gate, and keeps no SVG, MathML, style or script', () => {
		expect(embed('<img src="https://chat.example/a.png" alt="A">', NOWHERE)).not.toContain('<img');
		const html = embed('<svg><image href="https://tracker.example/s.png"></image></svg><math><mi>x</mi></math><style>p{background:url(https://tracker.example/s)}</style><p style="background:url(https://tracker.example/s)">x</p><script>1</script>');
		expect(html).not.toContain('tracker.example');
		expect(html).not.toMatch(/<svg|<math|<style|<script/);
	});

	it('keeps media inline in the markup, which loads from nowhere, and never shows where a hidden image pointed', () => {
		const svg = 'data:image/svg+xml;base64,PHN2Zy8+';
		expect(embed(`<img src="${svg}" alt="Logo">`, NOWHERE)).toBe(`<img src="${svg}" alt="Logo">`);
		expect(embed('<p><img src="/relative.png"></p>', NOWHERE)).toBe('<p></p>');
		expect(embed('<p><img src="/relative.png" alt="Chart"></p>', NOWHERE)).toBe('<p>Chart</p>');
	});

	it('asks before loading what a click may load: Load, and Always load and Block where its site can be trusted', () => {
		const asking: MediaCheck = {
			key: 'chat.example ask',
			src: fromServer.src,
			ask: (src) => (typeof src === 'string' && /^https?:/.test(src) ? { url: src, host: new URL(src).host, ...(src.startsWith('https:') ? { origin: new URL(src).origin } : {}) } : undefined)
		};
		const box = (what: string, url: string, host: string, origin?: string, kind = 'image') =>
			`<span class="ap-media-ask ap-media-ask-${kind}"><span class="ap-media-ask-label"><span class="ap-media-ask-what">${what}</span> <span class="ap-media-ask-url">${url}</span></span>` +
			`<span class="ap-media-ask-actions"><button class="ap-btn ap-btn-quiet ap-btn-sm" type="button" data-media-load="${url}" aria-label="Load ${what} from ${host}">Load</button>` +
			(origin
				? `<button class="ap-btn ap-btn-quiet ap-btn-sm" type="button" data-media-trust="${origin}" aria-label="Always load from ${host}" title="Adds ${host} to Trusted origins"><span class="ap-media-ask-btntext">Always load from</span> <span class="ap-media-ask-host">${host}</span></button>` +
					`<button class="ap-btn ap-btn-quiet ap-btn-sm" type="button" data-media-block="${origin}" aria-label="Block ${host}" title="Adds ${host} to Blocked origins"><span class="ap-media-ask-btntext">Block</span> <span class="ap-media-ask-host">${host}</span></button>`
				: '') +
			'</span></span>';
		expect(embed('<p><img src="https://tracker.example/t.gif" alt="Chart"></p>', asking)).toBe(`<p>${box('Chart', 'https://tracker.example/t.gif', 'tracker.example', 'https://tracker.example')}</p>`);
		expect(embed('<img src="http://plain.example/t.gif">', asking)).toBe(box('Image', 'http://plain.example/t.gif', 'plain.example'));
		// A video whose every source may not load asks for the first.
		expect(embed('<video><source src="https://tracker.example/v.mp4"><source src="https://tracker.example/v.webm"></video>', asking)).toBe(box('Video', 'https://tracker.example/v.mp4', 'tracker.example', 'https://tracker.example', 'video'));
		// In a link, a button can't be: the image's words stay in it, and the asks go after it, in order.
		expect(embed('<a href="https://example.com"><img src="https://a.example/1.png" alt="One"><img src="https://b.example/2.png" alt="Two"></a>', asking)).toBe(
			`<a href="https://example.com" target="_blank" rel="noreferrer noopener">OneTwo</a>${box('One', 'https://a.example/1.png', 'a.example', 'https://a.example')}${box('Two', 'https://b.example/2.png', 'b.example', 'https://b.example')}`
		);
		// What the server's own gate allows still loads; a custom emoji still shows its key.
		expect(embed('<img src="https://chat.example/a.png" alt="A">', asking)).toBe('<img src="https://chat.example/a.png" alt="A">');
		expect(sanitizeHtml('<img class="ap-cemoji" src="https://tracker.example/e.png" alt=":e:">', 'message', asking)).toBe(':e:');
	});

	it('keeps no Load, Always load or Block from the markup itself: only the sanitizer writes them', () => {
		const html = embed('<span data-media-load="https://tracker.example/t.gif" data-media-trust="https://tracker.example">x</span><button data-media-trust="https://tracker.example">Always load</button><button data-media-block="https://tracker.example">Block</button>');
		expect(html).not.toContain('data-media');
		expect(sanitizeHtml('<span data-media-trust="https://tracker.example">x</span>', 'message', fromServer)).not.toContain('data-media');
	});

	it('opens an embed’s links in a new tab, without a referrer', () => {
		expect(embed('<a href="https://example.com">x</a>')).toBe('<a href="https://example.com" target="_blank" rel="noreferrer noopener">x</a>');
	});

	it('keeps tables, lists and text as they are', () => {
		const html =
			'<h3>Build 42</h3><table><caption>Services</caption><thead><tr><th scope="col">Service</th><th>Status</th></tr></thead><tbody><tr><td colspan="2">api</td></tr></tbody></table>' +
			'<ol start="3"><li>one</li><li><b>two</b> <code>x</code></li></ol><ul><li><em>a</em></li></ul><dl><dt>p99</dt><dd>182 ms</dd></dl>' +
			'<blockquote><p>quoted</p></blockquote><pre><code>log</code></pre><details><summary>More</summary><p>hidden</p></details>';
		expect(embed(html)).toBe(html);
	});

	it('names none of the page’s own parts, and shows nothing on its own', () => {
		// The app's fixed scrim and banner, worn to draw over the room and its composer.
		expect(embed('<div class="ap-popover-scrim"></div><div class="ap-banner-float ap-connect-card" id="composer" role="alert" tabindex="0">Reconnect</div>')).toBe('<div></div><div>Reconnect</div>');
		expect(embed('<p hidden popover aria-label="Send" style="position: fixed">x</p><details open><summary>s</summary></details><dialog open>d</dialog><marquee>m</marquee>')).toBe('<p>x</p><details><summary>s</summary></details>dm');
	});

	it('keeps no image map, whose areas link anywhere', () => {
		const html = embed('<img src="https://chat.example/a.png" usemap="#m"><map name="m"><area shape="rect" coords="0,0,9,9" href="https://evil.example/"></map>');
		expect(html).toBe('<img src="https://chat.example/a.png">');
	});

	it('remembers each result by its markup and its gate', () => {
		const html = '<img src="https://chat.example/a.png" alt="A">';
		expect(embed(html)).toContain('<img');
		expect(embed(html, NOWHERE)).not.toContain('<img');
		expect(embed(html)).toContain('<img');
	});

	it('never takes one gate and markup for another whose key runs into the markup', () => {
		// A gate's key holds line breaks of its own, between the URLs clicked to load.
		const loads: MediaCheck = { key: 'chat.example', src: fromServer.src };
		const none: MediaCheck = { key: 'chat.example\nhttps://clicked.example/a.png', src: () => undefined };
		expect(embed('https://clicked.example/a.png\n<img src="https://chat.example/a.png" alt="A">', loads)).toContain('<img');
		expect(embed('<img src="https://chat.example/a.png" alt="A">', none)).toBe('<a href="https://chat.example/a.png" target="_blank" rel="noreferrer noopener">A</a>');
	});
});

describe('sanitizeHtml: spoilers', () => {
	it("keeps a spoiler's tabindex and role in a body, on its span alone, as the renderer writes them", () => {
		const spoiler = '<span class="ap-spoiler" tabindex="0" role="button" aria-label="Spoiler" title="Spoiler">x</span>';
		expect(sanitizeHtml(spoiler, 'message', NOWHERE)).toBe(spoiler);
		expect(sanitizeHtml('<span class="ap-spoiler" tabindex="-1" role="link">x</span>', 'message', NOWHERE)).toBe('<span class="ap-spoiler">x</span>');
		expect(sanitizeHtml('<span class="ap-task" tabindex="0" role="button">x</span>', 'message', NOWHERE)).toBe('<span class="ap-task">x</span>');
	});

	it('keeps none of it in an embed, whose markup names none of the page', () => {
		expect(embed('<span tabindex="0" role="button" class="ap-spoiler">x</span>')).toBe('<span>x</span>');
		expect(embed('<span class="ap-spoiler" tabindex="0" role="button">x</span>')).toBe('<span>x</span>');
	});
});
