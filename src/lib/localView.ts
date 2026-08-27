import type { GraphNode, GraphLink } from './types';

/**
 * Reduces the full graph to `rootId` plus everything reachable within
 * `depth` hops, plus every link where BOTH endpoints survive that
 * reduction (not just the BFS "tree" edges — two included neighbors that
 * happen to link to each other directly should still show that edge).
 * Used for the "이 노드 기준으로 그래프 보기" local view — a structural
 * rebuild of what's actually rendered, as opposed to the dim-in-place
 * search/tag filters.
 *
 * Pulled out as a standalone pure function (rather than inlined in
 * +page.svelte's reactive blocks) specifically so it's directly unit
 * -testable without needing to inspect GraphView's internals or mock
 * force-graph.
 */
export function computeLocalView(
	rootId: string,
	nodes: GraphNode[],
	links: GraphLink[],
	depth = 1
): { nodes: GraphNode[]; links: GraphLink[] } {
	let frontier = new Set<string>([rootId]);
	const visited = new Set<string>([rootId]);

	for (let hop = 0; hop < depth; hop++) {
		const nextFrontier = new Set<string>();
		for (const link of links) {
			if (frontier.has(link.source) && !visited.has(link.target)) nextFrontier.add(link.target);
			if (frontier.has(link.target) && !visited.has(link.source)) nextFrontier.add(link.source);
		}
		if (nextFrontier.size === 0) break;
		for (const id of nextFrontier) visited.add(id);
		frontier = nextFrontier;
	}

	const subsetNodes = nodes.filter((n) => visited.has(n.id));
	const relevantLinks = links.filter((l) => visited.has(l.source) && visited.has(l.target));
	return { nodes: subsetNodes, links: relevantLinks };
}

export interface VisibilityFilterOptions {
	hideGhosts?: boolean;
	hideOrphans?: boolean;
}

/**
 * Removes ghost nodes (unresolved links, `exists: false`) and/or orphan
 * nodes (`linkCount === 0`) from what's rendered, plus any link left
 * dangling by that removal. This is the structural opposite of the "~만
 * 보기" filters, which dim everything else instead of removing it — kept
 * as a separate pure function for the same reason as computeLocalView:
 * directly unit-testable without needing to inspect GraphView or mock
 * force-graph.
 */
export function applyVisibilityFilters(
	nodes: GraphNode[],
	links: GraphLink[],
	options: VisibilityFilterOptions
): { nodes: GraphNode[]; links: GraphLink[] } {
	const filteredNodes = nodes.filter((n) => {
		if (options.hideGhosts && n.exists === false) return false;
		if (options.hideOrphans && n.linkCount === 0) return false;
		return true;
	});
	const nodeIds = new Set(filteredNodes.map((n) => n.id));
	const filteredLinks = links.filter((l) => nodeIds.has(l.source) && nodeIds.has(l.target));
	return { nodes: filteredNodes, links: filteredLinks };
}
