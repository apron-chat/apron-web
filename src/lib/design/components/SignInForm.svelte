<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	import Button from './Button.svelte';
	import TypingDots from './TypingDots.svelte';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { segFit } from './seg-fit';

	const LABELS: Record<string, string> = { guest: 'Guest', webauthn: 'Passkey', email: 'Email', external: 'External', token: 'Token' };
	/** On Passkey, the two paths: each a title and what it does. */
	const PASSKEY_CHOICES = [
		['login', 'Sign in', 'I have a passkey'],
		['register', 'Create account', 'I’m new here']
	] as const;

	/** The sign-in card, a form: its submit is the caller's `onsubmit`. */
	interface Props {
		/** The form's submit: connect, or sign in with the scheme shown. */
		onsubmit?: (event: SubmitEvent) => void;
		/** Names the form (its `aria-label`), such as "Sign in". */
		label?: string;
		/** Where the sign-in stands, as `data-phase` on the form, for tests and styles to read. */
		phase?: string;
		/** Shown at the top of the card, such as a ConnectHeader (the title, the welcome and the Server field). */
		header?: Snippet;
		/** The sign-in schemes to offer (§3.1 `auth`, then the rest of `signup`), in order; an unknown one shows by its name. With one, there is nothing to choose and no Sign in with row. */
		schemes: string[];
		/** What to call each scheme, over this form's own names (Guest, Passkey, Email, External, Token): the server's labels (§3.2), as plain text. The Token field takes the token's name as its label. */
		names?: Record<string, string>;
		/** Shows the chosen scheme's fields; off before the server has said which schemes it offers, when the card is its address alone. */
		fields?: boolean;
		/** The scheme shown; its fields follow (Token a token, Email an address). */
		scheme: string;
		onscheme?: (scheme: string) => void;
		/** On Passkey, where passkeys both sign in and create accounts: asks which (`passkeyMode`), never a guess. */
		passkeyChoice?: boolean;
		passkeyMode?: 'login' | 'register';
		onpasskeymode?: (mode: 'login' | 'register') => void;
		/** Marks that passkey choice with a dot, while another is chosen, to draw the eye to it; the error or hint says why. */
		passkeyNudge?: 'login' | 'register';
		/** `bind:token`, `bind:email`, `bind:code` and `bind:name` (the display name; under Token, an optional name for an invite). */
		token?: string;
		email?: string;
		code?: string;
		name?: string;
		/** Asks a display name; not where it isn't used, such as signing in with a passkey. Under Token it asks an optional name, for an invite. */
		askName?: boolean;
		/** The code asked for (§4.11): its field shows, and the hint says where it went, emailed to `email`. */
		sent?: { scheme: 'email'; email?: string };
		/** Gives up the code asked for: Use another address, or send a new code. */
		onrestart?: () => void;
		/** What the chosen scheme does, or what to do next. Text between backticks shows as code, such as a server's host. */
		hint?: string;
		/** The hint in a status's colour, such as `warn` when the submit now does something else. */
		hintTone?: 'warn';
		/** The server's error `message` when it gave one (§1.1). */
		error?: string;
		/** Something is under way: the controls wait, and dots show by the submit. */
		busy?: boolean;
		/** The submit doesn't wait while `busy`: it offers another go at what's under way, such as Try again for a sign-in window that may be closed. */
		submitWhileBusy?: boolean;
		/** The submit's label, such as Connect or Email me a code. */
		submit: string;
		/** The submit goes somewhere else, such as the server's own sign-in page: drawn apart from the usual submit, and this is what it reads as. */
		submitElsewhere?: string;
		/** The submit opens a new tab, such as Connect to another server: a new-tab icon follows its label, and it reads as `submit`, in a new tab. */
		submitNewTab?: boolean;
		/** A quiet action before the submit, such as Cancel or Stay a guest. */
		secondary?: { label: string; onclick: () => void };
		/** `data-testid` on the submit. */
		submitTestid?: string;
		/** `data-testid` on the Token, Email, Code and Display name fields. */
		tokenTestid?: string;
		emailTestid?: string;
		codeTestid?: string;
		nameTestid?: string;
		/** `data-testid` on the passkey choice; each of its two options takes it with `-login` or `-register` after. */
		passkeyChoiceTestid?: string;
		/** Classes for the form, added to its own. */
		class?: ClassValue;
	}
	let {
		header, schemes, names, fields = true, scheme, onscheme, passkeyChoice = false, passkeyMode = 'login', onpasskeymode, passkeyNudge, token = $bindable(''), email = $bindable(''), code = $bindable(''), name = $bindable(''),
		askName = true, sent, onrestart, hint, hintTone, error, busy = false, submitWhileBusy = false, submit, submitElsewhere, submitNewTab = false, secondary,
		submitTestid, tokenTestid, emailTestid, codeTestid, nameTestid, passkeyChoiceTestid, onsubmit, label, phase, class: className
	}: Props = $props();
	const nameOf = (candidate: string) => names?.[candidate] ?? LABELS[candidate] ?? candidate;
	/** An external way (`external`, or one of its options, `external:<id>`), which goes on to the server's sign-in page: marked by the icon for that. */
	const isExternal = (candidate: string) => candidate === 'external' || candidate.startsWith('external:');
	/** The choices' names, as one string: the picker fits them again only when one changes. */
	const shownNames = $derived(JSON.stringify(schemes.map(nameOf)));
