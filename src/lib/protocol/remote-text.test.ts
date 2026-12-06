import { describe, expect, it } from 'vitest';
import { idHost, originMention } from './remote-text';

describe('idHost (ext:remote)', () => {
	it('is the host and port a remote user_id ends with: lowercased host, port as written, even the default', () => {
		expect(idHost('wss://b.example/ws')).toBe('b.example');
		expect(idHost('WSS://B.Example:8443/ws')).toBe('b.example:8443');
		// Not as a client shows it (addressHost), which leaves the scheme's own port out.
		expect(idHost('wss://b.example:443/ws')).toBe('b.example:443');
		expect(idHost('ircs://irc.libera.chat:6697')).toBe('irc.libera.chat:6697');
		expect(idHost('https://slack.com')).toBe('slack.com');
	});

	it('is nothing for what is no such address', () => {
		for (const address of ['b.example', 'mailto:bob@b.example', 'wss://bob@b.example/ws', 'wss:///ws', '']) expect(idHost(address)).toBeUndefined();
	});
});

describe('originMention (ext:remote)', () => {
	// The recipe's example: Bob of b.example writes "Done, @carol@a.example and @dave." in a room a.example owns.
	it('on a.example, the owner: @carol@a.example is its own carol, @dave is b.example’s', () => {
		const mentions = ['carol', 'dave@b.example'];
		expect(originMention('carol@a.example', 'b.example', mentions)).toBe('carol');
		expect(originMention('dave', 'b.example', mentions)).toBe('dave@b.example');
	});

	it('on c.example, another mirror: a third server’s user keeps their ID', () => {
		const mentions = ['carol@a.example', 'dave@b.example'];
		expect(originMention('carol@a.example', 'b.example', mentions)).toBe('carol@a.example');
		expect(originMention('dave', 'b.example', mentions)).toBe('dave@b.example');
	});

	it('takes y@h over y where mentions lists both', () => {
		expect(originMention('carol@a.example', 'b.example', ['carol', 'carol@a.example'])).toBe('carol@a.example');
	});

	it('refers to no one whom mentions doesn’t list, so the token stays text', () => {
		expect(originMention('erin', 'b.example', ['carol', 'erin'])).toBeUndefined();
		expect(originMention('erin@a.example', 'b.example', ['carol'])).toBeUndefined();
		// An origin without a host as user_ids use it: @x refers to no one.
		expect(originMention('dave', undefined, ['dave'])).toBeUndefined();
	});

	it('keeps the origin’s port as written', () => {
		expect(originMention('dave', 'b.example:8443', ['dave@b.example:8443'])).toBe('dave@b.example:8443');
		expect(originMention('dave', 'b.example', ['dave@b.example:8443'])).toBeUndefined();
	});
});
