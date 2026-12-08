import { describe, expect, it } from 'vitest';
import { ConnectionLost } from '$lib/protocol/client';
import { RequestTimeout } from '$lib/protocol/client-internals';
import { RateLimitError } from '$lib/protocol/client-types';
import { outcomeOf } from './outcome';

const coded = (code: number, message = 'No') => Object.assign(new Error(message), { code });

describe('outcomeOf', () => {
	it('waits for the connection when it went with the request, or is down now', () => {
		expect(outcomeOf(new ConnectionLost('Connection closed', true), true)).toEqual({ kind: 'lost' });
		expect(outcomeOf(new RequestTimeout('message'), false)).toEqual({ kind: 'lost' });
		// Whatever the answer, it isn't judged on a connection that's gone.
		expect(outcomeOf(coded(-32602), false)).toEqual({ kind: 'lost' });
	});

	it('goes again by itself when unanswered on a connection still up, asked to wait, or the server failed', () => {
		expect(outcomeOf(new RequestTimeout('message'), true)).toEqual({ kind: 'timeout' });
		expect(outcomeOf(new RateLimitError('Slow down', 'Slow down', 1234), true)).toEqual({ kind: 'rate', until: 1234, everyRoom: true });
		expect(outcomeOf(new RateLimitError('Slow down', 'Slow down', 1234, 'upload'), true)).toEqual({ kind: 'rate', until: 1234, everyRoom: false });
		expect(outcomeOf(coded(-32603, 'Busy'), true)).toEqual({ kind: 'internal', why: 'Busy' });
		expect(outcomeOf(coded(-32603, ''), true)).toEqual({ kind: 'internal', why: 'Server error' });
	});

	it('waits for you on a refusal: one it doesn’t know too', () => {
		for (const code of [-32001, -32003, -32600, -32601, -32602, -32700, -31999, 42]) {
			expect(outcomeOf(coded(code, 'Not allowed'), true)).toEqual({ kind: 'refused', why: 'Not allowed' });
		}
		expect(outcomeOf(new Error(''), true)).toEqual({ kind: 'refused', why: 'Refused' });
		expect(outcomeOf('?', true)).toEqual({ kind: 'refused', why: 'Refused' });
	});
});
