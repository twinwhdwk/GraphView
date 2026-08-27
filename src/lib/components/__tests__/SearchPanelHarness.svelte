<script lang="ts">
	import SearchPanel from '../SearchPanel.svelte';
	export let onQuery: (q: string) => void = () => {};
	export let onSelect: (r: unknown) => void = () => {};
	let panelRef: SearchPanel;
</script>

<SearchPanel
	bind:this={panelRef}
	on:query={(e) => onQuery(e.detail)}
	on:select={(e) => onSelect(e.detail)}
/>
<button type="button" on:click={() => panelRef.clear()}>clear (test only)</button>
