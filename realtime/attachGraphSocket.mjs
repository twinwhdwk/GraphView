import chokidar from 'chokidar';
import { WebSocketServer } from 'ws';
import { WATCH_DIRS, WS_PATH } from './config.mjs';
import { isAuthorized } from './auth.mjs';
import { logger } from './logger.mjs';

/**
 * @typedef {{ type: 'content-changed', event: 'add'|'change'|'unlink', path: string, at: number }} ContentChangedMessage
 */

/**
 * @typedef {{
 *   on: (event: string, listener: (...args: any[]) => void) => unknown,
 *   once: (event: string, listener: (...args: any[]) => void) => unknown
 * }} HttpServerLike
 */

/**
 * Servers that already have the socket attached — tracked externally instead
 * of stamping a property onto the http.Server object, so the function stays
 * agnostic to which server implementation (http vs http2) it's given.
 * @type {WeakSet<object>}
 */
const attachedServers = new WeakSet();

/**
 * Attaches a `/ws/graph` WebSocket endpoint to an existing Node http.Server,
 * and broadcasts a small "content-changed" message to every connected client
 * whenever a file under wiki/source/raw changes.
 *
 * This intentionally does NOT import anything from src/lib — it runs outside
 * SvelteKit's bundled module graph (as a Vite plugin in dev, and from a
 * standalone server.js in production), so it can't share a JS module
 * instance with SvelteKit's own request-handling code anyway. It only
 * notifies clients; the actual server-side cache invalidation is handled
 * independently inside src/lib/server/watcher.ts.
 *
 * Safe to call more than once on the same server (idempotent).
 *
 * @param {HttpServerLike} httpServer - a Node http.Server (or Vite's
 *   dev-server equivalent); only `.on()`/`.once()` are required, so it's
 *   kept structurally typed to accept either http.Server or
 *   http2.Http2SecureServer.
 */
export function attachGraphSocket(httpServer) {
	if (attachedServers.has(httpServer)) return;
	attachedServers.add(httpServer);

	const wss = new WebSocketServer({ noServer: true });
	/** @type {Set<import('ws').WebSocket>} */
	const clients = new Set();

	wss.on('connection', (socket) => {
		clients.add(socket);
		socket.on('close', () => clients.delete(socket));
		socket.on('error', () => clients.delete(socket));
	});

	/** @param {ContentChangedMessage} message */
	function broadcast(message) {
		const data = JSON.stringify(message);
		for (const client of clients) {
			if (client.readyState === client.OPEN) client.send(data);
		}
	}

	const watcher = chokidar.watch(WATCH_DIRS, {
		ignoreInitial: true,
		persistent: true,
		awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 }
	});

	/** @param {'add'|'change'|'unlink'} kind */
	const notify = (kind) => (/** @type {string} */ filePath) =>
		broadcast({ type: 'content-changed', event: kind, path: filePath, at: Date.now() });

	watcher.on('add', notify('add')).on('change', notify('change')).on('unlink', notify('unlink'));

	// Same crash risk as src/lib/server/watcher.ts's chokidar instance (see
	// that file's comment for the reproduction) — an unhandled 'error'
	// event here would kill the whole server process, taking down every
	// connected client's WebSocket along with it, over what might just be
	// a transient filesystem issue.
	watcher.on('error', (/** @type {unknown} */ err) => {
		logger.error('realtime watcher error', { reason: err instanceof Error ? err.message : String(err) });
	});

	// WebSocketServer can also emit 'error' (e.g. during the upgrade
	// handshake) — same reasoning, log rather than let it crash the process.
	wss.on('error', (/** @type {unknown} */ err) => {
		logger.error('websocket server error', { reason: err instanceof Error ? err.message : String(err) });
	});

	/**
	 * Closes every open WebSocket client immediately (no graceful close
	 * handshake — the server is going away, so there's nothing to wait for)
	 * and stops the file watcher. Exposed so callers (server.js) can invoke
	 * this proactively as the FIRST step of shutdown, before calling
	 * `httpServer.close()` — httpServer's own 'close' event only fires
	 * *after* all connections (including upgraded WebSocket sockets) are
	 * already gone, so relying on that event alone to close the clients
	 * is circular and left the server hanging with an open WS connection.
	 */
	function closeAll() {
		watcher.close();
		for (const client of clients) {
			client.terminate();
		}
		wss.close();
	}

	httpServer.on(
		'upgrade',
		(/** @type {import('http').IncomingMessage} */ req, /** @type {import('net').Socket} */ socket, /** @type {Buffer} */ head) => {
			if (!req.url) return;
			/** @type {string} */
			let pathname;
			try {
				pathname = new URL(req.url, 'http://localhost').pathname;
			} catch {
				return;
			}
			if (pathname !== WS_PATH) return;

			// If BASIC_AUTH_USER/PASS are configured, the WS upgrade needs its
			// own credential check — this path never goes through
			// hooks.server.ts (see the module doc comment), so skipping this
			// would leave the socket open to anyone regardless of the HTTP
			// routes being protected.
			if (!isAuthorized(req.headers.authorization)) {
				socket.write(
					'HTTP/1.1 401 Unauthorized\r\n' +
						'WWW-Authenticate: Basic realm="wiki-graph-app"\r\n' +
						'Connection: close\r\n\r\n'
				);
				socket.destroy();
				return;
			}

			wss.handleUpgrade(req, socket, head, (ws) => {
				wss.emit('connection', ws, req);
			});
		}
	);

	// Fallback safety net in case something else calls httpServer.close()
	// directly without going through the returned closeAll() — idempotent
	// either way since terminate()/close() on an already-closed thing is a
	// no-op.
	httpServer.once('close', closeAll);

	return { close: closeAll };
}
