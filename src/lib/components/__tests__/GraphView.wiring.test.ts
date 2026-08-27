import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';

// This file verifies OUR code's wiring to the force-graph API surface
// directly, instead of fighting force-graph's internal pointer/hit-testing
// machinery inside jsdom (covered by the real-library mount tests in
// GraphView.test.ts). Mocking here means these two files must not share a
// module cache — vitest isolates mocks per file by default, so that's fine.
const calls: {
	onBackgroundClick?: () => void;
	onNodeClick?: (n: unknown) => void;
	onNodeHover?: (n: unknown) => void;
	nodeCanvasObjectFn?: (n: unknown, ctx: CanvasRenderingContext2D, globalScale: number) => void;
	linkColorFn?: (l: unknown) => string;
} = {};
let lastInstance: Record<string, ReturnType<typeof vi.fn>> | undefined;

// GraphView no longer uses .nodeColor() (it custom-draws nodes via
// .nodeCanvasObject() so labels can fade with zoom) — this fake canvas
// context lets tests still ask "what color would this node render as?" by
// capturing the fillStyle at the moment .fill() is called for the node's
// circle (the only .fill() call in drawNode; the label uses .fillText()
// separately, so it can't be confused with the circle's color).
function makeFakeCtx() {
	let circleColor: string | undefined;
	const ctx = {
		fillStyle: '',
		font: '',
		textAlign: '',
		textBaseline: '',
		beginPath: vi.fn(),
		arc: vi.fn(),
		fill: vi.fn(function (this: { fillStyle: string }) {
			circleColor = this.fillStyle;
		}),
		fillText: vi.fn()
	};
	return { ctx: ctx as unknown as CanvasRenderingContext2D, getCircleColor: () => circleColor };
}

function colorOf(node: unknown): string | undefined {
	const { ctx, getCircleColor } = makeFakeCtx();
	calls.nodeCanvasObjectFn!(node, ctx, 1);
	return getCircleColor();
}

function makeChainableMock() {
	const methods = [
		'nodeId',
		'nodeLabel',
		'nodeRelSize',
		'nodeVal',
		'linkWidth',
		'cooldownTicks',
		'd3VelocityDecay',
		'width',
		'height'
	];
	const obj: Record<string, unknown> = {};
	for (const m of methods) {
		obj[m] = vi.fn(() => obj);
	}
	let lastBgColor: unknown;
	obj.backgroundColor = vi.fn((...args: unknown[]) => {
		if (args.length === 0) return lastBgColor;
		lastBgColor = args[0];
		return obj;
	});
	// graphData() is both a getter (no args, returns the current
	// {nodes, links}) and a setter in the real API — GraphView's own
	// focusId-driven centering reactive block calls the getter form, so the
	// mock needs to actually remember what was set rather than always
	// returning the chainable object regardless of arguments.
	let storedGraphData: { nodes: unknown[]; links: unknown[] } = { nodes: [], links: [] };
	obj.graphData = vi.fn((...args: unknown[]) => {
		if (args.length === 0) return storedGraphData;
		storedGraphData = args[0] as { nodes: unknown[]; links: unknown[] };
		return obj;
	});
	obj.onNodeClick = vi.fn((cb: (n: unknown) => void) => {
		calls.onNodeClick = cb;
		return obj;
	});
	obj.onBackgroundClick = vi.fn((cb: () => void) => {
		calls.onBackgroundClick = cb;
		return obj;
	});
	obj.onNodeHover = vi.fn((cb: (n: unknown) => void) => {
		calls.onNodeHover = cb;
		return obj;
	});
	// Captured every time GraphView (re-)assigns the custom renderer/link
	// color — which happens again inside the hover handler and the
	// reactive blocks, so this always holds the *latest* function.
	obj.nodeCanvasObject = vi.fn((fn: (n: unknown, ctx: CanvasRenderingContext2D, s: number) => void) => {
		calls.nodeCanvasObjectFn = fn;
		return obj;
	});
	obj.nodePointerAreaPaint = vi.fn(() => obj);
	obj.linkColor = vi.fn((fn: (l: unknown) => string) => {
		calls.linkColorFn = fn;
		return obj;
	});
	// zoom() is both a getter (no args, returns current scale) and a setter
	// (scale + duration, returns the chainable instance) in force-graph's
	// real API — the mock needs to handle both call shapes.
	obj.zoom = vi.fn((...args: unknown[]) => (args.length === 0 ? 1 : obj));
	obj.zoomToFit = vi.fn(() => obj);
	obj.centerAt = vi.fn((...args: unknown[]) => (args.length === 0 ? { x: 100, y: 50 } : obj));
	obj.linkDirectionalArrowLength = vi.fn(() => obj);
	obj.linkDirectionalArrowRelPos = vi.fn(() => obj);
	// d3Force() returns a mock "force" object with strength()/distance()
	// setters that record their last-set value, so physics-slider tests can
	// assert on what was actually applied. d3ReheatSimulation() just needs
	// to exist and be chainable.
	const forceValues: Record<string, Record<string, unknown>> = {};
	obj.d3Force = vi.fn((name: string) => {
		if (!forceValues[name]) forceValues[name] = {};
		const forceObj = forceValues[name];
		return {
			strength: vi.fn((v?: number) => {
				if (v === undefined) return forceObj.strength;
				forceObj.strength = v;
				return forceObj;
			}),
			distance: vi.fn((v?: number) => {
				if (v === undefined) return forceObj.distance;
				forceObj.distance = v;
				return forceObj;
			})
		};
	});
	obj.d3ReheatSimulation = vi.fn(() => obj);
	obj._destructor = vi.fn();
	obj._getForceValue = (name: string, prop: string) => forceValues[name]?.[prop];
	lastInstance = obj as Record<string, ReturnType<typeof vi.fn>>;
	return obj;
}

