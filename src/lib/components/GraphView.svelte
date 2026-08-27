<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import type { GraphNode as WikiNode, GraphLink as WikiLink } from '$lib/types';
	import { matchColorGroup, type ColorGroup } from '$lib/colorGroups';
	import type {
		NodeObject as FGNodeObject,
		LinkObject as FGLinkObject
	} from 'force-graph';
	import type ForceGraphCtor from 'force-graph';

	// force-graph's own generics (position, velocity, etc.) merged with our
	// data shape, so accessor callbacks below are fully typed instead of `any`.
	type FGNode = WikiNode & FGNodeObject;
	type FGLink = WikiLink & FGLinkObject<FGNode>;
	type FGInstance = ForceGraphCtor<FGNode, FGLink>;

	export let nodes: WikiNode[] = [];
	export let links: WikiLink[] = [];
	export let highlightIds: Set<string> = new Set();
	export let focusId: string | null = null;
	// When non-null, nodes/links NOT in this set are dimmed instead of
	// removed — removing them outright would fight the force layout and
	// make the graph jump around while typing a search query.
	export let matchedIds: Set<string> | null = null;
	export let colorGroups: ColorGroup[] = [];
	export let onNodeClick: (id: string) => void = () => {};
	// Fired when clicking empty canvas space — lets the parent clear the
	// current selection, matching how Obsidian's graph view behaves.
	export let onBackgroundClick: () => void = () => {};

	let container: HTMLDivElement;
	// force-graph only runs in the browser, so the instance is created
	// dynamically in onMount(); typed as force-graph's own instance type
	// rather than `any`.
	let graph: FGInstance | undefined;
	let dataKey = '';

	export let theme: 'light' | 'dark' = 'dark';

	// Canvas rendering (background, node/link colors, label text) is drawn
	// in JS, not CSS — it can't just inherit the page's CSS custom
	// properties the way the surrounding DOM does, so the same light/dark
	// values defined in +page.svelte's :root-equivalent are duplicated
	// here as plain JS constants. Keep these two in sync with the CSS
	// custom property values in +page.svelte if the palette ever changes.
	const COLOR_DARK = {
		canvasBg: '#14161c',
		node: '#5fd0c7',
		// Ghost/dimmed nodes need to read as "present but de-emphasized,"
		// not vanish — the originals (#3a3f4b, #2a2d35) measured ~1.3–1.7:1
		// contrast against the #14161c canvas background, which is close
		// to imperceptible. Brightened while keeping them clearly duller
		// than real nodes and the highlight color.
		nodeGhost: '#5f6779',
		nodeDimmed: '#454b58',
		highlight: '#f2b544',
		hover: '#8b9eff',
		link: 'rgba(150, 160, 180, 0.25)',
		linkDimmed: 'rgba(150, 160, 180, 0.14)',
		linkHighlight: 'rgba(242, 181, 68, 0.75)',
		linkHover: 'rgba(139, 158, 255, 0.65)',
		// Label text is drawn with this as the RGB channels of an rgba()
		// string so the fade-with-zoom opacity can still be layered on —
		// see drawNode() below.
		labelTextRgb: '232, 234, 240'
	};

	const COLOR_LIGHT = {
		canvasBg: '#f7f8fa',
		// Darkened from the CSS custom property's --node-color (#087066)
		// is already the "text-safe" shade chosen in +page.svelte for
		// badge text contrast — reused here directly since node labels are
		// text too.
		node: '#087066',
		nodeGhost: '#7d8494',
		nodeDimmed: '#c3c8d1',
		highlight: '#a8690a',
		hover: '#3f57cf',
		// Translucent lines need MORE opacity on a light background than
		// the dark theme's equivalents to stay visibly distinct — the same
		// low-opacity light-gray that reads fine on a near-black canvas
		// would nearly vanish on a near-white one.
		link: 'rgba(90, 98, 114, 0.35)',
		linkDimmed: 'rgba(90, 98, 114, 0.18)',
		linkHighlight: 'rgba(168, 105, 10, 0.75)',
		linkHover: 'rgba(63, 87, 207, 0.65)',
		labelTextRgb: '27, 30, 38'
	};

	$: COLOR = theme === 'light' ? COLOR_LIGHT : COLOR_DARK;

	// Hover state lives outside Svelte's prop reactivity on purpose — it's
	// driven directly by force-graph's own onNodeHover callback at
	// interaction speed, and colorForNode/colorForLink are re-applied
	// imperatively right there rather than waiting on a `$:` block (see the
	// comment on the reactive color-refresh block below for why relying on
	// Svelte reactivity alone isn't safe here either way).
	let hoveredNodeId: string | null = null;
	let hoverNeighborIds = new Set<string>();

	// Node size / link thickness multipliers, adjustable via the settings
	// popover below. Kept as internal state (not props from the parent)
	// since this is purely a graph-rendering preference, self-contained the
	// same way the zoom toolbar buttons are.
	let nodeSizeMultiplier = 1;
	let linkWidthMultiplier = 1;
	let settingsOpen = false;

	// Physics simulation parameters — mirrors Obsidian's Center/Repel/Link
	// force + Link distance sliders. Defaults match d3-force's own library
	// defaults (forceManyBody strength -30, forceLink distance 30) so
	// setting them explicitly on mount doesn't visibly change the layout
	// from what you'd get without touching the sliders at all.
	let centerStrength = 1;
	let chargeStrength = -30;
	let linkStrength = 1;
	let linkDistance = 30;

	function computeNeighborIds(nodeId: string): Set<string> {
		const ids = new Set<string>([nodeId]);
		for (const link of links) {
			if (link.source === nodeId) ids.add(link.target);
			else if (link.target === nodeId) ids.add(link.source);
		}
		return ids;
	}

	function colorForNode(n: FGNode): string {
		if (highlightIds.has(n.id)) return COLOR.highlight;
		if (hoveredNodeId && hoverNeighborIds.has(n.id)) return COLOR.hover;
		if (matchedIds !== null && !matchedIds.has(n.id)) return COLOR.nodeDimmed;
		const groupColor = matchColorGroup(n, colorGroups);
		if (groupColor) return groupColor;
		return n.exists === false ? COLOR.nodeGhost : COLOR.node;
	}

	// Node radius for rendering + hit-testing — kept as its own formula
	// (rather than reverse-engineering force-graph's internal val-to-radius
	// conversion) since we're custom-drawing nodes below; `nodeVal` still
	// separately feeds the force *simulation* (bigger val = more repulsion),
	// which doesn't need to match this pixel-for-pixel.
	function nodeRadius(n: FGNode): number {
		return (3 + n.linkCount * 1.2) * nodeSizeMultiplier;
	}

	// Labels are drawn via custom canvas rendering (not force-graph's
	// built-in always-on labels) so they can fade in with zoom — Obsidian's
	// graph view does the same thing: titles are invisible when zoomed out
	// (avoids a wall of overlapping text) and readable once you zoom in on
	// an area you care about.
	const LABEL_FADE_START_ZOOM = 1.4;
	const LABEL_FADE_END_ZOOM = 3;

	function labelOpacityForZoom(globalScale: number): number {
		const range = LABEL_FADE_END_ZOOM - LABEL_FADE_START_ZOOM;
		return Math.max(0, Math.min(1, (globalScale - LABEL_FADE_START_ZOOM) / range));
	}

	function drawNode(n: FGNode, ctx: CanvasRenderingContext2D, globalScale: number) {
		const radius = nodeRadius(n);
		const x = n.x ?? 0;
		const y = n.y ?? 0;

		ctx.beginPath();
		ctx.arc(x, y, radius, 0, 2 * Math.PI);
		ctx.fillStyle = colorForNode(n);
		ctx.fill();

		const opacity = labelOpacityForZoom(globalScale);
		if (opacity > 0.02) {
			// Divide by globalScale so the label stays roughly the same
			// on-screen size regardless of zoom level, the way force-graph's
			// own built-in label rendering does.
			const fontSize = 12 / globalScale;
			ctx.font = `${fontSize}px system-ui, sans-serif`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'top';
			ctx.fillStyle = `rgba(${COLOR.labelTextRgb}, ${opacity})`;
			ctx.fillText(n.label, x, y + radius + 2 / globalScale);
		}
	}

	function paintNodePointerArea(n: FGNode, color: string, ctx: CanvasRenderingContext2D) {
		// Custom-rendered nodes need their hit-test area painted explicitly —
		// without this, click/hover detection would fall back to whatever
		// force-graph derives from nodeVal, which no longer matches our
		// custom-drawn radius.
		ctx.fillStyle = color;
		ctx.beginPath();
		ctx.arc(n.x ?? 0, n.y ?? 0, nodeRadius(n), 0, 2 * Math.PI);
		ctx.fill();
	}

	function linkEndpointId(end: string | number | FGNode | undefined): string | undefined {
		if (end == null) return undefined;
		return typeof end === 'object' ? end.id : String(end);
	}

	function colorForLink(l: FGLink): string {
		const sourceId = linkEndpointId(l.source);
		const targetId = linkEndpointId(l.target);
		const isHighlighted =
			(sourceId !== undefined && highlightIds.has(sourceId)) ||
			(targetId !== undefined && highlightIds.has(targetId));
		if (isHighlighted) return COLOR.linkHighlight;

		const isHovered = hoveredNodeId !== null && (sourceId === hoveredNodeId || targetId === hoveredNodeId);
		if (isHovered) return COLOR.linkHover;

		if (matchedIds !== null) {
			const sourceMatches = sourceId !== undefined && matchedIds.has(sourceId);
			const targetMatches = targetId !== undefined && matchedIds.has(targetId);
			if (!sourceMatches && !targetMatches) return COLOR.linkDimmed;
		}

		return COLOR.link;
	}

	function resize() {
		if (!graph || !container) return;
		graph.width(container.clientWidth).height(container.clientHeight);
	}

	// A ResizeObserver on the container itself (rather than only listening
	// for window resize) also catches layout changes that don't involve
	// the browser window resizing at all — a scrollbar appearing/
	// disappearing, a font finishing loading and reflowing the page, or a
	// sibling element's size changing for any other layout reason. Kept as
	// a module-level `let` (not inline in init()) so onDestroy can
	// disconnect the same instance.
	let resizeObserver: ResizeObserver | undefined;

	export function zoomIn() {
		if (!graph) return;
		graph.zoom(graph.zoom() * 1.5, 300);
	}

	export function zoomOut() {
		if (!graph) return;
		graph.zoom(graph.zoom() / 1.5, 300);
	}

	export function fitView() {
		if (!graph) return;
		graph.zoomToFit(400, 40);
	}

	export function panBy(dxScreenPx: number, dyScreenPx: number) {
		if (!graph) return;
		const current = graph.centerAt();
		const zoom = graph.zoom();
		// dx/dy come in as screen pixels (keyboard-step distances); convert
		// to graph-space using the current zoom so the same key press pans a
		// visually consistent distance regardless of zoom level.
		graph.centerAt(current.x + dxScreenPx / zoom, current.y + dyScreenPx / zoom, 0);
	}

	export function focusRandomNode() {
		if (!graph || nodes.length === 0) return;
		const randomNode = nodes[Math.floor(Math.random() * nodes.length)];
		onNodeClick(randomNode.id);
	}

	// d3Force() returns the underlying d3-force object (loosely typed in
	// force-graph's own types as `[key: string]: any`, since different
	// forces expose different tuning methods) — strength()/distance() are
	// the standard d3-force-simulation API for these. d3ReheatSimulation()
	// is required after changing a force's parameters for the layout to
	// actually respond; without it, the change only affects newly-added
	// nodes going forward, not the existing settled layout.
	//
	// Kept as a plain function (not inlined directly in the reactive block
	// below) for readability, BUT the reactive block still has to
	// explicitly reference centerStrength/chargeStrength/linkStrength/
	// linkDistance itself — Svelte's dependency tracking is a static
	// analysis of what's referenced in the `$:` statement's own source,
	// not a runtime trace into whatever a called function touches. A
	// version of that block that only called `applyPhysics()` with no
	// direct reference to these variables compiled fine and looked
	// correct, but silently never re-ran when a slider changed — caught by
	// writing a test that actually moves a slider after mount instead of
	// only checking the mount-time defaults.
	function applyPhysics() {
		if (!graph) return;
		graph.d3Force('center')?.strength?.(centerStrength);
		graph.d3Force('charge')?.strength?.(chargeStrength);
		const linkForce = graph.d3Force('link');
		linkForce?.strength?.(linkStrength);
		linkForce?.distance?.(linkDistance);
		graph.d3ReheatSimulation();
	}

	async function init() {
		if (!browser) return;
		const ForceGraphModule = await import('force-graph');
		const ForceGraph = ForceGraphModule.default;

		graph = new ForceGraph<FGNode, FGLink>(container)
			.graphData({ nodes: structuredClone(nodes) as FGNode[], links: structuredClone(links) as FGLink[] })
			.backgroundColor(COLOR.canvasBg)
			.nodeId('id')
			.nodeLabel((n) => n.label)
			.nodeRelSize(4)
			.nodeVal((n) => (1 + n.linkCount * 0.4) * nodeSizeMultiplier)
			.nodeCanvasObject(drawNode)
			.nodePointerAreaPaint(paintNodePointerArea)
			.linkColor(colorForLink)
			.linkWidth(() => 1 * linkWidthMultiplier)
			.onNodeClick((n) => onNodeClick(n.id))
			.onBackgroundClick(() => onBackgroundClick())
			.onNodeHover((n) => {
				container.style.cursor = n ? 'pointer' : 'default';
				hoveredNodeId = n ? n.id : null;
				hoverNeighborIds = n ? computeNeighborIds(n.id) : new Set();
				// Imperative re-apply, not routed through Svelte's reactive
				// block below — hover fires at interaction speed outside
				// Svelte's own prop-change tracking, so it has to trigger the
				// redraw directly.
				graph?.nodeCanvasObject(drawNode).nodePointerAreaPaint(paintNodePointerArea).linkColor(colorForLink);
			})
			.linkDirectionalArrowLength(4)
			.linkDirectionalArrowRelPos(1)
			.cooldownTicks(150)
			.d3VelocityDecay(0.3);

		dataKey = `${nodes.length}:${links.length}`;
		resize();
		// Guard for environments without ResizeObserver (all evergreen
		// browsers have had it for years, but jsdom's test environment
		// doesn't implement it — this keeps the component working there
		// too, just without the extra layout-change coverage).
		if (typeof ResizeObserver !== 'undefined') {
			resizeObserver = new ResizeObserver(() => resize());
			resizeObserver.observe(container);
		} else {
			window.addEventListener('resize', resize);
		}
	}

	// Re-apply colors without rebuilding the simulation when highlight or
	// filter state changes (e.g. after a search selection or as-you-type
	// filtering). highlightIds/matchedIds are referenced directly here (not
	// just inside colorForNode/colorForLink) so Svelte's dependency tracking
	// is guaranteed to re-run this on every change — relying on force-graph's
	// own per-frame re-invocation of the accessor closures alone isn't safe,
	// since force-graph can stop its render loop once the simulation cools
	// down, leaving a stale canvas until the user pans/zooms.
	$: if (graph && (highlightIds || matchedIds || colorGroups)) {
		graph.nodeCanvasObject(drawNode).nodePointerAreaPaint(paintNodePointerArea).linkColor(colorForLink);
	}

	// theme changes are rare (a manual toggle, or the OS setting flipping
	// while the tab is open) but need the same "actually re-touch
	// force-graph" treatment as every other post-mount state change here —
	// referencing `theme` directly (not just via the already-recomputed
	// `COLOR`) is what makes Svelte track it as this block's dependency.
	$: if (graph) {
		void theme;
		graph.backgroundColor(COLOR.canvasBg).nodeCanvasObject(drawNode).nodePointerAreaPaint(paintNodePointerArea).linkColor(colorForLink);
	}

	// Re-apply node size / link width when the settings sliders change —
	// same reasoning as the color block above: force-graph won't pick this
	// up on its own just because the underlying variable changed.
	// Note: these blocks don't need `nodeSizeMultiplier`/etc. in the `if`
	// condition to "trigger" on change — Svelte tracks any variable
	// referenced in the block's *body* as a dependency too. Referencing
	// them in the condition via `||` looked intentional but was actually
	// redundant, and fragile: `||` treats a legitimate value of exactly 0
	// as falsy, so if every one of these ever happened to be 0 at once
	// (not reachable today given the sliders' ranges, but a latent trap for
	// the next range change) the block would silently stop re-running.
	$: if (graph) {
		graph
			.nodeVal((n: FGNode) => (1 + n.linkCount * 0.4) * nodeSizeMultiplier)
			.linkWidth(() => 1 * linkWidthMultiplier)
			.nodeCanvasObject(drawNode)
			.nodePointerAreaPaint(paintNodePointerArea);
	}

	$: if (graph) {
		// Directly referencing each variable here (not just inside
		// applyPhysics()) is what makes Svelte track them as dependencies —
		// see the comment on applyPhysics() above for why a version that
		// only called the function was a silent no-op on slider changes.
		void centerStrength;
		void chargeStrength;
		void linkStrength;
		void linkDistance;
		applyPhysics();
	}

	// Only push a fresh graphData() when the node/link counts actually
	// change — passing new data resets node positions, so we don't want to
	// do it just because a highlight changed.
	$: if (graph) {
		const key = `${nodes.length}:${links.length}`;
		if (key !== dataKey) {
			dataKey = key;
			graph.graphData({
				nodes: structuredClone(nodes) as FGNode[],
				links: structuredClone(links) as FGLink[]
			});
		}
	}

	$: if (graph && focusId) {
		const target = graph.graphData().nodes.find((n) => n.id === focusId);
		if (target && target.x !== undefined && target.y !== undefined) {
			graph.centerAt(target.x, target.y, 600);
			graph.zoom(4, 600);
		}
	}

	onMount(init);
	onDestroy(() => {
		resizeObserver?.disconnect();
		// Harmless no-op if the ResizeObserver path was used instead (see
		// init()'s fallback) — removing a listener that was never added
		// doesn't error.
		if (browser) window.removeEventListener('resize', resize);
		// Without this, the previous force-graph instance's internal
		// animation loop (requestAnimationFrame) and d3-force simulation
		// keep running in the background after this component unmounts —
		// confirmed via force-graph's own type definitions exposing
		// _destructor() specifically for this purpose.
		graph?._destructor();
	});
