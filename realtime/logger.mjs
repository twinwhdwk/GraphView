/**
 * Same JSON-lines format as src/lib/server/logger.ts, duplicated here on
 * purpose — this file runs outside SvelteKit's bundled module graph (see
 * the note at the top of attachGraphSocket.mjs), so it can't import from
 * src/lib without recreating the exact dual-module-instance problem that
 * file was written to avoid.
 *
 * @param {'info'|'warn'|'error'} level
 * @param {string} message
 * @param {Record<string, unknown>} [fields]
 */
function write(level, message, fields = {}) {
	const entry = { timestamp: new Date().toISOString(), level, message, ...fields };
	const line = JSON.stringify(entry);
	if (level === 'error') console.error(line);
	else if (level === 'warn') console.warn(line);
	else console.log(line);
}

export const logger = {
	/** @param {string} message @param {Record<string, unknown>} [fields] */
	info: (message, fields) => write('info', message, fields),
	/** @param {string} message @param {Record<string, unknown>} [fields] */
	warn: (message, fields) => write('warn', message, fields),
	/** @param {string} message @param {Record<string, unknown>} [fields] */
	error: (message, fields) => write('error', message, fields)
};
