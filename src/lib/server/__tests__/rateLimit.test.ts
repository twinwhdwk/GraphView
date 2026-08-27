import { describe, it, expect, beforeEach } from 'vitest';
import { checkRateLimit, _resetRateLimitState, _getTrackedKeyCount, MAX_TRACKED_KEYS } from '../rateLimit';

describe('rateLimit', () => {
	beforeEach(() => {
		_resetRateLimitState();
	});

	it('allows requests under the limit', () => {
		for (let i = 0; i < 50; i++) {
			expect(checkRateLimit('1.2.3.4', 1000).allowed).toBe(true);
		}
	});

	it('blocks once a key exceeds the per-window limit', () => {
		const now = 1000;
		let lastResult;
		for (let i = 0; i < 130; i++) {
			lastResult = checkRateLimit('1.2.3.4', now);
		}
		expect(lastResult!.allowed).toBe(false);
		expect(lastResult!.retryAfterSeconds).toBeGreaterThan(0);
	});

	it('tracks different keys independently', () => {
		for (let i = 0; i < 130; i++) checkRateLimit('1.1.1.1', 1000);
		// a different IP should be unaffected by 1.1.1.1's usage
		expect(checkRateLimit('2.2.2.2', 1000).allowed).toBe(true);
	});

	it('resets the count once the window has passed', () => {
		for (let i = 0; i < 130; i++) checkRateLimit('1.2.3.4', 1000);
		expect(checkRateLimit('1.2.3.4', 1000).allowed).toBe(false);

		// 61 seconds later, a new window should have started
		expect(checkRateLimit('1.2.3.4', 1000 + 61_000).allowed).toBe(true);
	});

	it('evicts expired buckets once tracked-key count grows large, without breaking active keys', () => {
		const now = 1000;
		// simulate many distinct short-lived clients from an earlier window
		for (let i = 0; i < 10_001; i++) {
			checkRateLimit(`old-client-${i}`, now);
		}
		// a client whose window has since expired should still be evictable
		// and a currently-active key should be unaffected by the eviction pass
		const farLater = now + 61_000;
		expect(checkRateLimit('fresh-client', farLater).allowed).toBe(true);
		// re-checking an "old" key after the sweep just starts a fresh window
		// for it too — the point is this doesn't throw or corrupt state
		expect(checkRateLimit('old-client-5000', farLater).allowed).toBe(true);
	});

	it('caps memory growth even when unique keys arrive faster than the window can expire them (reproduction)', () => {
		// Before the fix: sending requests from more unique keys than
		// MAX_TRACKED_KEYS, all within a single window, grew the map
		// completely unbounded — every bucket was still "fresh" at sweep
		// time, so the expired-window eviction found nothing to remove.
		// Reproduced directly against a standalone copy of the old logic
		// (50,000 unique keys within one window grew to exactly 50,000
		// entries, blowing straight through the 10,000 cap).
		const now = 1000;
		for (let i = 0; i < 50_000; i++) {
			checkRateLimit(`attacker-ip-${i}`, now + i);
		}
		expect(_getTrackedKeyCount()).toBeLessThanOrEqual(MAX_TRACKED_KEYS);
	});
});
