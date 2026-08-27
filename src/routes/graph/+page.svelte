<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import GraphView from '$lib/components/GraphView.svelte';
	import SearchPanel from '$lib/components/SearchPanel.svelte';
	import NodeInfoPanel from '$lib/components/NodeInfoPanel.svelte';
	import ColorGroupsPanel from '$lib/components/ColorGroupsPanel.svelte';
	import { connectGraphSocket, type SocketStatus } from '$lib/graphSocket';
	import { computeLocalView, applyVisibilityFilters } from '$lib/localView';
	import { GROUP_COLOR_PALETTE, type ColorGroup } from '$lib/colorGroups';
	import { resolvedTheme, cycleThemePreference, themePreference } from '$lib/theme';
	import type { GraphNode, GraphLink, SearchResult } from '$lib/types';

	let nodes: GraphNode[] = [];
	let links: GraphLink[] = [];
	let highlightIds = new Set<string>();
	let focusId: string | null = null;
	let loadError = '';
	let status: SocketStatus = 'connecting';
	// true until the first /api/graph response comes back (success or
	// failure) — distinguishes "still loading" from "loaded, and it's
	// genuinely empty", which used to show the same misleading "no notes
	// yet" message while the initial fetch was still in flight.
	let initialLoad = true;

	// Live, un-debounced text from the search box — drives graph dimming
	// as-you-type, separate from the debounced full-text dropdown search.
	let filterQuery = '';
	// Structural filters (orphan/ghost) are mutually exclusive with the text
	// filter — picking one clears the other, so there's only ever one
	// "reason" the graph is dimmed at a time, kept simple to reason about.
	let specialFilter: 'orphan' | 'ghost' | null = null;

	// Rebuilds the graph to show only this node + its direct neighbors —
	// a STRUCTURAL change (force-graph actually re-lays-out a smaller node
	// set), unlike the filters above which just dim nodes in place within
	// the full graph. Deliberately a separate action/button rather than
	// folded into node selection, since it's a bigger step than "look at
	// this node" — you're leaving the view you had before, not just
	// highlighting within it.
	let localViewRootId: string | null = null;
	// How many hops out from the root to include — mirrors Obsidian's local
	// graph depth slider. Persists across switching to a different root
	// (matching Obsidian's behavior: it's a view setting, not per-note).
	let localViewDepth = 1;
	const MAX_LOCAL_VIEW_DEPTH = 5;
	$: localViewRootLabel = localViewRootId ? (nodes.find((n) => n.id === localViewRootId)?.label ?? null) : null;

	// "Hide" toggles — the structural opposite of the "~만 보기" filters
	// below: those DIM everything except the match (Obsidian calls this
	// searching/filtering), these actually REMOVE nodes from what's
	// rendered (Obsidian's "Existing files only" / "Orphans" toggles,
	// which default to showing ghosts/orphans and let you hide them).
	let hideGhosts = false;
	let hideOrphans = false;

	$: baseNodes = localViewRootId ? computeLocalView(localViewRootId, nodes, links, localViewDepth).nodes : nodes;
	$: baseLinks = localViewRootId ? computeLocalView(localViewRootId, nodes, links, localViewDepth).links : links;

	$: visibilityFiltered = applyVisibilityFilters(baseNodes, baseLinks, { hideGhosts, hideOrphans });
	$: displayNodes = visibilityFiltered.nodes;
	$: displayLinks = visibilityFiltered.links;

	// Search-based color groups (Obsidian's "Groups" feature): each rule
	// pairs a query (same label/tag substring matching as the live filter)
	// with a color; nodes matching a group's query render in that color
	// instead of the default. Managed here rather than inside GraphView so
	// it lives alongside the rest of the filter/view state and can be URL
	// -synced the same way.
	let colorGroups: ColorGroup[] = [];
	let colorGroupsOpen = false;

	function addColorGroup() {
		const usedColors = new Set(colorGroups.map((g) => g.color));
		const nextColor = GROUP_COLOR_PALETTE.find((c) => !usedColors.has(c)) ?? GROUP_COLOR_PALETTE[0];
		colorGroups = [...colorGroups, { query: '', color: nextColor }];
	}

	function updateColorGroup(index: number, patch: Partial<ColorGroup>) {
		colorGroups = colorGroups.map((g, i) => (i === index ? { ...g, ...patch } : g));
	}

	function removeColorGroup(index: number) {
		colorGroups = colorGroups.filter((_, i) => i !== index);
	}

	let refreshTimer: ReturnType<typeof setTimeout>;
	let disconnectSocket: () => void = () => {};
	let searchPanel: SearchPanel;
	let graphView: GraphView;

	// Guards against writing to the URL while we're still restoring state
	// FROM the URL on first load — without this, restoring `?node=x` would
	// immediately trigger the sync effect and rewrite the URL right back
	// (harmlessly, but pointlessly, and it complicates first-paint timing).
	let urlSyncReady = false;

	const STATUS_LABEL: Record<SocketStatus, string> = {
		connecting: '연결 중…',
		connected: '실시간 연결됨',
		disconnected: '재연결 대기 중'
	};

	// null = no filter active (show everything at full opacity).
	$: matchedIds = (() => {
		if (specialFilter === 'orphan') {
			const set = new Set<string>();
			for (const n of nodes) if (n.linkCount === 0) set.add(n.id);
			return set;
		}
		if (specialFilter === 'ghost') {
			const set = new Set<string>();
			for (const n of nodes) if (n.exists === false) set.add(n.id);
			return set;
		}
		const q = filterQuery.trim().toLowerCase();
		if (!q) return null;
		const set = new Set<string>();
		for (const n of nodes) {
			if (n.label.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q))) {
				set.add(n.id);
			}
		}
		return set;
	})();

	$: selectedNode = focusId ? (nodes.find((n) => n.id === focusId) ?? null) : null;
	$: outgoing = selectedNode
		? links
				.filter((l) => l.source === selectedNode!.id)
				.map((l) => nodes.find((n) => n.id === l.target))
				.filter((n): n is GraphNode => Boolean(n))
		: [];
	$: incoming = selectedNode
		? links
				.filter((l) => l.target === selectedNode!.id)
				.map((l) => nodes.find((n) => n.id === l.source))
				.filter((n): n is GraphNode => Boolean(n))
		: [];

	// Keep the URL in sync with the current selection/filter so a link to
	// `/graph?node=...&q=...` can be shared and reopens to the same state,
	// and so refreshing the page doesn't silently lose it. replaceState
	// (not pushState) so every keystroke/click doesn't spam browser history.
	$: if (browser && urlSyncReady) {
		const params = new URLSearchParams();
		if (focusId) params.set('node', focusId);
		if (filterQuery) params.set('q', filterQuery);
		if (specialFilter) params.set('filter', specialFilter);
		if (localViewRootId) {
			params.set('local', localViewRootId);
			if (localViewDepth !== 1) params.set('depth', String(localViewDepth));
		}
		if (hideGhosts) params.set('hideGhosts', '1');
		if (hideOrphans) params.set('hideOrphans', '1');
		const validGroups = colorGroups.filter((g) => g.query.trim());
		if (validGroups.length > 0) params.set('groups', JSON.stringify(validGroups));
		const queryString = params.toString();
		const target = queryString ? `?${queryString}` : location.pathname;
		goto(target, { replaceState: true, noScroll: true, keepFocus: true });
	}

	async function loadGraph(forceRefresh = false) {
		try {
			const res = await fetch(`/api/graph${forceRefresh ? '?refresh=1' : ''}`);
			if (!res.ok) throw new Error(`그래프 로드 실패 (${res.status})`);
			const data = await res.json();
			nodes = data.nodes;
			links = data.links;
			loadError = '';

			// Defensive fallback: if localViewRootId points at a node that no
			// longer exists (a stale shared URL, or the file got deleted after
			// the link was shared), computeLocalView would silently produce an
			// empty node list — a blank canvas with a confusing "로컬 뷰: ..."
			// pill is worse than just dropping back to the full graph. Checked
			// here (once per load/refresh) rather than as a reactive
			// statement, since a $: block that both reads and writes
			// localViewRootId (via displayNodes depending on it) is a
			// self-referential cycle Svelte's compiler rightly rejects.
			if (localViewRootId && !nodes.some((n) => n.id === localViewRootId)) {
				localViewRootId = null;
			}
		} catch (e) {
			loadError = e instanceof Error ? e.message : '알 수 없는 오류';
		} finally {
			initialLoad = false;
		}
	}

	// Coalesce bursts of file-save events (e.g. an editor writing several
	// files at once) into a single refetch instead of one per event.
	function scheduleRefresh() {
		clearTimeout(refreshTimer);
		refreshTimer = setTimeout(() => loadGraph(true), 400);
	}

	function onSearchQuery(e: CustomEvent<string>) {
		filterQuery = e.detail;
		if (filterQuery) specialFilter = null;
	}

	function onSearchSelect(e: CustomEvent<SearchResult>) {
		const result = e.detail;
		// Both wikiGraph.ts (node.path) and searchIndex.ts (result.path) walk
		// the same files with fast-glob and normalize backslashes the same
		// way, so for a wiki-sourced result this is always an exact match —
		// no need to separately recompute a slug here too. (An earlier
		// version also tried matching a client-computed slug against
		// node.id, but that recomputation didn't apply the same whitespace
		// normalization wikiGraph.ts's slugify() does, so it could
		// silently diverge for filenames with irregular spacing — this
		// path-equality check was already covering those cases correctly,
		// making the slug attempt redundant as well as buggy.)
		const match = nodes.find((n) => n.path === result.path);

		if (match) {
			selectNode(match.id);
		} else {
			// source/raw results aren't wiki graph nodes at all — nothing to
			// select, just clear whatever was selected before.
			highlightIds = new Set();
			focusId = null;
		}
	}

	function selectNode(id: string) {
		highlightIds = new Set([id]);
		focusId = id;
	}

	function closePanel() {
		highlightIds = new Set();
		focusId = null;
	}

	function onTagClick(tag: string) {
		specialFilter = null;
		searchPanel?.setQuery(tag);
	}

	function toggleSpecialFilter(kind: 'orphan' | 'ghost') {
		specialFilter = specialFilter === kind ? null : kind;
		if (specialFilter) searchPanel?.clear();
		// Mutually exclusive with the opposite-direction "hide" toggle for
		// the same underlying concept — showing only ghosts while also
		// hiding ghosts is a contradiction.
		if (specialFilter === 'ghost') hideGhosts = false;
		if (specialFilter === 'orphan') hideOrphans = false;
	}

	function toggleHideGhosts() {
		hideGhosts = !hideGhosts;
		if (hideGhosts && specialFilter === 'ghost') specialFilter = null;
	}

	function toggleHideOrphans() {
		hideOrphans = !hideOrphans;
		if (hideOrphans && specialFilter === 'orphan') specialFilter = null;
	}

	function changeLocalViewDepth(delta: number) {
		localViewDepth = Math.max(1, Math.min(MAX_LOCAL_VIEW_DEPTH, localViewDepth + delta));
	}

	function toggleLocalView(id: string) {
		if (localViewRootId === id) {
			localViewRootId = null;
			return;
		}
		localViewRootId = id;
		// Entering a local view is a deliberate step away from whatever
		// filter you had going — starting fresh, not stacking modes.
		specialFilter = null;
		searchPanel?.clear();
	}

	function exitLocalView() {
		localViewRootId = null;
	}

	function onGlobalKeydown(e: KeyboardEvent) {
		const target = e.target as HTMLElement | null;
		const isTyping = target && ['INPUT', 'TEXTAREA'].includes(target.tagName);

		if (e.key === '/' && !isTyping) {
			e.preventDefault();
			searchPanel?.focusInput();
		} else if (e.key === 'Escape' && !isTyping) {
			// Escape from anywhere on the page (not just while focused in the
			// search box) closes the info panel and clears an active filter —
			// otherwise there was no way to clear a filter once you'd clicked
			// away from the search box to explore the graph.
			if (focusId) closePanel();
			if (filterQuery) searchPanel?.clear();
			if (specialFilter) specialFilter = null;
		} else if (!isTyping && (e.key === '+' || e.key === '=')) {
			// Matches Obsidian's documented graph-view shortcuts: +/- to zoom,
			// arrow keys to pan, Shift to move faster. '=' is included since
			// it's the unshifted key that produces '+' on most keyboards.
			e.preventDefault();
			graphView?.zoomIn();
		} else if (!isTyping && e.key === '-') {
			e.preventDefault();
			graphView?.zoomOut();
		} else if (!isTyping && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
			e.preventDefault();
			const step = e.shiftKey ? 120 : 40;
			const deltas: Record<string, [number, number]> = {
				ArrowUp: [0, -step],
				ArrowDown: [0, step],
				ArrowLeft: [-step, 0],
				ArrowRight: [step, 0]
			};
			const [dx, dy] = deltas[e.key];
			graphView?.panBy(dx, dy);
		}
	}

	onMount(() => {
		// Restore state from the URL (shared link, or a reload) before
		// turning on the sync-back-to-URL effect above.
		const params = $page.url.searchParams;
		const nodeParam = params.get('node');
		const qParam = params.get('q');
		const filterParam = params.get('filter');
		const localParam = params.get('local');
		const depthParam = params.get('depth');
		if (nodeParam) selectNode(nodeParam);
		if (localParam) localViewRootId = localParam;
		if (depthParam) {
			const parsedDepth = Number.parseInt(depthParam, 10);
			if (Number.isFinite(parsedDepth) && parsedDepth >= 1 && parsedDepth <= MAX_LOCAL_VIEW_DEPTH) {
				localViewDepth = parsedDepth;
			}
		}
		if (params.get('hideGhosts') === '1') hideGhosts = true;
		if (params.get('hideOrphans') === '1') hideOrphans = true;
		const groupsParam = params.get('groups');
		if (groupsParam) {
			try {
				const parsed: unknown = JSON.parse(groupsParam);
				if (Array.isArray(parsed)) {
					colorGroups = parsed
						.filter((g): g is ColorGroup => Boolean(g) && typeof g.query === 'string' && typeof g.color === 'string')
						// A hand-edited URL could set `color` to any string at
						// all. Canvas silently ignores an invalid fillStyle and
						// Svelte's own escaping keeps this from being an
						// injection vector, so the actual risk is low — but a
						// palette-less color would render as an inexplicable
						// "why is this the wrong color" for the person who
						// opened the link, with no indication anything was off.
						// Falling back to the first palette color keeps every
						// restored group visually consistent with what the UI
						// can actually produce on its own.
						.map((g) => (GROUP_COLOR_PALETTE.includes(g.color as (typeof GROUP_COLOR_PALETTE)[number]) ? g : { ...g, color: GROUP_COLOR_PALETTE[0] }));
				}
			} catch {
				// malformed groups param (hand-edited URL, etc.) — ignore
				// rather than crash the page over it.
			}
		}
		if (qParam) {
			filterQuery = qParam;
			searchPanel?.setQuery(qParam);
		} else if (filterParam === 'orphan' || filterParam === 'ghost') {
			specialFilter = filterParam;
		}
		urlSyncReady = true;

		loadGraph();
		disconnectSocket = connectGraphSocket({
			onMessage: () => scheduleRefresh(),
			onStatus: (s) => (status = s)
		});
		window.addEventListener('keydown', onGlobalKeydown);
	});

	onDestroy(() => {
		clearTimeout(refreshTimer);
		disconnectSocket();
		if (typeof window !== 'undefined') window.removeEventListener('keydown', onGlobalKeydown);
	});
