import { writable } from 'svelte/store';

// Minimal stub for $app/stores' `page` store. Only `url` is used by this
// app (to read ?node=/&q= on mount), so the rest of SvelteKit's real Page
// shape isn't reproduced here.
function makePageStore(initialUrl = 'http://localhost/graph') {
	return writable({
		url: new URL(initialUrl),
		params: {},
		route: { id: null as string | null },
		status: 200,
		error: null,
		data: {},
		form: undefined
	});
}

export const page = makePageStore();

/** Test-only helper: sets the stubbed page store's URL before mounting a component. */
export function setStubPageUrl(url: string): void {
	page.set({
		url: new URL(url),
		params: {},
		route: { id: null },
		status: 200,
		error: null,
		data: {},
		form: undefined
	});
}
