import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';

// Mock chokidar so the test controls the watcher instance directly and can
// emit a real 'error' event on it, the same way chokidar itself would for
// an EMFILE, permission, or missing-directory failure.
const fakeWatcher = new EventEmitter();
vi.mock('chokidar', () => ({
	default: { watch: vi.fn(() => fakeWatcher) }
}));

describe('startCacheWatcher — error handling (crash reproduction)', () => {
	beforeEach(() => {
		vi.resetModules();
		// the module-level "started once" guard is a global — reset it so
		// each test gets a fresh watcher registration
		delete (globalThis as unknown as { __wikiCacheWatcherStarted?: boolean }).__wikiCacheWatcherStarted;
		fakeWatcher.removeAllListeners();
	});

	it('does not crash the process when the underlying chokidar watcher emits an error', async () => {
		const { startCacheWatcher } = await import('../watcher');
		startCacheWatcher();

		// Node treats an 'error' event with no listener as an unhandled
		// exception. Before the fix, this line would throw synchronously
		// (proven by directly reproducing the same pattern against a real
		// chokidar instance). With the fix's watcher.on('error', ...)
		// listener in place, this must NOT throw.
		expect(() => {
			fakeWatcher.emit('error', new Error('EMFILE: simulated too many open files'));
		}).not.toThrow();
	});
});
