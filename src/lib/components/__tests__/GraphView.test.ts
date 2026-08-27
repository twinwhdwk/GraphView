import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import GraphView from '../GraphView.svelte';

const nodes = [
	{ id: 'apple', label: 'Apple', tags: ['fruit'], path: 'apple.md', exists: true, linkCount: 2 },
	{ id: 'banana', label: 'Banana', tags: [], path: 'banana.md', exists: true, linkCount: 1 }
];
const links = [{ source: 'apple', target: 'banana' }];

describe('GraphView (real jsdom mount)', () => {
	it('mounts without throwing, even though jsdom has no real canvas/WebGL', async () => {
		// jsdom doesn't implement canvas 2d context, so force-graph's internal
		// rendering will silently no-op or warn — what we're actually checking
		// is that OUR component code (props, lifecycle, reactive statements)
		// doesn't throw a JS error during mount/update.
		const { container, unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {} }
		});

		// let the async onMount()'s dynamic import + init() resolve
		await new Promise((r) => setTimeout(r, 300));

		const shell = container.querySelector('.graph-shell');
		expect(shell).toBeTruthy();
		expect(container.querySelector('.canvas-container')?.getAttribute('role')).toBe('img');
		expect(container.querySelector('.toolbar')).toBeTruthy();

		unmount();
	});

	it('does not throw when highlightIds/focusId change after mount (reactive statements)', async () => {
		const { rerender, unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 300));

		await rerender({ nodes, links, highlightIds: new Set(['apple']), focusId: 'apple', onNodeClick: () => {} });
		await new Promise((r) => setTimeout(r, 50));

		unmount();
	});

	it('does not throw when the node/link set itself changes (graphData refresh path)', async () => {
		const { rerender, unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 300));

		const nodes2 = [...nodes, { id: 'cherry', label: 'Cherry', tags: [], path: 'cherry.md', exists: true, linkCount: 0 }];
		await rerender({ nodes: nodes2, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {} });
		await new Promise((r) => setTimeout(r, 50));

		unmount();
	});

	it('the settings popover toggles open/closed and the sliders do not throw when moved', async () => {
		const { container, unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 300));

		expect(container.querySelector('.settings-popover')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: '그래프 설정' }));
		expect(container.querySelector('.settings-popover')).toBeTruthy();

		const sliders = container.querySelectorAll('input[type="range"]');
		expect(sliders).toHaveLength(6);

		for (const slider of Array.from(sliders)) {
			await fireEvent.input(slider, { target: { value: (slider as HTMLInputElement).max } });
		}
		await new Promise((r) => setTimeout(r, 20));

		await fireEvent.click(screen.getByRole('button', { name: '그래프 설정' }));
		expect(container.querySelector('.settings-popover')).toBeNull();

		unmount();
	});
});
