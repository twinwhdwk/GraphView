<script lang="ts">
	import { GROUP_COLOR_PALETTE, type ColorGroup } from '$lib/colorGroups';

	// State lives in the parent (+page.svelte), which also owns URL sync for
	// it — this component is purely presentational, delegating every
	// mutation back up via callback props rather than owning colorGroups
	// itself.
	export let colorGroups: ColorGroup[] = [];
	export let open = false;
	export let onToggleOpen: () => void = () => {};
	export let onAdd: () => void = () => {};
	export let onUpdate: (index: number, patch: Partial<ColorGroup>) => void = () => {};
	export let onRemove: (index: number) => void = () => {};
</script>

<button type="button" class="filter-toggle" class:active={open} on:click={onToggleOpen} aria-expanded={open}>
	색상 그룹{colorGroups.length ? ` (${colorGroups.length})` : ''}
</button>

{#if open}
	<div class="color-groups-popover" role="dialog" aria-label="색상 그룹 설정">
		{#if colorGroups.length === 0}
			<p class="empty-hint">검색어와 색을 짝지어 규칙을 만들면, 일치하는 문서가 그 색으로 표시됩니다.</p>
		{/if}
		{#each colorGroups as group, i (i)}
			<div class="color-group-row">
				<span class="color-swatch" style="background-color: {group.color}"></span>
				<input
					type="text"
					placeholder="검색어 (제목/태그)"
					value={group.query}
					on:input={(e) => onUpdate(i, { query: e.currentTarget.value })}
				/>
				<select value={group.color} on:change={(e) => onUpdate(i, { color: e.currentTarget.value })} aria-label="그룹 색상">
					{#each GROUP_COLOR_PALETTE as paletteColor (paletteColor)}
						<option value={paletteColor}>{paletteColor}</option>
					{/each}
				</select>
				<button type="button" on:click={() => onRemove(i)} aria-label="그룹 삭제">×</button>
			</div>
		{/each}
		<button type="button" class="add-group-btn" on:click={onAdd}>+ 그룹 추가</button>
	</div>
{/if}

<style>
	/* Duplicated from +page.svelte's header button styling — Svelte scopes
	   CSS per component, so this small shared rule can't just be inherited
	   across the split. Keep the two in sync if the "filter chip" look
	   changes. */
	.filter-toggle {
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

	.filter-toggle:hover {
		border-color: var(--border-stronger);
		color: var(--text);
	}

	.filter-toggle.active {
		background: var(--tag-bg);
		border-color: var(--node-color);
		color: var(--node-color);
	}

	.color-groups-popover {
		width: 100%;
		margin-top: 0.5rem;
		padding: 0.75rem;
		border-radius: 8px;
		background: var(--panel-bg);
		border: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.empty-hint {
		font-size: 0.75rem;
		color: var(--text-secondary);
		margin: 0 0 0.25rem;
	}

	.color-group-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}

	.color-swatch {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		flex-shrink: 0;
	}

	.color-group-row input[type='text'] {
		flex: 1;
		min-width: 0;
		padding: 0.35rem 0.5rem;
		border-radius: 5px;
		border: 1px solid var(--border-strong);
		background: var(--input-bg);
		color: var(--text);
		font-size: 0.78rem;
	}

	.color-group-row select {
		padding: 0.3rem;
		border-radius: 5px;
		border: 1px solid var(--border-strong);
		background: var(--input-bg);
		color: var(--text);
		font-size: 0.72rem;
	}

	.color-group-row button {
		background: none;
		border: none;
		color: var(--text-secondary);
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
		padding: 0.1rem 0.35rem;
		border-radius: 4px;
	}

	.color-group-row button:hover {
		color: var(--text);
		background: var(--hover-bg);
	}

	.add-group-btn {
		align-self: flex-start;
		font-size: 0.75rem;
		padding: 0.35rem 0.6rem;
		border-radius: 6px;
		border: 1px dashed var(--border-stronger);
		background: none;
		color: var(--text-secondary);
		cursor: pointer;
	}

	.add-group-btn:hover {
		border-color: var(--node-color);
		color: var(--node-color);
	}
</style>