</script>

<div class="page" data-theme={$resolvedTheme}>
	<header>
		<div class="title-group">
			<h1>Knowledge Graph</h1>
			<span class="status" class:live={status === 'connected'} class:down={status === 'disconnected'}>
				<span class="dot"></span>
				{STATUS_LABEL[status]}
			</span>
			{#if nodes.length}
				<span class="stats">
					{nodes.length}개 문서 · {links.length}개 링크
					{#if matchedIds}· {matchedIds.size}개 일치{/if}
				</span>
				<div class="filter-toggles">
					<button
						type="button"
						class="filter-toggle"
						class:active={specialFilter === 'orphan'}
						on:click={() => toggleSpecialFilter('orphan')}
					>
						고립 노드만
					</button>
					<button
						type="button"
						class="filter-toggle"
						class:active={specialFilter === 'ghost'}
						on:click={() => toggleSpecialFilter('ghost')}
					>
						미작성 문서만
					</button>
					<button
						type="button"
						class="filter-toggle"
						class:active={hideOrphans}
						on:click={toggleHideOrphans}
					>
						고립 노드 숨기기
					</button>
					<button
						type="button"
						class="filter-toggle"
						class:active={hideGhosts}
						on:click={toggleHideGhosts}
					>
						미작성 문서 숨기기
					</button>
					<ColorGroupsPanel
						{colorGroups}
						open={colorGroupsOpen}
						onToggleOpen={() => (colorGroupsOpen = !colorGroupsOpen)}
						onAdd={addColorGroup}
						onUpdate={updateColorGroup}
						onRemove={removeColorGroup}
					/>
				</div>
				{#if localViewRootId}
					<div class="local-view-pill">
						<span>로컬 뷰: {localViewRootLabel ?? localViewRootId}</span>
						<div class="depth-stepper">
							<button
								type="button"
								on:click={() => changeLocalViewDepth(-1)}
								disabled={localViewDepth <= 1}
								aria-label="깊이 줄이기"
							>
								−
							</button>
							<span>깊이 {localViewDepth}</span>
							<button
								type="button"
								on:click={() => changeLocalViewDepth(1)}
								disabled={localViewDepth >= MAX_LOCAL_VIEW_DEPTH}
								aria-label="깊이 늘리기"
							>
								+
							</button>
						</div>
						<button type="button" on:click={exitLocalView}>전체 그래프로 돌아가기</button>
					</div>
				{/if}
			{/if}
		</div>
		<SearchPanel bind:this={searchPanel} on:select={onSearchSelect} on:query={onSearchQuery} />
		<button
			type="button"
			class="theme-toggle"
			on:click={cycleThemePreference}
			title="테마: {$themePreference === 'system' ? '시스템 설정' : $themePreference === 'light' ? '라이트' : '다크'} (클릭해서 전환)"
		>
			{#if $themePreference === 'system'}
				🖥️ 시스템
			{:else if $themePreference === 'light'}
				☀️ 라이트
			{:else}
				🌙 다크
			{/if}
		</button>
	</header>

	<main>
		{#if initialLoad}
			<div class="empty" role="status" aria-live="polite">
				<span class="spinner" aria-hidden="true"></span>
				<p>그래프를 불러오는 중…</p>
			</div>
		{:else if loadError}
			<p class="error">{loadError}</p>
		{:else if nodes.length === 0}
			<div class="empty">
				<p>아직 wiki 폴더에 문서가 없어요.</p>
				<p class="empty-sub">
					<code>wiki/</code> 폴더에 <code>.md</code> 파일을 추가하면 여기에 그래프가 나타납니다.
				</p>
			</div>
		{:else}
			<GraphView
				bind:this={graphView}
				nodes={displayNodes}
				links={displayLinks}
				{highlightIds}
				{focusId}
				{matchedIds}
				{colorGroups}
				theme={$resolvedTheme}
				onNodeClick={selectNode}
				onBackgroundClick={closePanel}
			/>
			<NodeInfoPanel
				node={selectedNode}
				{outgoing}
				{incoming}
				onNavigate={selectNode}
				onClose={closePanel}
				{onTagClick}
				onToggleLocalView={toggleLocalView}
				isLocalViewRoot={selectedNode !== null && selectedNode.id === localViewRootId}
			/>
		{/if}
	</main>
</div>

<style>
	.page {
		display: flex;
		flex-direction: column;
		height: 100vh;
		background: var(--bg);
		color: var(--text);
		font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;

		/* Dark is the default (matches every color this app shipped with
		   before theming existed) — light values apply only under
		   [data-theme="light"], set by the toggle button below. Scoped to
		   this .page element rather than :root/<html> deliberately: this
		   feature is meant to be dropped into an existing SvelteKit app
		   (see README's integration notes), so it shouldn't reach outside
		   its own subtree to theme anything the host app owns. */
		--bg: #14161c;
		--panel-bg: #1b1e26;
		--canvas-bg: #14161c;
		--input-bg: #14161c;
		--text: #e8eaf0;
		--text-secondary: #9aa0ad;
		--text-tertiary: #7d8494;
		--border: #22252e;
		--border-strong: #2c303a;
		--border-stronger: #3a3f4b;
		--node-color: #5fd0c7;
		--node-ghost: #5f6779;
		--node-dimmed: #454b58;
		--highlight: #f2b544;
		--highlight-bg: rgba(242, 181, 68, 0.12);
		--hover-color: #8b9eff;
		--tag-color: #5fd0c7;
		--tag-bg: rgba(95, 208, 199, 0.12);
		--tag-bg-hover: rgba(95, 208, 199, 0.24);
		--scrollbar-thumb: #2c303a;
		--scrollbar-thumb-hover: #4a5061;
		--hover-bg: #262b36;
		--badge-wiki-bg: rgba(95, 208, 199, 0.18);
		--badge-source-bg: rgba(139, 158, 255, 0.18);
		--badge-raw-bg: rgba(150, 155, 165, 0.18);
	}

	.page[data-theme='light'] {
		--bg: #f7f8fa;
		--panel-bg: #ffffff;
		--canvas-bg: #f7f8fa;
		--input-bg: #f0f1f4;
		--text: #1b1e26;
		--text-secondary: #5a6272;
		--text-tertiary: #6b7280;
		--border: #dfe2e8;
		--border-strong: #c3c8d1;
		--border-stronger: #a8afbc;
		--node-color: #087066;
		--node-ghost: #7d8494;
		--node-dimmed: #c3c8d1;
		--highlight: #a8690a;
		--highlight-bg: rgba(168, 105, 10, 0.12);
		--hover-color: #3f57cf;
		--tag-color: #087066;
		--tag-bg: rgba(8, 112, 102, 0.12);
		--tag-bg-hover: rgba(8, 112, 102, 0.2);
		--scrollbar-thumb: #c3c8d1;
		--scrollbar-thumb-hover: #a8afbc;
		--hover-bg: #eef0f3;
		--badge-wiki-bg: rgba(8, 112, 102, 0.16);
		--badge-source-bg: rgba(63, 87, 207, 0.16);
		--badge-raw-bg: rgba(90, 98, 114, 0.16);
	}

	.theme-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.7rem;
		padding: 0.25rem 0.55rem;
		border-radius: 6px;
		border: 1px solid var(--border-strong);
		background: var(--panel-bg);
		color: var(--text-secondary);
		cursor: pointer;
		transition:
			background-color 0.15s ease,
			border-color 0.15s ease,
			color 0.15s ease;
	}

	.theme-toggle:hover {
		border-color: var(--border-stronger);
		color: var(--text);
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 1rem 1.5rem;
		border-bottom: 1px solid var(--border);
		flex-wrap: wrap;
	}

	.title-group {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}

	h1 {
		font-size: 1rem;
		font-weight: 700;
		letter-spacing: 0.02em;
		margin: 0;
		white-space: nowrap;
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.72rem;
		color: var(--text-tertiary);
	}

	.stats {
		font-size: 0.72rem;
		color: var(--text-tertiary);
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--text-tertiary);
	}

	.status.live .dot {
		background: var(--node-color);
		box-shadow: 0 0 0 3px var(--tag-bg);
	}

	.status.live {
		color: var(--node-color);
	}

	.status.down .dot {
		background: var(--highlight);
	}

	.status.down {
		color: var(--highlight);
	}

	.filter-toggles {
		display: flex;
		gap: 0.4rem;
	}

	.filter-toggle {
		font-size: 0.7rem;
		padding: 0.25rem 0.55rem;
		border-radius: 6px;
		border: 1px solid var(--border-strong);
		background: var(--panel-bg);
		color: var(--text-secondary);
		cursor: pointer;
		transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
	}

	.filter-toggle:hover {
		border-color: var(--border-stronger);
		color: var(--text);
	}

	.filter-toggle.active {
		background: var(--tag-bg);
		border-color: var(--node-color);
		color: var(--node-color);
	}

	.local-view-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.72rem;
		padding: 0.25rem 0.3rem 0.25rem 0.6rem;
		border-radius: 6px;
		background: var(--highlight-bg);
		border: 1px solid var(--highlight);
		color: var(--highlight);
	}

	.local-view-pill button {
		font-size: 0.7rem;
		padding: 0.2rem 0.5rem;
		border-radius: 5px;
		border: 1px solid var(--highlight);
		background: none;
		color: var(--highlight);
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.local-view-pill button:hover {
		background: var(--highlight-bg);
	}

	.depth-stepper {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding-left: 0.4rem;
		border-left: 1px solid var(--highlight);
	}

	.depth-stepper span {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.depth-stepper button {
		width: 20px;
		height: 20px;
		padding: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 1;
	}

	.depth-stepper button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	main {
		flex: 1;
		min-height: 0;
		position: relative;
	}

	.error {
		padding: 2rem;
		color: var(--highlight);
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		height: 100%;
		gap: 0.4rem;
		text-align: center;
		color: var(--text-tertiary);
	}

	.empty p {
		margin: 0;
	}

	.spinner {
		width: 22px;
		height: 22px;
		border: 2.5px solid var(--border-strong);
		border-top-color: var(--node-color);
		border-radius: 50%;
		animation: spin 0.7s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation: none;
		}
	}

	.empty-sub {
		font-size: 0.85rem;
	}

	.empty code {
		background: var(--panel-bg);
		padding: 0.1rem 0.4rem;
		border-radius: 4px;
		color: var(--node-color);
	}
</style>
