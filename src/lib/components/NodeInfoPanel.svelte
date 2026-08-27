<script lang="ts">
	import { tick } from 'svelte';
	import { fly } from 'svelte/transition';
	import type { GraphNode } from '$lib/types';

	export let node: GraphNode | null = null;
	export let outgoing: GraphNode[] = [];
	export let incoming: GraphNode[] = [];
	export let onNavigate: (id: string) => void = () => {};
	export let onClose: () => void = () => {};
	// Clicking a tag chip filters the graph to that tag — wired up by the
	// parent page, which already owns the filter-query state.
	export let onTagClick: (tag: string) => void = () => {};
	// Rebuilds the graph to show only this node + its direct neighbors —
	// a structural change (fewer nodes actually rendered), distinct from
	// the dim-based search/tag filters which keep the whole graph in place.
	export let onToggleLocalView: (id: string) => void = () => {};
	export let isLocalViewRoot = false;

	let closeBtn: HTMLButtonElement;
	let lastFocusedId: string | null = null;

	// Content preview is fetched on demand (not included in /api/graph, to
	// keep that endpoint cheap regardless of how much text is in each
	// note) — only when the panel actually opens for a given node.
	let preview: string | null = null;
	let previewLoading = false;
	let previewError = false;
	let lastPreviewedId: string | null = null;
	let previewRequestId = 0;

	// Respect prefers-reduced-motion for the slide-in transition. Guarded
	// for SSR, where `window` doesn't exist.
	const prefersReducedMotion =
		typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	const flyParams = prefersReducedMotion ? { duration: 0 } : { x: 24, duration: 180 };

	// Move focus into the panel when a *new* node is selected, so keyboard
	// and screen-reader users land directly on its content instead of
	// having to tab hunt for it. Guarded by lastFocusedId so a live data
	// refresh that produces a new `node` object for the *same* id (e.g.
	// after a socket-triggered graph reload) doesn't yank focus away from
	// whatever the user is doing.
	$: if (node && node.id !== lastFocusedId) {
		lastFocusedId = node.id;
		tick().then(() => closeBtn?.focus());
	} else if (!node) {
		lastFocusedId = null;
	}

	// Fetch the preview whenever a genuinely *new* node is selected — same
	// "only on id change" guard as the focus effect above, so a live data
	// refresh producing a new object for the same id doesn't re-fetch.
	// Ghost nodes (ghost = unresolved link, no real file) skip the fetch
	// entirely since there's nothing to read.
	$: if (node && node.id !== lastPreviewedId) {
		lastPreviewedId = node.id;
		if (node.exists === false || !node.path) {
			preview = null;
			previewLoading = false;
			previewError = false;
		} else {
			loadPreview(node.path);
		}
	} else if (!node) {
		lastPreviewedId = null;
	}

	async function loadPreview(nodePath: string) {
		const thisRequest = ++previewRequestId;
		preview = null;
		previewError = false;
		previewLoading = true;
		try {
			const res = await fetch(`/api/node-preview?path=${encodeURIComponent(nodePath)}`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const data = await res.json();
			if (thisRequest === previewRequestId) preview = data.preview;
		} catch {
			if (thisRequest === previewRequestId) previewError = true;
		} finally {
			if (thisRequest === previewRequestId) previewLoading = false;
		}
	}
</script>

{#if node}
	<aside class="panel" aria-label="문서 정보" transition:fly={flyParams}>
		<div class="panel-header">
			<div>
				<h2>{node.label}</h2>
				{#if node.exists === false}
					<span class="ghost-badge">아직 작성되지 않은 문서</span>
				{:else}
					<span class="path">{node.path}</span>
				{/if}
			</div>
			<button type="button" class="close" bind:this={closeBtn} on:click={onClose} aria-label="정보 패널 닫기">×</button>
		</div>

		{#if node.tags.length}
			<div class="tags">
				{#each node.tags as tag (tag)}
					<button type="button" class="tag" on:click={() => onTagClick(tag)}>#{tag}</button>
				{/each}
			</div>
		{/if}

		{#if node.exists !== false}
			<div class="preview">
				{#if previewLoading}
					<span class="preview-status">미리보기 불러오는 중…</span>
				{:else if previewError}
					<span class="preview-status">미리보기를 불러올 수 없습니다.</span>
				{:else if preview}
					<p>{preview}</p>
				{/if}
			</div>
		{/if}

		<div class="stat-row">
			<span>연결 {node.linkCount}개</span>
			<span>·</span>
			<span>내부 링크 {outgoing.length}개</span>
			<span>·</span>
			<span>백링크 {incoming.length}개</span>
		</div>

		<button
			type="button"
			class="local-view-btn"
			class:active={isLocalViewRoot}
			on:click={() => onToggleLocalView(node!.id)}
		>
			{isLocalViewRoot ? '↩ 전체 그래프로 돌아가기' : '⊕ 이 노드 기준으로 그래프 보기'}
		</button>

		<section>
			<h3>이 문서가 링크하는 문서</h3>
			{#if outgoing.length}
				<ul class="link-list">
					{#each outgoing as target (target.id)}
						<li>
							<button type="button" class="link-item" on:click={() => onNavigate(target.id)}>
								{#if target.exists === false}
									<span class="dot ghost"></span>
								{:else}
									<span class="dot"></span>
								{/if}
								{target.label}
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="empty">링크하는 문서가 없습니다.</p>
			{/if}
		</section>

		<section>
			<h3>이 문서를 링크하는 문서 (백링크)</h3>
			{#if incoming.length}
				<ul class="link-list">
					{#each incoming as source (source.id)}
						<li>
							<button type="button" class="link-item" on:click={() => onNavigate(source.id)}>
								<span class="dot"></span>
								{source.label}
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="empty">이 문서를 링크하는 문서가 없습니다.</p>
			{/if}
		</section>
	</aside>
{/if}

<style>
	.panel {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		width: 300px;
		max-width: 85vw;
		background: var(--panel-bg);
		border-left: 1px solid var(--border-strong);
		padding: 1.1rem 1.1rem 1.5rem;
		overflow-y: auto;
		box-shadow: -12px 0 30px rgba(0, 0, 0, 0.35);
		font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
		color: var(--text);
		box-sizing: border-box;
		scrollbar-width: thin;
		scrollbar-color: var(--scrollbar-thumb) transparent;
	}

	.panel::-webkit-scrollbar {
		width: 8px;
	}

	.panel::-webkit-scrollbar-thumb {
		background: var(--scrollbar-thumb);
		border-radius: 8px;
	}

	.panel::-webkit-scrollbar-thumb:hover {
		background: var(--scrollbar-thumb-hover);
	}

	.panel-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.5rem;
	}

	h2 {
		font-size: 1rem;
		font-weight: 700;
		margin: 0 0 0.25rem;
		word-break: break-word;
	}

	.path {
		font-size: 0.72rem;
		color: var(--text-secondary);
		font-family: ui-monospace, monospace;
	}

	.ghost-badge {
		display: inline-block;
		font-size: 0.68rem;
		color: var(--highlight);
		background: var(--highlight-bg);
		padding: 0.1rem 0.4rem;
		border-radius: 4px;
	}

	.close {
		background: none;
		border: none;
		color: var(--text-secondary);
		font-size: 1.3rem;
		line-height: 1;
		cursor: pointer;
		padding: 0.1rem 0.3rem;
		border-radius: 4px;
		flex-shrink: 0;
		transition: color 0.15s ease, background-color 0.15s ease;
	}

	.close:hover {
		color: var(--text);
		background: var(--hover-bg);
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-top: 0.75rem;
	}

	.preview {
		margin-top: 0.85rem;
		padding: 0.7rem 0.8rem;
		border-radius: 8px;
		background: var(--input-bg);
		border: 1px solid var(--border);
	}

	.preview p {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.55;
		color: var(--text);
	}

	.preview-status {
		font-size: 0.78rem;
		color: var(--text-secondary);
	}

	.tag {
		font-size: 0.72rem;
		font-family: inherit;
		color: var(--tag-color);
		background: var(--tag-bg);
		border: none;
		padding: 0.15rem 0.45rem;
		border-radius: 4px;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.tag:hover {
		background: var(--tag-bg-hover);
	}

	.stat-row {
		display: flex;
		gap: 0.4rem;
		margin-top: 0.9rem;
		font-size: 0.72rem;
		color: var(--text-secondary);
	}

	.local-view-btn {
		width: 100%;
		margin-top: 0.75rem;
		padding: 0.5rem 0.6rem;
		border-radius: 7px;
		border: 1px solid var(--border-strong);
		background: var(--panel-bg);
		color: var(--text-secondary);
		font-size: 0.78rem;
		font-family: inherit;
		cursor: pointer;
		text-align: center;
		transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
	}

	.local-view-btn:hover {
		border-color: var(--node-color);
		color: var(--node-color);
	}

	.local-view-btn.active {
		background: var(--highlight-bg);
		border-color: var(--highlight);
		color: var(--highlight);
	}

	section {
		margin-top: 1.3rem;
	}

	h3 {
		font-size: 0.72rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--text-secondary);
		margin: 0 0 0.5rem;
	}

	.empty {
		font-size: 0.8rem;
		color: var(--text-secondary);
		margin: 0;
	}

	.link-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.link-item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		text-align: left;
		background: none;
		border: none;
		color: var(--text);
		font-size: 0.85rem;
		padding: 0.4rem 0.5rem;
		border-radius: 6px;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.link-item:hover {
		background: var(--hover-bg);
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--node-color);
		flex-shrink: 0;
	}

	.dot.ghost {
		background: var(--node-ghost);
	}
</style>
