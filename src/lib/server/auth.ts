import { env } from '$env/dynamic/private';

/**
 * Optional HTTP Basic Auth, entirely opt-in via env vars. If BASIC_AUTH_USER
 * and BASIC_AUTH_PASS are both unset (the default), this is a no-op and the
 * app behaves exactly as before — zero risk of accidentally locking anyone
 * out. Set both to require credentials on every request.
 *
 * This app has no other access control (see CHECKLIST.md) — for anything
 * beyond a single trusted user/team sharing one password, put a real
 * identity provider (OAuth2 Proxy, Authelia, your reverse proxy's auth)
 * in front instead.
 */
export function isAuthConfigured(): boolean {
	return Boolean(env.BASIC_AUTH_USER && env.BASIC_AUTH_PASS);
}

export function isAuthorized(authorizationHeader: string | null | undefined): boolean {
	if (!isAuthConfigured()) return true;
	if (!authorizationHeader?.startsWith('Basic ')) return false;

	let decoded: string;
	try {
		decoded = Buffer.from(authorizationHeader.slice('Basic '.length), 'base64').toString('utf-8');
	} catch {
		return false;
	}

	const separatorIndex = decoded.indexOf(':');
	if (separatorIndex === -1) return false;

	const user = decoded.slice(0, separatorIndex);
	const pass = decoded.slice(separatorIndex + 1);
	return user === env.BASIC_AUTH_USER && pass === env.BASIC_AUTH_PASS;
}
