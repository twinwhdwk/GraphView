import { describe, it, expect } from 'vitest';
import { makeSnippet } from '../searchIndex';

describe('makeSnippet', () => {
	it('centers the snippet on an exact literal phrase match', () => {
		const content = 'a'.repeat(100) + ' the quick brown fox ' + 'b'.repeat(100);
		const result = makeSnippet(content, 'quick brown', 10);
		expect(result).toContain('quick brown');
		expect(result.startsWith('…')).toBe(true);
		expect(result.endsWith('…')).toBe(true);
	});

	it('is case-insensitive', () => {
		const content = 'Some Text About APPLES here';
		const result = makeSnippet(content, 'apples', 5);
		expect(result.toLowerCase()).toContain('apples');
	});

	it('falls back to an individual query word when the full phrase is not literally present', () => {
		// flexsearch could match this doc on "banana" alone even though the
		// exact phrase "banana apple" never appears — the snippet should
		// still center on the word that IS actually there, not just show
		// the first 140 characters regardless of relevance.
		const content = 'x'.repeat(100) + ' something about banana split ' + 'y'.repeat(100);
		const result = makeSnippet(content, 'apple banana', 10);
		expect(result).toContain('banana');
	});

	it('falls back to the start of the document when no word matches at all', () => {
		const content = 'This document does not contain the search term.';
		const result = makeSnippet(content, 'zzzznotfound', 10);
		expect(result).toBe(content.slice(0, 20).trim());
	});

	it('does not add a leading ellipsis when the match is at the very start', () => {
		const content = 'apple is the first word here ' + 'x'.repeat(100);
		const result = makeSnippet(content, 'apple', 10);
		expect(result.startsWith('…')).toBe(false);
	});

	it('does not add a trailing ellipsis when the match reaches the end of the document', () => {
		const content = 'x'.repeat(20) + ' ends with apple';
		const result = makeSnippet(content, 'apple', 10);
		expect(result.endsWith('…')).toBe(false);
	});
});
