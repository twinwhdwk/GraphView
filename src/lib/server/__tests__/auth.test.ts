import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { vi } from 'vitest';

describe('auth (Basic Auth, opt-in via env vars)', () => {
	beforeEach(() => {
		vi.resetModules();
		delete process.env.BASIC_AUTH_USER;
		delete process.env.BASIC_AUTH_PASS;
	});

	afterEach(() => {
		delete process.env.BASIC_AUTH_USER;
		delete process.env.BASIC_AUTH_PASS;
	});

	it('is not configured and allows everything when env vars are unset (default, zero-risk)', async () => {
		const { isAuthConfigured, isAuthorized } = await import('../auth');
		expect(isAuthConfigured()).toBe(false);
		expect(isAuthorized(null)).toBe(true);
		expect(isAuthorized('garbage')).toBe(true);
	});

	it('rejects requests with no/garbage Authorization header once configured', async () => {
		process.env.BASIC_AUTH_USER = 'alice';
		process.env.BASIC_AUTH_PASS = 'secret';
		const { isAuthConfigured, isAuthorized } = await import('../auth');
		expect(isAuthConfigured()).toBe(true);
		expect(isAuthorized(null)).toBe(false);
		expect(isAuthorized('Bearer sometoken')).toBe(false);
		expect(isAuthorized('Basic not-valid-base64!!!')).toBe(false);
	});

	it('rejects wrong credentials and accepts correct ones', async () => {
		process.env.BASIC_AUTH_USER = 'alice';
		process.env.BASIC_AUTH_PASS = 'secret';
		const { isAuthorized } = await import('../auth');

		const wrong = 'Basic ' + Buffer.from('alice:wrongpass').toString('base64');
		expect(isAuthorized(wrong)).toBe(false);

		const right = 'Basic ' + Buffer.from('alice:secret').toString('base64');
		expect(isAuthorized(right)).toBe(true);
	});

	it('handles a password that itself contains a colon', async () => {
		process.env.BASIC_AUTH_USER = 'alice';
		process.env.BASIC_AUTH_PASS = 'sec:ret';
		const { isAuthorized } = await import('../auth');

		const header = 'Basic ' + Buffer.from('alice:sec:ret').toString('base64');
		expect(isAuthorized(header)).toBe(true);
	});
});
