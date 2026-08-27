// Production entry point for `adapter-node`. Replaces `node build`:
//   npm run build
//   node server.js
//
// A plain `node build` (adapter-node's default) can't attach a WebSocket
// upgrade handler because it doesn't hand you the underlying http.Server —
// so this file creates that server itself, wraps SvelteKit's handler in it,
// and attaches /ws/graph the same way vite.config.ts does for dev.
import { createServer } from 'node:http';
import { handler } from './build/handler.js';
import { attachGraphSocket } from './realtime/attachGraphSocket.mjs';
import { logger } from './realtime/logger.mjs';

const server = createServer(handler);
const graphSocket = attachGraphSocket(server);

const port = Number(process.env.PORT ?? 3000);

// Same crash class as the chokidar watcher fix: http.Server is an
// EventEmitter, and an unhandled 'error' event (most commonly EADDRINUSE —
// something else is already listening on this port, a very easy mistake
// when running two instances or copy-pasting a PORT value) throws and
// kills the process with a raw stack trace instead of a clear message.
// Confirmed by reproducing the exact EADDRINUSE scenario directly.
server.on('error', (err) => {
	if (err.code === 'EADDRINUSE') {
		logger.error('port already in use', {
			port,
			hint: `Another process is already listening on port ${port}. Set a different PORT env var or stop the other process.`
		});
	} else {
		logger.error('server error', { reason: err.message, code: err.code });
	}
	process.exit(1);
});

server.listen(port, () => {
	logger.info('server listening', { port });
});

// Graceful shutdown: process managers (systemd, Docker, PM2, Kubernetes)
// send SIGTERM before SIGKILL and expect the process to exit cleanly within
// a grace period.
let shuttingDown = false;
function shutdown(signal) {
	// Guards against a second SIGTERM/SIGINT, or an uncaughtException firing
	// again while the first shutdown is still in flight, from starting a
	// duplicate close sequence (double log lines, a second force-exit timer).
	if (shuttingDown) return;
	shuttingDown = true;

	logger.info('shutdown signal received', { signal });
	// Close WS clients + the file watcher FIRST. httpServer.close()'s own
	// callback only fires once every connection is gone, and an open
	// WebSocket doesn't close itself just because the server called
	// close() — without this, an open browser tab keeps the process alive
	// until the force-exit timeout below kicks in, several seconds later
	// than necessary.
	graphSocket.close();
	server.close(() => {
		logger.info('closed all connections, exiting');
		process.exit(0);
	});
	// don't hang forever waiting for stubborn keep-alive connections
	setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Last-resort safety net for causes not already identified and fixed
// specifically (compare: the chokidar 'error' handlers in watcher.ts /
// attachGraphSocket.mjs, and the server.on('error') EADDRINUSE handling
// above, which address real, reproduced crashes at their source). Node's
// own guidance for uncaughtException is that the process is in an
// undefined state afterward and should not keep serving requests
// indefinitely — so this logs and then reuses the same graceful shutdown
// path as SIGTERM, rather than either crashing raw or silently continuing
// forever. A process manager (systemd/Docker/PM2/Kubernetes) is expected
// to restart the process after this exit, the same as after any other
// graceful shutdown.
process.on('uncaughtException', (err) => {
	logger.error('uncaught exception', { reason: err?.message ?? String(err), stack: err?.stack });
	shutdown('uncaughtException');
});

// unhandledRejection is treated less severely than uncaughtException: an
// unawaited rejected promise is usually more isolated (e.g. one background
// task failed) rather than evidence the whole process is in a corrupted
// state, so this logs for visibility without forcing a restart.
process.on('unhandledRejection', (reason) => {
	logger.error('unhandled promise rejection', {
		reason: reason instanceof Error ? reason.message : String(reason)
	});
});