</script>

<div class="graph-shell">
	<div class="canvas-container" bind:this={container} role="img" aria-label="문서 관계 그래프"></div>
	<div class="toolbar" role="toolbar" aria-label="그래프 보기 조작">
		<button type="button" on:click={zoomIn} aria-label="확대" title="확대">+</button>
		<button type="button" on:click={zoomOut} aria-label="축소" title="축소">−</button>
		<button type="button" on:click={fitView} aria-label="화면에 맞추기" title="화면에 맞추기">⤢</button>
		<button type="button" on:click={focusRandomNode} aria-label="무작위 문서로 이동" title="무작위 문서">🎲</button>
		<button
			type="button"
			on:click={() => (settingsOpen = !settingsOpen)}
			aria-label="그래프 설정"
			aria-expanded={settingsOpen}
			title="그래프 설정"
		>
			⚙
		</button>
	</div>

	{#if settingsOpen}
		<div class="settings-popover" role="dialog" aria-label="그래프 설정">
			<label>
				노드 크기 <span class="value">{nodeSizeMultiplier.toFixed(1)}×</span>
				<input type="range" min="0.5" max="2" step="0.1" bind:value={nodeSizeMultiplier} />
			</label>
			<label>
				링크 두께 <span class="value">{linkWidthMultiplier.toFixed(1)}×</span>
				<input type="range" min="0.5" max="2" step="0.1" bind:value={linkWidthMultiplier} />
			</label>
			<hr />
			<label>
				중심 힘 <span class="value">{centerStrength.toFixed(1)}</span>
				<input type="range" min="0" max="3" step="0.1" bind:value={centerStrength} />
			</label>
			<label>
				반발 힘 <span class="value">{chargeStrength}</span>
				<input type="range" min="-150" max="-5" step="5" bind:value={chargeStrength} />
			</label>
			<label>
				링크 힘 <span class="value">{linkStrength.toFixed(1)}</span>
				<input type="range" min="0" max="2" step="0.1" bind:value={linkStrength} />
			</label>
			<label>
				링크 거리 <span class="value">{linkDistance}</span>
				<input type="range" min="10" max="150" step="5" bind:value={linkDistance} />
			</label>
		</div>
	{/if}
</div>

<style>
	.graph-shell {
		position: relative;
		width: 100%;
		height: 100%;
		min-height: 0;
	}

	.canvas-container {
		width: 100%;
		height: 100%;
	}

	.toolbar {
		position: absolute;
		right: 0.9rem;
		bottom: 0.9rem;
		display: flex;
		gap: 0.3rem;
		z-index: 10;
	}

	.toolbar button {
		width: 32px;
		height: 32px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--panel-bg);
		border: 1px solid var(--border-strong);
		border-radius: 6px;
		color: var(--text);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
		transition: background-color 0.15s ease, border-color 0.15s ease;
	}

	.toolbar button:hover {
		background: var(--hover-bg);
		border-color: var(--border-stronger);
	}

	.settings-popover {
		position: absolute;
		right: 0.9rem;
		bottom: 3.4rem;
		z-index: 10;
		background: var(--panel-bg);
		border: 1px solid var(--border-strong);
		border-radius: 8px;
		padding: 0.75rem 0.9rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		width: 190px;
		max-height: min(70vh, 420px);
		overflow-y: auto;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
	}

	.settings-popover label {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-size: 0.72rem;
		color: var(--text-secondary);
	}

	.settings-popover .value {
		color: var(--node-color);
		font-variant-numeric: tabular-nums;
	}

	.settings-popover input[type='range'] {
		width: 100%;
		accent-color: var(--node-color);
	}

	.settings-popover hr {
		width: 100%;
		border: none;
		border-top: 1px solid var(--border-strong);
		margin: 0.1rem 0;
	}
</style>
