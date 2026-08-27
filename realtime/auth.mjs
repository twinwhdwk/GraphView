/**
 * Same Basic Auth logic as src/lib/server/auth.ts, duplicated here for the
 * same reason as config.mjs/logger.mjs: this file runs outside SvelteKit's
 * module graph, and the WebSocket upgrade path (handled directly on the
 * raw http.Server) never goes through hooks.server.ts — so if Basic Auth
 * is configured, it has to be checked here too, or the socket would leak
 * file-change notifications to anyone regardless of credentials while the
 * rest of the app stays protected.
 */

export function isAuthConfigured() {
	return Boolean(process.env.BASIC_AUTH_USER && process.env.BASIC_AUTH_PASS);
}

/** @param {string | undefined} authorizationHeader */
export function isAuthorized(authorizationHeader) {
	if (!isAuthConfigured()) return true;
	if (!authorizationHeader?.startsWith('Basic ')) return false;

	let decoded;
	try {
		decoded = Buffer.from(authorizationHeader.slice('Basic '.length), 'base64').toString('utf-8');
	} catch {
		return false;
	}

	const separatorIndex = decoded.indexOf(':');
	if (separatorIndex === -1) return false;

	const user = decoded.slice(0, separatorIndex);
	const pass = decoded.slice(separatorIndex + 1);
	return user === process.env.BASIC_AUTH_USER && pass === process.env.BASIC_AUTH_PASS;
}
