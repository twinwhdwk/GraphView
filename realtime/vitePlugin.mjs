import { attachGraphSocket } from './attachGraphSocket.mjs';

/**
 * A Vite plugin that attaches the /ws/graph WebSocket endpoint to Vite's
 * dev server. Import this into your EXISTING vite.config.ts and add it to
 * your existing `plugins` array — it doesn't need to be the only plugin:
 *
 *   import { sveltekit } from '@sveltejs/kit/vite';
 *   import { graphSocketDevPlugin } from './realtime/vitePlugin.mjs';
 *
 *   export default defineConfig({
 *     plugins: [sveltekit(), graphSocketDevPlugin(), ...yourOtherPlugins]
 *   });
 *
 * Only affects `vite dev` / `vite preview`. In production, attach the same
 * socket via server.js instead (see attachGraphSocket.mjs's own docs) —
 * this requires Node-based hosting (adapter-node or a custom server); it
 * will not work on serverless/edge adapters (Vercel, Cloudflare, etc.)
 * because those don't expose a long-lived http.Server to attach to.
 *
 * @returns {import('vite').Plugin}
 */
export function graphSocketDevPlugin() {
	return {
		name: 'wiki-graph-socket-dev',
		configureServer(server) {
			if (server.httpServer) attachGraphSocket(server.httpServer);
		}
	};
}
