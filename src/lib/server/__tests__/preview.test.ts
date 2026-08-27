import { describe, it, expect } from 'vitest';
import { extractPreview } from '../preview';

describe('extractPreview', () => {
	it('resolves [[wikilinks]] to their visible text', () => {
		expect(extractPreview('See [[Apple]] and [[Banana|the banana note]].')).toBe(
			'See Apple and the banana note.'
		);
	});

	it('strips common markdown punctuation and collapses whitespace', () => {
		expect(extractPreview('# Title\n\n**bold** _italic_ `code` > quote')).toBe('Title bold italic code quote');
	});

	it('returns short content unchanged (no truncation, no trailing ellipsis)', () => {
		expect(extractPreview('A short note.')).toBe('A short note.');
	});

	it('truncates long content at a word boundary with an ellipsis', () => {
		const long = 'word '.repeat(100).trim();
		const result = extractPreview(long, 50);
		expect(result.endsWith('…')).toBe(true);
		expect(result.length).toBeLessThanOrEqual(51);
		expect(result).not.toContain('  '); // no double spaces introduced by truncation
	});

	it('does not cut off mid-word when a space exists nearby', () => {
		const content = 'a'.repeat(30) + ' ' + 'b'.repeat(30);
		const result = extractPreview(content, 35);
		// should break at the space, not mid-"b"-run
		expect(result.startsWith('a'.repeat(30))).toBe(true);
		expect(result).not.toContain('b');
	});
});
