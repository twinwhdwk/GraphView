import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';

describe('theme store', () => {
	let mediaQueryListeners: Array<(e: { matches: boolean }) => void>;
	let currentSystemDark: boolean;

	beforeEach(() => {
		vi.resetModules();
		localStorage.clear();
		mediaQueryListeners = [];
		currentSystemDark = true;

		vi.stubGlobal('matchMedia', (query: string) => ({
			matches: query.includes('dark') ? currentSystemDark : false,
			addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => {
				mediaQueryListeners.push(cb);
			},
			removeEventListener: () => {}
		}));
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		localStorage.clear();
	});

	it('defaults to "system" preference when nothing is stored', async () => {
		const { themePreference } = await import('../theme');
		expect(get(themePreference)).toBe('system');
	});

	it('restores a previously stored preference', async () => {
		localStorage.setItem('wiki-graph-theme', 'light');
		const { themePreference } = await import('../theme');
		expect(get(themePreference)).toBe('light');
	});

	it('ignores a corrupted stored value and falls back to "system"', async () => {
		localStorage.setItem('wiki-graph-theme', 'not-a-real-theme');
		const { themePreference } = await import('../theme');
		expect(get(themePreference)).toBe('system');
	});

	it('resolvedTheme follows the system preference when set to "system"', async () => {
		currentSystemDark = true;
		const { resolvedTheme } = await import('../theme');
		expect(get(resolvedTheme)).toBe('dark');
	});

	it('resolvedTheme reacts live to a system preference change while on "system"', async () => {
		currentSystemDark = false;
		const { resolvedTheme } = await import('../theme');
		expect(get(resolvedTheme)).toBe('light');

		// simulate the OS switching to dark mode while the tab is open
		mediaQueryListeners.forEach((cb) => cb({ matches: true }));
		expect(get(resolvedTheme)).toBe('dark');
	});

	it('setThemePreference overrides the system preference and persists it', async () => {
		currentSystemDark = true; // system says dark
		const { setThemePreference, resolvedTheme } = await import('../theme');

		setThemePreference('light');
		expect(get(resolvedTheme)).toBe('light'); // explicit override wins
		expect(localStorage.getItem('wiki-graph-theme')).toBe('light');
	});

	it('cycleThemePreference goes system -> light -> dark -> system', async () => {
		const { cycleThemePreference, themePreference } = await import('../theme');
		expect(get(themePreference)).toBe('system');

		cycleThemePreference();
		expect(get(themePreference)).toBe('light');

		cycleThemePreference();
		expect(get(themePreference)).toBe('dark');

		cycleThemePreference();
		expect(get(themePreference)).toBe('system');
	});
});
