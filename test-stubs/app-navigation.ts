// Minimal stub for $app/navigation's goto(), which the real app uses to
// keep the URL in sync with graph state. Tests can import lastGotoCall to
// assert on what the component tried to navigate to, without needing a
// real SvelteKit router running in jsdom.
export let lastGotoCall: { url: string; opts?: unknown } | null = null;

export async function goto(url: string, opts?: unknown): Promise<void> {
	lastGotoCall = { url, opts };
}

export function resetGotoMock(): void {
	lastGotoCall = null;
}
