// jsdom doesn't implement the Web Animations API, which Svelte's built-in
// transitions (fly, fade, slide, etc.) use under the hood. Without this,
// any component using a transition throws `element.animate is not a
// function` the moment it mounts inside a test. This is a minimal but
// functionally complete-enough polyfill: it immediately resolves as
// finished, which is fine for tests that just assert on the end state
// rather than mid-animation frames.
if (typeof Element !== 'undefined' && !Element.prototype.animate) {
	Element.prototype.animate = function () {
		return {
			cancel: () => {},
			finish: () => {},
			play: () => {},
			pause: () => {},
			reverse: () => {},
			finished: Promise.resolve(),
			effect: null,
			currentTime: 0,
			playbackRate: 1,
			playState: 'finished',
			onfinish: null,
			oncancel: null,
			addEventListener: () => {},
			removeEventListener: () => {}
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
		} as any;
	};
}

// jsdom doesn't implement ResizeObserver either. GraphView.svelte falls
// back to a window resize listener when this is undefined (see its own
// comment), which means without this stub, tests would exercise a
// different code path than real browsers use — this minimal stub (no-op
// observe/unobserve/disconnect, never actually fires a callback) lets
// tests go through the same ResizeObserver branch real usage does.
if (typeof globalThis.ResizeObserver === 'undefined') {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(globalThis as any).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
}
