import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// hooks.server.ts calls startCacheWatcher() as an import side-effect, which
// would start a real chokidar watcher on wiki/source/raw. Mocked out here
// so this test exercises only the handle() logic (auth/rate-limit/CORS/
// headers), not the file-watching side effect (already covered live and
// via watcher.ts's own responsibility, tested separately).
vi.mock('$lib/server/watcher', () => ({
	startCacheWatcher: vi.fn()
}));

function makeEvent(overrides: {
	pathname?: string;
	authorization?: string | null;
	origin?: string | null;
	clientAddress?: string | (() => string);
}) {
	const headers = new Headers();
	if (overrides.authorization) headers.set('authorization', overrides.authorization);
	if (overrides.origin) headers.set('origin', overrides.origin);

	const pathname = overrides.pathname ?? '/api/graph';
	return {
		url: new URL(`http://localhost${pathname}`),
		request: new Request(`http://localhost${pathname}`, { headers }),
		getClientAddress: () => {
			const addr = overrides.clientAddress ?? '127.0.0.1';
			if (typeof addr === 'function') return addr();
			return addr;
		}
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as any;
}

const okResolve = vi.fn(async () => new Response('ok', { status: 200 }));

describe('hooks.server.ts handle() — auth, rate limit, CORS, headers combined', () => {
	beforeEach(() => {
		vi.resetModules();
		delete process.env.BASIC_AUTH_USER;
		delete process.env.BASIC_AUTH_PASS;
		delete process.env.ALLOWED_ORIGINS;
		okResolve.mockClear();
	});

	afterEach(() => {
		delete process.env.BASIC_AUTH_USER;
		delete process.env.BASIC_AUTH_PASS;
		delete process.env.ALLOWED_ORIGINS;
	});

	it('sets baseline security headers on a normal successful request', async () => {
		const { handle } = await import('../hooks.server');
		const response = await handle({ event: makeEvent({}), resolve: okResolve });

		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(response.headers.get('X-Frame-Options')).toBe('DENY');
		expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
		expect(okResolve).toHaveBeenCalled();
	});

	it('does not require auth or apply CORS headers by default', async () => {
		const { handle } = await import('../hooks.server');
		const response = await handle({
			event: makeEvent({ origin: 'https://example.com' }),
			resolve: okResolve
		});

		expect(response.status).toBe(200);
		expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
	});

	it('adds Access-Control-Allow-Origin only for an explicitly allowed origin', async () => {
		process.env.ALLOWED_ORIGINS = 'https://example.com, https://other.com';
		const { handle } = await import('../hooks.server');

		const allowed = await handle({
			event: makeEvent({ origin: 'https://example.com' }),
			resolve: okResolve
		});
		expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe('https://example.com');

		const notAllowed = await handle({
			event: makeEvent({ origin: 'https://evil.example.com' }),
			resolve: okResolve
		});
		expect(notAllowed.headers.get('Access-Control-Allow-Origin')).toBeNull();
	});

	it('rejects requests without valid Basic Auth once configured, exempts /api/health', async () => {
		process.env.BASIC_AUTH_USER = 'alice';
		process.env.BASIC_AUTH_PASS = 'secret';
		const { handle } = await import('../hooks.server');

		const noAuth = await handle({ event: makeEvent({}), resolve: okResolve });
		expect(noAuth.status).toBe(401);
		expect(noAuth.headers.get('WWW-Authenticate')).toContain('Basic');

		const health = await handle({ event: makeEvent({ pathname: '/api/health' }), resolve: okResolve });
		expect(health.status).toBe(200);

		const goodAuth = await handle({
			event: makeEvent({ authorization: 'Basic ' + Buffer.from('alice:secret').toString('base64') }),
			resolve: okResolve
		});
		expect(goodAuth.status).toBe(200);
	});

	it('rate-limits failed auth attempts too, so Basic Auth has brute-force protection', async () => {
		// Confirmed as a real gap before this fix: checking auth before the
		// rate limit meant a wrong password never touched the limiter, so
		// credential guessing had no throttle at all. Rate limit now runs
		// FIRST, so failed attempts count against the same budget.
		process.env.BASIC_AUTH_USER = 'alice';
		process.env.BASIC_AUTH_PASS = 'correct-horse-battery-staple';
		const { handle } = await import('../hooks.server');

		const ip = '8.8.8.8';
		let sawRateLimited = false;
		for (let i = 0; i < 130; i++) {
			const res = await handle({
				event: makeEvent({
					authorization: 'Basic ' + Buffer.from(`alice:guess${i}`).toString('base64'),
					clientAddress: ip
				}),
				resolve: okResolve
			});
			if (res.status === 429) sawRateLimited = true;
			// every response must be 401 (wrong password) or 429 (rate
			// limited) — never a 200, since none of these guesses is correct
			expect([401, 429]).toContain(res.status);
		}
		expect(sawRateLimited).toBe(true);

		// health check stays exempt throughout, on the same "IP"
		const health = await handle({ event: makeEvent({ pathname: '/api/health', clientAddress: ip }), resolve: okResolve });
		expect(health.status).toBe(200);
	});

	it('returns 429 once a client exceeds the rate limit, and exempts /api/health', async () => {
		const { handle } = await import('../hooks.server');
		const ip = '9.9.9.9';

		let lastStatus = 0;
		for (let i = 0; i < 125; i++) {
			const res = await handle({ event: makeEvent({ clientAddress: ip }), resolve: okResolve });
			lastStatus = res.status;
		}
		expect(lastStatus).toBe(429);

		// health check on the same "IP" should still succeed
		const health = await handle({ event: makeEvent({ pathname: '/api/health', clientAddress: ip }), resolve: okResolve });
		expect(health.status).toBe(200);
	});

	it('returns a clean 400 instead of crashing when getClientAddress() throws', async () => {
		const { handle } = await import('../hooks.server');
		const event = makeEvent({
			clientAddress: () => {
				throw new Error('Address header was specified but is absent from request');
			}
		});

		const response = await handle({ event, resolve: okResolve });
		expect(response.status).toBe(400);
	});
});