vi.mock('force-graph', () => {
	return {
		default: vi.fn().mockImplementation(() => makeChainableMock())
	};
});

const nodes = [{ id: 'apple', label: 'Apple', tags: [], path: 'apple.md', exists: true, linkCount: 0 }];
const links: never[] = [];

describe('GraphView <-> force-graph API wiring (mocked library)', () => {
	it('registers onBackgroundClick with force-graph and forwards it to the prop', async () => {
		const onBackgroundClick = vi.fn();
		const GraphView = (await import('../GraphView.svelte')).default;

		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick }
		});
		await new Promise((r) => setTimeout(r, 50));

		expect(calls.onBackgroundClick).toBeTypeOf('function');
		calls.onBackgroundClick!();
		expect(onBackgroundClick).toHaveBeenCalledOnce();

		unmount();
	});

	it('registers onNodeClick with force-graph and forwards the clicked id to the prop', async () => {
		const onNodeClick = vi.fn();
		const GraphView = (await import('../GraphView.svelte')).default;

		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		expect(calls.onNodeClick).toBeTypeOf('function');
		calls.onNodeClick!({ id: 'apple' });
		expect(onNodeClick).toHaveBeenCalledWith('apple');

		unmount();
	});

	it('exposes zoomIn/zoomOut/fitView/focusRandomNode that call the matching force-graph APIs', async () => {
		const onNodeClick = vi.fn();
		const GraphView = (await import('../GraphView.svelte')).default;
		const twoNodes = [
			{ id: 'apple', label: 'Apple', tags: [], path: 'apple.md', exists: true, linkCount: 0 },
			{ id: 'banana', label: 'Banana', tags: [], path: 'banana.md', exists: true, linkCount: 0 }
		];

		const { component, unmount } = render(GraphView, {
			props: { nodes: twoNodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		const api = component as unknown as {
			zoomIn: () => void;
			zoomOut: () => void;
			fitView: () => void;
			focusRandomNode: () => void;
		};

		api.zoomIn();
		api.zoomOut();
		api.fitView();
		api.focusRandomNode();

		expect(lastInstance?.zoom).toHaveBeenCalled();
		expect(lastInstance?.zoomToFit).toHaveBeenCalled();
		expect(onNodeClick).toHaveBeenCalledWith(expect.stringMatching(/^(apple|banana)$/));

		unmount();
	});

	it('hovering a node highlights it and its direct neighbors, and clears on un-hover', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;
		const twoNodes = [
			{ id: 'apple', label: 'Apple', tags: [], path: 'apple.md', exists: true, linkCount: 1 },
			{ id: 'banana', label: 'Banana', tags: [], path: 'banana.md', exists: true, linkCount: 1 },
			{ id: 'unrelated', label: 'Unrelated', tags: [], path: 'unrelated.md', exists: true, linkCount: 0 }
		];
		const connectingLinks = [{ source: 'apple', target: 'banana' }];

		const { unmount } = render(GraphView, {
			props: {
				nodes: twoNodes,
				links: connectingLinks,
				highlightIds: new Set<string>(),
				focusId: null,
				onNodeClick: () => {},
				onBackgroundClick: () => {}
			}
		});
		await new Promise((r) => setTimeout(r, 50));

		// COLOR.hover in GraphView.svelte — kept in sync with that constant.
		const HOVER_COLOR = '#8b9eff';

		// before hovering, apple/banana render as normal nodes
		expect(colorOf({ id: 'apple', exists: true })).not.toBe(HOVER_COLOR);

		calls.onNodeHover!({ id: 'apple' });

		expect(colorOf({ id: 'apple', exists: true })).toBe(HOVER_COLOR);
		expect(colorOf({ id: 'banana', exists: true })).toBe(HOVER_COLOR);
		expect(colorOf({ id: 'unrelated', exists: true })).not.toBe(HOVER_COLOR);
		expect(calls.linkColorFn!({ source: 'apple', target: 'banana' })).toContain('139, 158, 255');

		calls.onNodeHover!(null);

		expect(colorOf({ id: 'apple', exists: true })).not.toBe(HOVER_COLOR);
		expect(colorOf({ id: 'banana', exists: true })).not.toBe(HOVER_COLOR);

		unmount();
	});

	it('exposes panBy that shifts the current center by a zoom-adjusted delta', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;

		const { component, unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		const api = component as unknown as { panBy: (dx: number, dy: number) => void };
		api.panBy(40, 0);

		// mock centerAt() getter returns {x:100,y:50}, mock zoom() returns 1,
		// so panBy(40, 0) should shift to (100+40/1, 50+0/1) = (140, 50)
		expect(lastInstance?.centerAt).toHaveBeenCalledWith(140, 50, 0);

		unmount();
	});

	it("applies a color group's color to matching nodes, leaving non-matching nodes at their normal color", async () => {
		const GraphView = (await import('../GraphView.svelte')).default;
		const twoNodes = [
			{ id: 'apple', label: 'Apple', tags: ['fruit'], path: 'apple.md', exists: true, linkCount: 0 },
			{ id: 'carrot', label: 'Carrot', tags: ['vegetable'], path: 'carrot.md', exists: true, linkCount: 0 }
		];

		const { unmount } = render(GraphView, {
			props: {
				nodes: twoNodes,
				links: [],
				highlightIds: new Set<string>(),
				focusId: null,
				onNodeClick: () => {},
				onBackgroundClick: () => {},
				colorGroups: [{ query: 'fruit', color: '#f2789a' }]
			}
		});
		await new Promise((r) => setTimeout(r, 50));

		expect(colorOf({ id: 'apple', exists: true, tags: ['fruit'], label: 'Apple' })).toBe('#f2789a');
		expect(colorOf({ id: 'carrot', exists: true, tags: ['vegetable'], label: 'Carrot' })).not.toBe('#f2789a');

		unmount();
	});

	it('a click-highlight still wins over a color group for the same node', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;
		const twoNodes = [{ id: 'apple', label: 'Apple', tags: ['fruit'], path: 'apple.md', exists: true, linkCount: 0 }];

		const { unmount } = render(GraphView, {
			props: {
				nodes: twoNodes,
				links: [],
				highlightIds: new Set<string>(['apple']),
				focusId: 'apple',
				onNodeClick: () => {},
				onBackgroundClick: () => {},
				colorGroups: [{ query: 'fruit', color: '#f2789a' }]
			}
		});
		await new Promise((r) => setTimeout(r, 50));

		const HIGHLIGHT_COLOR = '#f2b544';
		expect(colorOf({ id: 'apple', exists: true, tags: ['fruit'], label: 'Apple' })).toBe(HIGHLIGHT_COLOR);

		unmount();
	});

	it('draws node labels only once zoomed in far enough, and skips them when zoomed out', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;

		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		const zoomedOutCtx = makeFakeCtx();
		calls.nodeCanvasObjectFn!({ id: 'apple', exists: true, label: 'Apple', linkCount: 0 }, zoomedOutCtx.ctx, 0.5);
		expect(zoomedOutCtx.ctx.fillText).not.toHaveBeenCalled();

		const zoomedInCtx = makeFakeCtx();
		calls.nodeCanvasObjectFn!({ id: 'apple', exists: true, label: 'Apple', linkCount: 0 }, zoomedInCtx.ctx, 5);
		expect(zoomedInCtx.ctx.fillText).toHaveBeenCalledWith('Apple', expect.any(Number), expect.any(Number));

		unmount();
	});

	it('paints a matching pointer-area shape for hit-testing (not left to force-graph defaults)', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;

		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		expect(lastInstance?.nodePointerAreaPaint).toHaveBeenCalled();

		unmount();
	});

	it('applies center/charge/link physics parameters to the underlying d3 forces and reheats the simulation', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;

		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		// GraphView applies its physics defaults once the graph exists (via
		// the reactive block), even before any slider is touched.
		const getForceValue = (lastInstance as unknown as {
			_getForceValue: (name: string, prop: string) => unknown;
		})._getForceValue;

		expect(getForceValue('center', 'strength')).toBe(1);
		expect(getForceValue('charge', 'strength')).toBe(-30);
		expect(getForceValue('link', 'strength')).toBe(1);
		expect(getForceValue('link', 'distance')).toBe(30);
		expect(lastInstance?.d3ReheatSimulation).toHaveBeenCalled();

		unmount();
	});

	it('calls force-graph\'s _destructor() on unmount, so the animation loop does not keep running after navigating away', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;

		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		const instance = lastInstance;
		unmount();

		expect(instance?._destructor).toHaveBeenCalled();
	});

	it('re-applies physics to the underlying d3 forces when a settings-popover slider changes AFTER mount (not just once at mount time)', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;

		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		await fireEvent.click(screen.getByRole('button', { name: '그래프 설정' }));
		const chargeSlider = screen.getByRole('slider', { name: /반발 힘/ });

		await fireEvent.input(chargeSlider, { target: { value: '-99' } });
		await new Promise((r) => setTimeout(r, 20));

		const getForceValue = (lastInstance as unknown as {
			_getForceValue: (name: string, prop: string) => unknown;
		})._getForceValue;
		expect(getForceValue('charge', 'strength')).toBe(-99);

		unmount();
	});

	it('observes the container with a real ResizeObserver, and re-triggers width()/height() when it fires', async () => {
		const observeSpy = vi.fn();
		const disconnectSpy = vi.fn();
		let capturedCallback: (() => void) | undefined;

		vi.stubGlobal(
			'ResizeObserver',
			vi.fn().mockImplementation((cb: () => void) => {
				capturedCallback = cb;
				return { observe: observeSpy, unobserve: vi.fn(), disconnect: disconnectSpy };
			})
		);

		const GraphView = (await import('../GraphView.svelte')).default;
		const { unmount } = render(GraphView, {
			props: { nodes, links, highlightIds: new Set<string>(), focusId: null, onNodeClick: () => {}, onBackgroundClick: () => {} }
		});
		await new Promise((r) => setTimeout(r, 50));

		expect(observeSpy).toHaveBeenCalled();

		const widthCallsBefore = (lastInstance?.width as ReturnType<typeof vi.fn>).mock.calls.length;
		capturedCallback?.();
		expect((lastInstance?.width as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(widthCallsBefore);

		unmount();
		expect(disconnectSpy).toHaveBeenCalled();

		vi.unstubAllGlobals();
	});

	it('switches the canvas background color when the theme prop changes AFTER mount (not just once at mount time)', async () => {
		const GraphView = (await import('../GraphView.svelte')).default;

		const { rerender, unmount } = render(GraphView, {
			props: {
				nodes,
				links,
				highlightIds: new Set<string>(),
				focusId: null,
				onNodeClick: () => {},
				onBackgroundClick: () => {},
				theme: 'dark'
			}
		});
		await new Promise((r) => setTimeout(r, 50));

		const bgMock = lastInstance?.backgroundColor as ReturnType<typeof vi.fn>;
		const darkCall = bgMock.mock.calls.at(-1)?.[0];
		expect(darkCall).toBe('#14161c');

		await rerender({
			nodes,
			links,
			highlightIds: new Set<string>(),
			focusId: null,
			onNodeClick: () => {},
			onBackgroundClick: () => {},
			theme: 'light'
		});
		await new Promise((r) => setTimeout(r, 20));

		const lightCall = bgMock.mock.calls.at(-1)?.[0];
		expect(lightCall).toBe('#f7f8fa');

		unmount();
	});
});
