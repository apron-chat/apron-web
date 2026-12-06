// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import SignInForm from './SignInForm.svelte';
import * as dom from '$lib/test/dom';
import { byLabel, byText } from '$lib/test/queries';

function render(props: Record<string, unknown>) {
	dom.render(SignInForm, { schemes: ['guest', 'webauthn', 'email', 'external', 'token'], scheme: 'guest', submit: 'Connect', ...props });
	return document.querySelector('form')!;
}

/** The fields the form shows, by their labels, and the Passkey choices if it offers them. */
const fields = () => [
	...[...document.querySelectorAll<HTMLLabelElement>('form label')].map((label) => label.firstChild?.textContent?.trim()),
	...[...document.querySelectorAll('[role="radiogroup"][aria-label="Passkey"] [role="radio"]')].map((choice) => choice.querySelector('.ap-choice-title')?.textContent)
];

/** A choice's name: its text but its kind (External), which only the stacked picker shows. */
const choiceName = (tab: Element) => [...tab.childNodes].filter((node) => !(node instanceof Element && node.classList.contains('ap-seg-kind'))).map((node) => node.textContent).join('');

describe('SignInForm', () => {
	it('labels the schemes it knows, and an unknown one by its name, and shows the fields each takes, the display name only where asked', () => {
		render({ schemes: ['webauthn', 'external', 'ext:sso'], scheme: 'external' });
		const tabs = [...document.querySelectorAll('[role="radio"]')];
		expect(tabs.map((tab) => tab.textContent)).toEqual(['Passkey', 'External', 'ext:sso']);
		expect(tabs.map((tab) => tab.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
		dom.unmount();
		// Each shows the fields it takes, and the display name only where asked.
		render({ scheme: 'token', askName: false });
		expect(fields()).toEqual(['Token']);
		dom.unmount();
		render({ scheme: 'token', askName: true });
		expect(fields()).toEqual(['Token', 'Your name, if this is an invite']);
		dom.unmount();
		render({ scheme: 'email' });
		expect(fields()).toEqual(['Email', 'Display name']);
		dom.unmount();
		render({ scheme: 'webauthn', passkeyChoice: true, askName: false });
		expect(fields()).toEqual(['Sign in', 'Create account']);
	});

	it('calls each scheme by the name given (a server’s label, §3.2), as text, and the Token field by the token’s', () => {
		render({ schemes: ['guest', 'external', 'token'], scheme: 'token', askName: false, names: { external: '<b>Acme</b> SSO', token: 'Invite code' } });
		expect([...document.querySelectorAll('[role="radio"]')].map(choiceName)).toEqual(['Guest', '<b>Acme</b> SSO', 'Invite code']);
		expect(document.querySelector('b')).toBeNull();
		expect(fields()).toEqual(['Invite code']);
	});

	it('marks an external way by a name of its own External, for the stacked picker alone (its CSS), and not in its accessible name', () => {
		render({ schemes: ['webauthn', 'external:ethereum', 'external:bluesky', 'guest'], scheme: 'webauthn', askName: false, names: { 'external:ethereum': 'Ethereum', 'external:bluesky': 'Bluesky' } });
		const kinds = [...document.querySelectorAll('[role="radio"]')].map((tab) => tab.querySelector('.ap-seg-kind')?.textContent ?? '');
		expect(kinds).toEqual(['', 'External', 'External', '']);
		expect([...document.querySelectorAll('.ap-seg-kind')].every((kind) => kind.getAttribute('aria-hidden') === 'true')).toBe(true);
		// The one external choice, by this form's own name, needs no mark.
		dom.unmount();
		render({ schemes: ['webauthn', 'external'], scheme: 'webauthn', askName: false });
		expect(document.querySelectorAll('.ap-seg-kind')).toHaveLength(0);
		// Nor one whose own name says so already.
		dom.unmount();
		render({ schemes: ['webauthn', 'external:sso', 'external:x'], scheme: 'webauthn', askName: false, names: { 'external:sso': 'External login', 'external:x': 'Externally Hosted' } });
		expect([...document.querySelectorAll('[role="radio"]')].map((tab) => tab.querySelector('.ap-seg-kind')?.textContent ?? '')).toEqual(['', '', 'External']);
	});

	it('says where a code went: an email keeps its address, with a way to start again', () => {
		const onrestart = vi.fn();
		render({ scheme: 'email', email: 'ada@example.com', sent: { scheme: 'email', email: 'ada@example.com' }, onrestart });
		expect([byLabel('Email').value, byLabel('Email').disabled]).toEqual(['ada@example.com', true]);
		expect(byLabel('Code').inputMode).toBe('numeric');
		expect(dom.byRole('status').textContent).toContain('If ada@example.com can sign in here');
		dom.button('Use another address, or send a new code').click();
		expect(onrestart).toHaveBeenCalledOnce();
	});

	it('says the hint as a status, which is there before its news, and waits while busy', () => {
		const form = render({ hint: 'No token needed.', busy: true, secondary: { label: 'Cancel', onclick: () => {} } });
		// Already a live region while busy, so that what replaces the hint once the wait ends is announced.
		expect(byText('No token needed.').getAttribute('role')).toBe('status');
		expect(form.querySelector('.ap-typing-dots')).not.toBeNull();
		const submit = dom.button('Connect');
		expect([submit.type, submit.disabled]).toEqual(['submit', true]);
		expect(dom.button('Cancel').disabled).toBe(false);
	});

	it('shows what the hint quotes in backticks as code', () => {
		render({ hint: 'Each server has its own accounts: sign in with a passkey you saved for `chat.example`.' });
		const hint = document.querySelector('.ap-form-hint')!;
		expect(hint.textContent).toBe('Each server has its own accounts: sign in with a passkey you saved for chat.example.');
		expect([...hint.querySelectorAll('code')].map((code) => code.textContent)).toEqual(['chat.example']);
	});

	it('marks the passkey choice it nudges toward, only while another is chosen', () => {
		const nudged = () => [...document.querySelectorAll('.ap-choice-nudge .ap-choice-title')].map((title) => title.textContent);
		render({ scheme: 'webauthn', passkeyChoice: true, passkeyMode: 'login', passkeyNudge: 'register' });
		expect(nudged()).toEqual(['Create account']);
		document.body.innerHTML = '';
		render({ scheme: 'webauthn', passkeyChoice: true, passkeyMode: 'register', passkeyNudge: 'register' });
		expect(nudged()).toEqual([]);
	});
});
