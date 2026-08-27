import type { Handle } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { startCacheWatcher } from '$lib/server/watcher';
import { checkRateLimit } from '$lib/server/rateLimit';
import { isAuthConfigured, isAuthorized } from '$lib/server/auth';
import { logger } from '$lib/server/logger';

// Runs once when this module is first loaded by the server process (dev or
// prod). The global guard inside startCacheWatcher() makes this safe even
// if Vite HMR re-evaluates this file.
startCacheWatcher();

// Comma-separated list of origins allowed to make cross-origin requests to
// this app's API, e.g. "https://example.com,https://other.example.com".
// Unset (the default) means no CORS headers are sent at all, which is the
// safest default: browsers then only allow same-origin JS to read
// responses. Only set this if something outside this app's own frontend
// genuinely needs to call /api/* directly.
const allowedOrigins = (env.ALLOWED_ORIGINS ?? '')
	.split(',')
	.map((o) => o.trim())
	.filter(Boolean);

export const handle: Handle = async ({ event, resolve }) => {
	// Health checks are polled frequently by uptime monitors/load balancers
	// and shouldn't count against the rate limit or require credentials —
	// a monitoring system that can't reach /api/health because it got
	// rate-limited or locked out defeats the point of having it.
	const isHealthCheck = event.url.pathname === '/api/health';

	// Rate limit runs BEFORE the auth check, not after. Basic Auth's only
	// real protection against credential guessing is something capping the
	// attempt rate — if failed auth attempts never touched the rate
	// limiter, this endpoint had literally no brute-force protection at
	// all (confirmed by testing: 200 wrong-password attempts in a row, 0
	// of them rate-limited). Checking the limit first means every request
	// counts toward it regardless of whether the credentials turn out to
	// be right, closing that gap.
	if (!isHealthCheck) {
		// getClientAddress() throws if ADDRESS_HEADER is configured (see
		// README's reverse-proxy section) but the incoming request is
		// missing that header — e.g. traffic that reached the app directly,
		// bypassing the reverse proxy, or a misconfigured proxy. That's a
		// real, reproducible case (confirmed by testing this exact setup),
		// not a hypothetical: without this try/catch it crashes the request
		// with an unhandled 500 instead of a clean rejection.
		let clientIp: string;
		try {
			clientIp = event.getClientAddress();
		} catch (err) {
			logger.warn('could not determine client address, rejecting', {
				path: event.url.pathname,
				reason: (err as Error).message
			});
			return new Response('Bad Request', { status: 400 });
		}

		const result = checkRateLimit(clientIp);
		if (!result.allowed) {
			logger.warn('rate limit exceeded', { ip: clientIp, path: event.url.pathname });
			return new Response('Too Many Requests', {
				status: 429,
				headers: { 'Retry-After': String(result.retryAfterSeconds) }
			});
		}
	}

	if (!isHealthCheck && isAuthConfigured()) {
		if (!isAuthorized(event.request.headers.get('authorization'))) {
			return new Response('Unauthorized', {
				status: 401,
				headers: { 'WWW-Authenticate': 'Basic realm="wiki-graph-app"' }
			});
		}
	}

	const response = await resolve(event);

	// Baseline security headers. Deliberately conservative — a strict
	// Content-Security-Policy is NOT set here, because getting one right
	// for this app (inline styles from Svelte's scoped CSS, the
	// /ws/graph WebSocket connection, force-graph's canvas rendering)
	// needs to be tuned per deployment rather than guessed at
	// generically; a wrong CSP silently breaks the graph instead of
	// failing loudly. If you're deploying this behind a reverse proxy
	// (nginx, Caddy, Cloudflare), it's usually simpler to set CSP/HSTS
	// there where you already control the TLS + domain context, rather
	// than duplicating it here.
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('X-Frame-Options', 'DENY');
	response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

	const origin = event.request.headers.get('origin');
	if (origin && allowedOrigins.includes(origin)) {
		response.headers.set('Access-Control-Allow-Origin', origin);
		response.headers.set('Vary', 'Origin');
	}

	return response;
};