</script>

<form aria-label={label} data-phase={phase} class={['ap-connect-card', className]} {onsubmit}>
	{@render header?.()}
	{#if fields && schemes.length > 1}
		<div class="ap-seg ap-seg-names" role="radiogroup" aria-label="Sign in with" {@attach segFit(JSON.parse(shownNames))}>
			{#each schemes as candidate (candidate)}
				<button class="ap-seg-item" class:ap-seg-on={scheme === candidate} type="button" role="radio" aria-checked={scheme === candidate} disabled={busy} onclick={() => onscheme?.(candidate)}>{#if isExternal(candidate)}<span class="ap-seg-marked"><ExternalLink class="ap-icon ap-seg-kind" aria-hidden="true" />{nameOf(candidate)}</span>{:else}{nameOf(candidate)}{/if}</button>
			{/each}
		</div>
	{/if}
	{#if fields}
		{#if passkeyChoice}
			<div class="ap-choice" role="radiogroup" aria-label="Passkey" data-testid={passkeyChoiceTestid}>
				{#each PASSKEY_CHOICES as [value, title, text] (value)}
					<button class="ap-choice-item" class:ap-choice-on={passkeyMode === value} class:ap-choice-nudge={passkeyNudge === value && passkeyMode !== value} type="button" role="radio" aria-checked={passkeyMode === value} data-testid={passkeyChoiceTestid ? `${passkeyChoiceTestid}-${value}` : undefined} disabled={busy} onclick={() => onpasskeymode?.(value)}>
						<span class="ap-choice-title">{title}</span>
						<span class="ap-choice-text">{text}</span>
					</button>
				{/each}
			</div>
		{/if}
		{#if scheme === 'token'}
			<label class="ap-fieldlabel">{nameOf('token')}
				<input class="ap-field ap-field-mono" data-testid={tokenTestid} type="password" bind:value={token} placeholder="From the server" disabled={busy} autocomplete="off" spellcheck="false" />
			</label>
			{#if askName}
				{@render nameField()}
			{/if}
		{:else}
			{#if scheme === 'email'}
				<label class="ap-fieldlabel">Email
					<input class="ap-field" data-testid={emailTestid} type="email" bind:value={email} placeholder="you@example.com" disabled={busy || Boolean(sent)} autocomplete="email" spellcheck="false" />
				</label>
			{/if}
			{#if sent}
				<label class="ap-fieldlabel">Code
					<!-- svelte-ignore a11y_autofocus -->
					<input class="ap-field ap-field-mono" data-testid={codeTestid} bind:value={code} placeholder="From the email" disabled={busy} inputmode="numeric" autocomplete="one-time-code" autocapitalize="none" autocorrect="off" spellcheck="false" autofocus />
				</label>
			{/if}
			{#if askName}
				{@render nameField()}
			{/if}
		{/if}
	{/if}
	{#if sent?.scheme === 'email'}
		<p class="ap-form-hint" role="status">If {sent.email} can sign in here, a code is on its way. Enter it, or open the link in the email.</p>
		<button class="ap-link ap-connect-other" type="button" disabled={busy} onclick={onrestart}>Use another address, or send a new code</button>
	{:else if hint}
		<p class={['ap-form-hint', hintTone && `ap-tone-${hintTone}`]} role="status">{#each hint?.split('`') ?? [] as part, index (index)}{#if index % 2}<code>{part}</code>{:else}{part}{/if}{/each}</p>
	{/if}
	{#if error}<p class="ap-form-note ap-tone-danger" role="alert">{#each error.split('`') as part, index (index)}{#if index % 2}<code>{part}</code>{:else}{part}{/if}{/each}</p>{/if}
	<div class="ap-connect-actions">
		{#if busy}<TypingDots />{/if}
		{#if secondary}
			<Button variant="ghost" label={secondary.label} onclick={secondary.onclick} />
		{/if}
		{#if submitNewTab}
			<Button type="submit" variant="primary" class="ap-btn-newtab" aria-label="{submit}, in a new tab" data-testid={submitTestid} disabled={busy && !submitWhileBusy}>{submit}<ExternalLink class="ap-icon" aria-hidden="true" /></Button>
		{:else}
			<Button type="submit" variant="primary" class={submitElsewhere ? 'ap-btn-elsewhere' : undefined} aria-label={submitElsewhere} data-testid={submitTestid} disabled={busy && !submitWhileBusy} label={submit} />
		{/if}
	</div>
</form>

{#snippet nameField()}
	<label class="ap-fieldlabel">{scheme === 'token' ? 'Your name, if this is an invite' : 'Display name'}
		<input class="ap-field" data-testid={nameTestid} bind:value={name} placeholder={scheme === 'webauthn' ? 'Names your account and its passkey' : scheme === 'token' ? 'Optional' : 'How others see you'} disabled={busy} maxlength="64" autocomplete="nickname" spellcheck="false" />
	</label>
{/snippet}
