// Same wikilink pattern as wikiGraph.ts's WIKILINK_RE — duplicated rather
// than imported because wikiGraph.ts's copy is a module-level `const` used
// with `.exec()` in a stateful loop (relies on `lastIndex`), and sharing
// that same regex object across two different call sites would risk subtle
// bugs from shared mutable state. Cheap enough to just redeclare here.
const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?]]/g;

/**
 * Turns raw markdown body text (frontmatter already stripped by the
 * caller) into a short, readable plain-text preview: wikilinks resolved to
 * their visible text, common markdown punctuation stripped, whitespace
 * collapsed, and truncated at a word boundary.
 */
export function extractPreview(content: string, maxLength = 220): string {
	const withResolvedLinks = content.replace(WIKILINK_RE, (_match, target: string, label?: string) => label ?? target);

	const cleaned = withResolvedLinks
		.replace(/^---[\s\S]*?---/, '') // safety net: a second frontmatter block (rare, but cheap to guard)
		.replace(/[#*_`>]/g, '')
		.replace(/\s+/g, ' ')
		.trim();

	if (cleaned.length <= maxLength) return cleaned;

	const truncated = cleaned.slice(0, maxLength);
	const lastSpace = truncated.lastIndexOf(' ');
	const cut = lastSpace > maxLength * 0.6 ? truncated.slice(0, lastSpace) : truncated;
	return `${cut}…`;
}
