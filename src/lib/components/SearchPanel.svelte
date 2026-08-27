<script lang="ts">
	import { createEventDispatcher } from 'svelte';
	import type { SearchResult } from '$lib/types';

	export let placeholder = '위키, 소스, 원본 문서 검색… ( / 로 포커스)';

	const dispatch = createEventDispatcher<{
		select: SearchResult;
		// Fired on every keystroke (no debounce) so the parent can filter the
		// graph live as-you-type. Separate from the debounced full-text
		// dropdown search below, which hits the server.
		query: string;
	}>();

	const SOURCE_LABEL: Record<SearchResult['source'], string> = {
		wiki: 'WIKI',
		source: 'SOURCE',
		raw: 'RAW'
	};

	let inputEl: HTMLInputElement;
	// Generated once per component instance rather than hardcoded, so
	// aria-controls/id stay correctly paired if this component is ever
	// rendered more than once on the same page — a hardcoded id would
	// collide (invalid HTML, and screen readers would associate the input
	// with whichever element happened to have that id last).
	const resultsListId = `search-results-${crypto.randomUUID()}`;
	let query = '';
	let results: SearchResult[] = [];
	let loading = false;
	let activeIndex = -1;
	let debounceTimer: ReturnType<typeof setTimeout>;
	let requestId = 0;

	// Called by the parent (e.g. on a "/" keyboard shortcut) to jump focus
	// into this box without the user having to click it first.
	export function focusInput() {
		inputEl?.focus();
	}

	export function clear() {
		query = '';
		results = [];
		dispatch('query', '');
	}

	// Called by the parent (e.g. clicking a tag chip in NodeInfoPanel) to set
	// the search text programmatically, driving the live graph filter the
	// same way typing does — without needing the user to type it themselves.
	export function setQuery(text: string) {
		query = text;
		onInput();
	}

	function onInput() {
		dispatch('query', query);

		clearTimeout(debounceTimer);
		if (!query.trim()) {
			results = [];
			return;
		}
		debounceTimer = setTimeout(runSearch, 180);
	}

	async function runSearch() {
		const thisRequest = ++requestId;
		loading = true;
		activeIndex = -1;
		try {
			const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const data = await res.json();
			if (thisRequest === requestId) results = Array.isArray(data.results) ? data.results : [];
		} catch {
			if (thisRequest === requestId) results = [];
		} finally {
			if (thisRequest === requestId) loading = false;
		}
	}

	function select(result: SearchResult) {
		dispatch('select', result);
		results = [];
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			if (results.length) {
				results = [];
			} else {
				clear();
				inputEl?.blur();
			}
			return;
		}
		if (!results.length) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			activeIndex = (activeIndex + 1) % results.length;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			activeIndex = (activeIndex - 1 + results.length) % results.length;
		} else if (e.key === 'Enter' && activeIndex >= 0) {
			select(results[activeIndex]);
		}
	}
</script>

<div class="search">
	<div class="input-row">
		<input
			type="text"
			bind:this={inputEl}
			bind:value={query}
			on:input={onInput}
			on:keydown={onKeydown}
			{placeholder}
			aria-label="문서 검색"
			role="combobox"
			aria-autocomplete="list"
			aria-controls={resultsListId}
			aria-expanded={results.length > 0}
		/>
		{#if query}
			<button type="button" class="clear-btn" on:click={clear} aria-label="검색어 지우기">×</button>
		{/if}
	</div>

	{#if loading}
		<div class="status">검색 중…</div>
	{/if}

	{#if results.length}
		<ul class="results" id={resultsListId} role="listbox">
			{#each results as result, i (result.id)}
				<li>
					<button
						type="button"
						class="result"
						class:active={i === activeIndex}
						class:muted={result.source === 'raw'}
						on:click={() => select(result)}
					>
						<span class="badge badge-{result.source}">{SOURCE_LABEL[result.source]}</span>
						<span class="title">{result.title}</span>
						<span class="snippet">{result.snippet}</span>
					</button>
				</li>
			{/each}
		</ul>
	{:else if query && !loading}
		<div class="status">일치하는 문서가 없습니다.</div>
	{/if}
</div>

<style>
	.search {
		position: relative;
		width: 100%;
		max-width: 420px;
		font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
	}

	input {
		width: 100%;
		padding: 0.65rem 2.1rem 0.65rem 0.9rem;
		border-radius: 8px;
		border: 1px solid var(--border-strong);
		background: var(--panel-bg);
		color: var(--text);
		font-size: 0.9rem;
		outline: none;
		box-sizing: border-box;
		transition: border-color 0.15s ease;
	}

	input:focus {
		border-color: var(--node-color);
	}

	.input-row {
		position: relative;
	}

	.clear-btn {
		position: absolute;
		right: 0.4rem;
		top: 50%;
		transform: translateY(-50%);
		background: none;
		border: none;
		color: var(--text-secondary);
		font-size: 1.05rem;
		line-height: 1;
		cursor: pointer;
		padding: 0.2rem 0.4rem;
		border-radius: 4px;
		transition: color 0.15s ease, background-color 0.15s ease;
	}

	.clear-btn:hover {
		color: var(--text);
		background: var(--hover-bg);
	}

	.status {
		position: absolute;
		top: calc(100% + 0.35rem);
		font-size: 0.75rem;
		color: var(--text-tertiary);
	}

	.results {
		position: absolute;
		top: calc(100% + 0.4rem);
		left: 0;
		right: 0;
		max-height: 360px;
		overflow-y: auto;
		background: var(--panel-bg);
		border: 1px solid var(--border-strong);
		border-radius: 10px;
		padding: 0.3rem;
		margin: 0;
		z-index: 20;
		list-style: none;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.35);
		scrollbar-width: thin;
		scrollbar-color: var(--scrollbar-thumb) transparent;
	}

	.results::-webkit-scrollbar {
		width: 8px;
	}

	.results::-webkit-scrollbar-thumb {
		background: var(--scrollbar-thumb);
		border-radius: 8px;
	}

	.result {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.15rem 0.5rem;
		width: 100%;
		text-align: left;
		padding: 0.5rem 0.6rem;
		border-radius: 7px;
		background: none;
		border: none;
		cursor: pointer;
		color: var(--text);
		transition: background-color 0.15s ease;
	}

	.result:hover,
	.result.active {
		background: var(--hover-bg);
	}

	.result.muted {
		opacity: 0.7;
	}

	.badge {
		font-size: 0.66rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		padding: 0.1rem 0.4rem;
		border-radius: 4px;
		align-self: start;
	}

	.badge-wiki {
		background: var(--badge-wiki-bg);
		color: var(--node-color);
	}

	.badge-source {
		background: var(--badge-source-bg);
		color: var(--hover-color);
	}

	.badge-raw {
		background: var(--badge-raw-bg);
		color: var(--text-secondary);
	}

	.title {
		font-weight: 600;
		font-size: 0.85rem;
		grid-column: 2;
	}

	.snippet {
		grid-column: 2;
		font-size: 0.75rem;
		color: var(--text-secondary);
		line-height: 1.4;
	}
</style>
