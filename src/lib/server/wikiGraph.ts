import fg from 'fast-glob';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { logger } from './logger';
import { WIKI_DIR } from './paths';
import type { GraphNode, GraphLink, GraphData } from '$lib/types';

// Matches [[Target]], [[Target|Label]], [[Target#Heading]], [[Target#Heading|Label]]
const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?]]/g;

// Collapses runs of whitespace and trims + lowercases, so titles/link text
// that differ only by spacing ("Missing  Page" vs "Missing Page") resolve
// to the same lookup key instead of spawning a duplicate ghost node.
function normalizeWhitespace(text: string): string {
	return text.toLowerCase().trim().replace(/\s+/g, ' ');
}

function slugify(relPath: string): string {
	return normalizeWhitespace(relPath.replace(/\\/g, '/').replace(/\.mdx?$/i, ''));
}

function titleFromFilename(relPath: string): string {
	const base = path.basename(relPath).replace(/\.mdx?$/i, '');
	return base.replace(/[-_]+/g, ' ').trim();
}

const TTL_MS = 20_000;
let cache: { data: GraphData; builtAt: number } | null = null;

async function buildGraph(): Promise<GraphData> {
	const files = await fg('**/*.{md,mdx}', { cwd: WIKI_DIR }).catch(() => [] as string[]);

	const nodesBySlug = new Map<string, GraphNode>();
	const pendingLinks: { from: string; targetText: string }[] = [];

	for (const relPath of files) {
		const abs = path.join(WIKI_DIR, relPath);

		let raw: string;
		try {
			raw = await readFile(abs, 'utf-8');
		} catch (err) {
			// File vanished between the glob listing and the read (e.g. deleted
			// or mid-rename while an editor saves) — skip it for this pass
			// instead of failing the whole graph request.
			logger.warn('skipped unreadable wiki file', { file: relPath, reason: (err as Error).message });
			continue;
		}

		let frontmatter: Record<string, unknown>;
		let content: string;
		try {
			({ data: frontmatter, content } = matter(raw));
		} catch (err) {
			// Malformed YAML frontmatter (e.g. an unclosed quote) throws inside
			// gray-matter/js-yaml. One broken file shouldn't take down the
			// entire graph — skip it and keep the rest resolvable.
			logger.warn('skipped wiki file with invalid frontmatter', {
				file: relPath,
				reason: (err as Error).message
			});
			continue;
		}

		const slug = slugify(relPath);

		nodesBySlug.set(slug, {
			id: slug,
			label: (frontmatter.title as string) ?? titleFromFilename(relPath),
			tags: Array.isArray(frontmatter.tags) ? frontmatter.tags : [],
			path: relPath.replace(/\\/g, '/'),
			exists: true,
			linkCount: 0
		});

		let match: RegExpExecArray | null;
		WIKILINK_RE.lastIndex = 0;
		while ((match = WIKILINK_RE.exec(content))) {
			pendingLinks.push({ from: slug, targetText: match[1].trim() });
		}
	}

	// Index every node by slug, label, and bare filename so [[Target]] can
	// resolve loosely, the way Obsidian does.
	const lookup = new Map<string, string>();
	for (const node of nodesBySlug.values()) {
		lookup.set(node.id, node.id);
		lookup.set(normalizeWhitespace(node.label), node.id);
		lookup.set(normalizeWhitespace(path.basename(node.path).replace(/\.mdx?$/i, '')), node.id);
	}

	const seenLinks = new Set<string>();
	const links: GraphLink[] = [];

	for (const { from, targetText } of pendingLinks) {
		let targetSlug = lookup.get(normalizeWhitespace(targetText)) ?? lookup.get(slugify(targetText));

		if (!targetSlug) {
			// Unresolved link -> create a ghost node, same as Obsidian does for
			// links pointing at pages that don't exist yet.
			targetSlug = slugify(targetText);
			if (!nodesBySlug.has(targetSlug)) {
				nodesBySlug.set(targetSlug, {
					id: targetSlug,
					label: targetText,
					tags: [],
					path: '',
					exists: false,
					linkCount: 0
				});
				lookup.set(targetSlug, targetSlug);
			}
		}

		if (targetSlug === from) continue;

		const key = `${from}=>${targetSlug}`;
		if (seenLinks.has(key)) continue;
		seenLinks.add(key);
		links.push({ source: from, target: targetSlug });
	}

	for (const link of links) {
		const a = nodesBySlug.get(link.source);
		const b = nodesBySlug.get(link.target);
		if (a) a.linkCount += 1;
		if (b) b.linkCount += 1;
	}

	return { nodes: Array.from(nodesBySlug.values()), links };
}

/**
 * Returns the wiki graph, cached for TTL_MS to avoid re-walking and
 * re-parsing every file on every request. Pass forceRefresh to bypass it
 * (e.g. right after a save in an editor UI).
 */
export async function getWikiGraph(forceRefresh = false): Promise<GraphData> {
	if (!forceRefresh && cache && Date.now() - cache.builtAt < TTL_MS) {
		return cache.data;
	}
	const data = await buildGraph();
	cache = { data, builtAt: Date.now() };
	return data;
}

export function invalidateWikiGraphCache(): void {
	cache = null;
}
