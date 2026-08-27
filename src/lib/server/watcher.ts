import chokidar from 'chokidar';
import { SOURCE_DIRS, TEXT_EXTENSIONS } from './paths';
import { invalidateWikiGraphCache } from './wikiGraph';
import { invalidateSearchCache } from './searchIndex';
import { logger } from './logger';

declare global {
	// eslint-disable-next-line no-var
	var __wikiCacheWatcherStarted: boolean | undefined;
}

function isRelevant(filePath: string): boolean {
	const lower = filePath.toLowerCase();
	return TEXT_EXTENSIONS.some((ext) => lower.endsWith(`.${ext}`));
}

/**
 * Starts a chokidar watcher that busts the in-memory caches in wikiGraph.ts
 * and searchIndex.ts as soon as a file changes, so requests right after an
 * edit see fresh data instead of waiting out the TTL.
 *
 * Guarded by a global flag so it only starts once per server process, even
 * though hooks.server.ts's module body can re-run under Vite HMR.
 */
export function startCacheWatcher(): void {
	if (globalThis.__wikiCacheWatcherStarted) return;
	globalThis.__wikiCacheWatcherStarted = true;

	const dirs = Object.values(SOURCE_DIRS);
	const watcher = chokidar.watch(dirs, {
		ignoreInitial: true,
		persistent: true,
		awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 }
	});

	const invalidate = (filePath: string) => {
		if (!isRelevant(filePath)) return;
		invalidateSearchCache();
		if (filePath.startsWith(SOURCE_DIRS.wiki)) invalidateWikiGraphCache();
	};

	watcher.on('add', invalidate).on('change', invalidate).on('unlink', invalidate);

	// chokidar emits 'error' for things like EMFILE (too many open file
	// watches), permission errors, or the watched directory disappearing
	// out from under it. An EventEmitter's 'error' event with no listener
	// is treated by Node as an unhandled exception and CRASHES THE ENTIRE
	// PROCESS — confirmed by reproducing it directly. A transient
	// filesystem hiccup taking down the whole server (every user, not just
	// the one request) instead of just leaving the cache stale until the
	// next TTL-driven rebuild is a disproportionate failure mode.
	watcher.on('error', (err) => {
		logger.error('wiki cache watcher error', { reason: (err as Error).message });
	});
}
