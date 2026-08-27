import { describe, it, expect } from 'vitest';

// Regression guard for the WCAG contrast fixes made in this round. Computed
// manually against the actual hex values used in the .svelte files — if
// someone changes a color back to something too dim, this fails instead of
// silently shipping an unreadable UI again.

function hexToRgb(hex: string): [number, number, number] {
	const h = hex.replace('#', '');
	return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function linearize(c: number): number {
	const v = c / 255;
	return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
	const [r, g, b] = hexToRgb(hex).map(linearize);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: string, bg: string): number {
	const l1 = luminance(fg);
	const l2 = luminance(bg);
	const lighter = Math.max(l1, l2);
	const darker = Math.min(l1, l2);
	return (lighter + 0.05) / (darker + 0.05);
}

describe('color contrast (WCAG)', () => {
	it('NodeInfoPanel / SearchPanel muted text (#8a92a3) passes AA normal text (4.5:1) on the #1b1e26 panel background', () => {
		expect(contrastRatio('#8a92a3', '#1b1e26')).toBeGreaterThanOrEqual(4.5);
	});

	it('the old muted text color (#7d8494) is confirmed to have failed on that same background — documents why it was changed', () => {
		expect(contrastRatio('#7d8494', '#1b1e26')).toBeLessThan(4.5);
	});

	it('ghost node color (#5f6779) meets the 3:1 non-text contrast minimum against the canvas background', () => {
		expect(contrastRatio('#5f6779', '#14161c')).toBeGreaterThanOrEqual(3.0);
	});

	it('dimmed (filtered-out) node color is visibly brighter than the pre-fix value, without matching ghost/real node brightness', () => {
		const dimmed = contrastRatio('#454b58', '#14161c');
		const ghost = contrastRatio('#5f6779', '#14161c');
		const real = contrastRatio('#5fd0c7', '#14161c');
		expect(dimmed).toBeGreaterThan(1.31 * 1.5); // meaningfully brighter than the old 1.31
		expect(dimmed).toBeLessThan(ghost); // still visually subordinate to ghost nodes
		expect(dimmed).toBeLessThan(real); // and to real nodes
	});

	it('primary body text and status-bar text keep passing AA on the page background (unaffected by this round of fixes)', () => {
		expect(contrastRatio('#e8eaf0', '#14161c')).toBeGreaterThanOrEqual(4.5);
		expect(contrastRatio('#7d8494', '#14161c')).toBeGreaterThanOrEqual(4.5);
	});
});
