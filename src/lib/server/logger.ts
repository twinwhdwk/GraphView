type Level = 'info' | 'warn' | 'error';

/**
 * Minimal structured (JSON-lines) logger. No external dependency — for a
 * single-process self-hosted tool, a full logging library (pino, winston)
 * is more machinery than the actual need, but plain console.log/warn calls
 * don't give a log aggregator (e.g. Loki, CloudWatch, journald -o json)
 * anything to parse. One JSON object per line is the common denominator
 * every log pipeline understands.
 */
function write(level: Level, message: string, fields: Record<string, unknown> = {}): void {
	const entry = {
		timestamp: new Date().toISOString(),
		level,
		message,
		...fields
	};
	const line = JSON.stringify(entry);
	if (level === 'error') console.error(line);
	else if (level === 'warn') console.warn(line);
	else console.log(line);
}

export const logger = {
	info: (message: string, fields?: Record<string, unknown>) => write('info', message, fields),
	warn: (message: string, fields?: Record<string, unknown>) => write('warn', message, fields),
	error: (message: string, fields?: Record<string, unknown>) => write('error', message, fields)
};
