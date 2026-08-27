import type { GraphNode } from './types';

export interface ColorGroup {
	query: string;
	color: string;
}

// A handful of distinct, WCAG-checked colors (≥6.5:1 against the #14161c
// canvas background) that don't collide with the graph's existing semantic
// colors (teal = real node, amber = selected, blue = hover).
export const GROUP_COLOR_PALETTE = ['#f2789a', '#c792ea', '#ff9e64', '#9ece6a', '#ff6b6b'] as const;

/**
 * Returns the color of the first group whose query matches this node
 * (same substring-on-label-or-tags matching as the live search filter),
 * or null if no group matches. Groups are checked in order, so earlier
 * groups take priority when a node matches more than one.
 */
export function matchColorGroup(node: GraphNode, groups: ColorGroup[]): string | null {
	for (const group of groups) {
		const q = group.query.trim().toLowerCase();
		if (!q) continue;
		if (node.label.toLowerCase().includes(q) || node.tags.some((t) => t.toLowerCase().includes(q))) {
			return group.color;
		}
	}
	return null;
}
