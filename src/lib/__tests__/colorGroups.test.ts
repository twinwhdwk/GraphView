import { describe, it, expect } from 'vitest';
import { matchColorGroup, type ColorGroup } from '../colorGroups';
import type { GraphNode } from '../types';

const node = (overrides: Partial<GraphNode> = {}): GraphNode => ({
	id: 'n1',
	label: 'Apple',
	tags: ['fruit'],
	path: 'apple.md',
	exists: true,
	linkCount: 0,
	...overrides
});

describe('matchColorGroup', () => {
	it('returns null when there are no groups', () => {
		expect(matchColorGroup(node(), [])).toBeNull();
	});

	it('matches by label substring (case-insensitive)', () => {
		const groups: ColorGroup[] = [{ query: 'apple', color: '#ff0000' }];
		expect(matchColorGroup(node({ label: 'Apple' }), groups)).toBe('#ff0000');
		expect(matchColorGroup(node({ label: 'apple' }), groups)).toBe('#ff0000');
		expect(matchColorGroup(node({ label: 'Pineapple' }), groups)).toBe('#ff0000'); // substring match
	});

	it('matches by tag substring', () => {
		const groups: ColorGroup[] = [{ query: 'fruit', color: '#00ff00' }];
		expect(matchColorGroup(node({ label: 'Apple', tags: ['fruit'] }), groups)).toBe('#00ff00');
	});

	it('returns null when nothing matches', () => {
		const groups: ColorGroup[] = [{ query: 'vegetable', color: '#00ff00' }];
		expect(matchColorGroup(node({ label: 'Apple', tags: ['fruit'] }), groups)).toBeNull();
	});

	it('earlier groups take priority when a node matches more than one', () => {
		const groups: ColorGroup[] = [
			{ query: 'apple', color: '#111111' },
			{ query: 'fruit', color: '#222222' }
		];
		// this node matches both groups' queries
		expect(matchColorGroup(node({ label: 'Apple', tags: ['fruit'] }), groups)).toBe('#111111');
	});

	it('ignores groups with an empty/whitespace-only query instead of matching everything', () => {
		const groups: ColorGroup[] = [{ query: '   ', color: '#ff0000' }];
		expect(matchColorGroup(node(), groups)).toBeNull();
	});
});
