export interface ContentChangedMessage {
	type: 'content-changed';
	event: 'add' | 'change' | 'unlink';
	path: string;
	at: number;
}

export type SocketStatus = 'connecting' | 'connected' | 'disconnected';

export interface GraphSocketHandlers {
	onMessage?: (msg: ContentChangedMessage) => void;
	onStatus?: (status: SocketStatus) => void;
}

/**
 * Opens a WebSocket to /ws/graph and calls handlers.onMessage whenever a
 * file under wiki/source/raw changes on the server. Reconnects automatically
 * with exponential backoff (capped at 15s) if the connection drops.
 *
 * Returns a cleanup function — call it in onDestroy to close the socket and
 * stop reconnecting.
 */
export function connectGraphSocket(handlers: GraphSocketHandlers = {}): () => void {
	if (typeof window === 'undefined') return () => {};

	let socket: WebSocket | null = null;
	let closedByUser = false;
	let retryDelay = 1000;
	let retryTimer: ReturnType<typeof setTimeout>;

	function connect() {
		handlers.onStatus?.('connecting');
		const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
		socket = new WebSocket(`${protocol}://${location.host}/ws/graph`);

		socket.addEventListener('open', () => {
			retryDelay = 1000;
			handlers.onStatus?.('connected');
		});

		socket.addEventListener('message', (event) => {
			try {
				const msg = JSON.parse(event.data);
				if (msg?.type === 'content-changed') handlers.onMessage?.(msg as ContentChangedMessage);
			} catch {
				// ignore malformed messages
			}
		});

		socket.addEventListener('close', () => {
			handlers.onStatus?.('disconnected');
			if (closedByUser) return;
			retryTimer = setTimeout(connect, retryDelay);
			retryDelay = Math.min(retryDelay * 2, 15_000);
		});

		socket.addEventListener('error', () => socket?.close());
	}

	connect();

	return () => {
		closedByUser = true;
		clearTimeout(retryTimer);
		socket?.close();
	};
}
