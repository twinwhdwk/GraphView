import { describe, it, expect } from 'vitest';
import { computeLocalView, applyVisibilityFilters } from '../localView';
import type { GraphNode, GraphLink } from '../types';

const node = (id: string): GraphNode => ({
	id,
	label: id,
	tags: [],
	path: `${id}.md`,
	exists: true,
	linkCount: 0
});

describe('computeLocalView', () => {
	it('includes the root and its direct neighbors, excluding unrelated nodes', () => {
		const nodes = [node('apple'), node('banana'), node('cherry'), node('unrelated')];
		const links: GraphLink[] = [
			{ source: 'apple', target: 'banana' },
			{ source: 'cherry', target: 'apple' }, // incoming link, not just outgoing
			{ source: 'unrelated', target: 'banana' } // two hops away from apple — must be excluded
		];

		const result = computeLocalView('apple', nodes, links);
		const ids = result.nodes.map((n) => n.id).sort();

		expect(ids).toEqual(['apple', 'banana', 'cherry']);
		expect(result.links).toHaveLength(2);
	});

	it('returns just the root node when it has no links', () => {
		const nodes = [node('lonely'), node('other')];
		const links: GraphLink[] = [{ source: 'other', target: 'other' }];

		const result = computeLocalView('lonely', nodes, links);

		expect(result.nodes.map((n) => n.id)).toEqual(['lonely']);
		expect(result.links).toHaveLength(0);
	});

	it('does not duplicate a neighbor reachable via both an outgoing and incoming link', () => {
		const nodes = [node('a'), node('b')];
		const links: GraphLink[] = [
			{ source: 'a', target: 'b' },
			{ source: 'b', target: 'a' }
		];

		const result = computeLocalView('a', nodes, links);

		expect(result.nodes.map((n) => n.id).sort()).toEqual(['a', 'b']);
		expect(result.links).toHaveLength(2); // both links are still real, distinct edges
	});

	it('gracefully returns just the root if that id does not exist in nodes (e.g. stale URL param)', () => {
		const nodes = [node('apple')];
		const links: GraphLink[] = [];

		const result = computeLocalView('nonexistent', nodes, links);

		expect(result.nodes).toHaveLength(0);
		expect(result.links).toHaveLength(0);
	});

	it('depth 2 reaches second-hop neighbors that depth 1 does not', () => {
		const nodes = [node('a'), node('b'), node('c'), node('d')];
		const links: GraphLink[] = [
			{ source: 'a', target: 'b' },
			{ source: 'b', target: 'c' },
			{ source: 'c', target: 'd' }
		];

		const depth1 = computeLocalView('a', nodes, links, 1);
		expect(depth1.nodes.map((n) => n.id).sort()).toEqual(['a', 'b']);

		const depth2 = computeLocalView('a', nodes, links, 2);
		expect(depth2.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c']);

		const depth3 = computeLocalView('a', nodes, links, 3);
		expect(depth3.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c', 'd']);
	});

	it('includes "sibling" edges between two included neighbors, not just BFS tree edges', () => {
		// a -> b, a -> c, and b <-> c directly. At depth 1 from 'a', both b
		// and c are included, and the b-c edge between them should show up
		// too, even though the BFS itself reached them independently via a.
		const nodes = [node('a'), node('b'), node('c')];
		const links: GraphLink[] = [
			{ source: 'a', target: 'b' },
			{ source: 'a', target: 'c' },
			{ source: 'b', target: 'c' }
		];

		const result = computeLocalView('a', nodes, links, 1);

		expect(result.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c']);
		expect(result.links).toHaveLength(3); // a-b, a-c, AND b-c
	});

	it('a depth higher than the graph diameter does not error or duplicate — it just includes everything reachable', () => {
		const nodes = [node('a'), node('b')];
		const links: GraphLink[] = [{ source: 'a', target: 'b' }];

		const result = computeLocalView('a', nodes, links, 10);

		expect(result.nodes.map((n) => n.id).sort()).toEqual(['a', 'b']);
		expect(result.links).toHaveLength(1);
	});
});

describe('applyVisibilityFilters', () => {
	const ghostNode: GraphNode = { id: 'ghost', label: 'Ghost', tags: [], path: '', exists: false, linkCount: 1 };
	const orphanNode: GraphNode = { ...node('orphan'), linkCount: 0 };
	const normalNode: GraphNode = { ...node('normal'), linkCount: 2 };

	it('removes ghost nodes when hideGhosts is true, keeps everything when false', () => {
		const nodes = [ghostNode, normalNode];
		const links: GraphLink[] = [{ source: 'normal', target: 'ghost' }];

		const hidden = applyVisibilityFilters(nodes, links, { hideGhosts: true });
		expect(hidden.nodes.map((n) => n.id)).toEqual(['normal']);
		expect(hidden.links).toHaveLength(0); // dangling link to the removed ghost is also dropped

		const shown = applyVisibilityFilters(nodes, links, { hideGhosts: false });
		expect(shown.nodes).toHaveLength(2);
		expect(shown.links).toHaveLength(1);
	});

	it('removes orphan (linkCount === 0) nodes when hideOrphans is true', () => {
		const nodes = [orphanNode, normalNode];
		const links: GraphLink[] = [];

		const result = applyVisibilityFilters(nodes, links, { hideOrphans: true });
		expect(result.nodes.map((n) => n.id)).toEqual(['normal']);
	});

	it('applies both filters together', () => {
		const nodes = [ghostNode, orphanNode, normalNode];
		const links: GraphLink[] = [];

		const result = applyVisibilityFilters(nodes, links, { hideGhosts: true, hideOrphans: true });
		expect(result.nodes.map((n) => n.id)).toEqual(['normal']);
	});

	it('with neither flag set, returns the input unchanged', () => {
		const nodes = [ghostNode, orphanNode, normalNode];
		const links: GraphLink[] = [{ source: 'normal', target: 'ghost' }];

		const result = applyVisibilityFilters(nodes, links, {});
		expect(result.nodes).toHaveLength(3);
		expect(result.links).toHaveLength(1);
	});
});
