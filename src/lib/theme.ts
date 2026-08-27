import { writable, derived, type Readable } from 'svelte/store';
import { browser } from '$app/environment';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'wiki-graph-theme';

/**
 * Theme state for the /graph feature specifically — deliberately NOT
 * applied at the app's root layout, since this project is meant to be
 * dropped into an existing SvelteKit app (see README's integration
 * section: the root +layout.svelte/+page.svelte are scaffolding the
 * person integrating this is expected to keep their own version of, not
 * files this feature should reach into). The resolved theme is applied as
 * a `data-theme` attribute on /graph's own root element instead of
 * `<html>`, so it only affects this feature's own DOM subtree.
 */

function readStoredPreference(): ThemePreference {
	if (!browser) return 'system';
	const stored = localStorage.getItem(STORAGE_KEY);
	return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

function systemPrefersDarkNow(): boolean {
	// Defaults to true (dark) when matchMedia isn't available (SSR, or a
	// test environment without it) — resolved correctly once the real
	// listener attaches client-side; this only affects the very first
	// server-rendered paint before hydration.
	if (!browser || typeof window.matchMedia !== 'function') return true;
	return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export const themePreference = writable<ThemePreference>(readStoredPreference());

const systemPrefersDark = writable<boolean>(systemPrefersDarkNow());

if (browser && typeof window.matchMedia === 'function') {
	const mql = window.matchMedia('(prefers-color-scheme: dark)');
	const handler = (e: MediaQueryListEvent) => systemPrefersDark.set(e.matches);
	// addEventListener is the modern API; Safari <14 needed addListener,
	// but this app's other browser-API usage (ResizeObserver, crypto.
	// randomUUID) already assumes a comparably modern browser baseline.
	mql.addEventListener('change', handler);
}

/** 'system' resolved to the actual light/dark value to render. */
export const resolvedTheme: Readable<ResolvedTheme> = derived(
	[themePreference, systemPrefersDark],
	([$pref, $systemDark]) => (($pref === 'system' ? $systemDark : $pref === 'dark') ? 'dark' : 'light')
);

export function setThemePreference(pref: ThemePreference): void {
	themePreference.set(pref);
	if (browser) localStorage.setItem(STORAGE_KEY, pref);
}

/** Cycles system -> light -> dark -> system, for a single toggle button. */
export function cycleThemePreference(): void {
	themePreference.update((current) => {
		const next: ThemePreference = current === 'system' ? 'light' : current === 'light' ? 'dark' : 'system';
		if (browser) localStorage.setItem(STORAGE_KEY, next);
		return next;
	});
}
