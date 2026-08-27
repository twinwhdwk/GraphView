/**
 * Simple in-memory sliding-window rate limiter, keyed by client IP.
 *
 * This is intentionally simple, not distributed: state lives in this one
 * process's memory. That's the right tradeoff for how this app is meant to
 * be run (a single self-hosted instance for a personal or small-team
 * wiki) — it protects against accidental hammering (a buggy script, a
 * runaway browser tab polling in a loop) and casual abuse, not against a
 * determined attacker with many source IPs, and it resets on restart. If
 * you horizontally scale this behind a load balancer with multiple
 * instances, per-instance limits like this still apply per-instance
 * (effectively multiplying the total allowed rate) — for that setup, a
 * shared store (Redis, etc.) would be the correct next step, deliberately
 * not built here since it's unneeded machinery for the common case.
 */

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 120;

interface Bucket {
	count: number;
	windowStart: number;
}

const buckets = new Map<string, Bucket>();

// Bound memory: without this, an attacker could send requests from many
// spoofed/rotating IPs (or a NAT with many real users) and grow this map
// without limit. Evicted opportunistically on new requests once past this
// size, rather than on a timer, to avoid an idle background interval.
export const MAX_TRACKED_KEYS = 10_000;

export interface RateLimitResult {
	allowed: boolean;
	retryAfterSeconds: number;
}

export function checkRateLimit(key: string, now: number = Date.now()): RateLimitResult {
	if (buckets.size > MAX_TRACKED_KEYS) {
		// Cheap eviction: drop any bucket whose window has already expired.
		for (const [k, b] of buckets) {
			if (now - b.windowStart >= WINDOW_MS) buckets.delete(k);
		}
	}

	const existing = buckets.get(key);
	if (!existing || now - existing.windowStart >= WINDOW_MS) {
		// Hard cap, independent of the expired-window sweep above: if an
		// attacker sends requests from many unique/rotating keys FASTER
		// than WINDOW_MS, every bucket is still "fresh" at sweep time and
		// the sweep above evicts nothing at all — confirmed by direct
		// reproduction (50,000 unique-key requests within one window grew
		// the map to 50,000 entries, blowing straight through
		// MAX_TRACKED_KEYS). Map iterates in insertion order, so the first
		// key here is the least-recently-added one; evicting it before
		// inserting a new key guarantees the map never exceeds
		// MAX_TRACKED_KEYS regardless of arrival pattern.
		if (buckets.size >= MAX_TRACKED_KEYS) {
			const oldestKey = buckets.keys().next().value;
			if (oldestKey !== undefined) buckets.delete(oldestKey);
		}
		buckets.set(key, { count: 1, windowStart: now });
		return { allowed: true, retryAfterSeconds: 0 };
	}

	existing.count += 1;
	if (existing.count > MAX_REQUESTS_PER_WINDOW) {
		const retryAfterSeconds = Math.ceil((existing.windowStart + WINDOW_MS - now) / 1000);
		return { allowed: false, retryAfterSeconds: Math.max(retryAfterSeconds, 1) };
	}

	return { allowed: true, retryAfterSeconds: 0 };
}

/** Test-only: clears all tracked state between test cases. */
export function _resetRateLimitState(): void {
	buckets.clear();
}

/** Test-only: exposes the current number of tracked keys, to verify the cap. */
export function _getTrackedKeyCount(): number {
	return buckets.size;
}
