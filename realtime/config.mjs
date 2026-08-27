import path from 'node:path';

// Deliberately reads process.env directly (not $env/dynamic/private) because
// this module is loaded outside SvelteKit's module graph — by vite.config.ts
// in dev, and by server.js in production — so SvelteKit's aliases aren't
// available here. Keep these env var names in sync with src/lib/server/paths.ts.
export const WIKI_DIR = path.resolve(process.env.WIKI_DIR ?? 'wiki');
export const SOURCE_DIR = path.resolve(process.env.SOURCE_DIR ?? 'source');
export const RAW_DIR = path.resolve(process.env.RAW_DIR ?? 'raw');

export const WATCH_DIRS = [WIKI_DIR, SOURCE_DIR, RAW_DIR];

export const WS_PATH = '/ws/graph';
