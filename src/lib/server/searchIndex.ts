import { Document } from 'flexsearch';
import fg from 'fast-glob';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { logger } from './logger';
import { SOURCE_DIRS, SOURCE_PRIORITY, TEXT_EXTENSIONS } from './paths';
import type { ContentSource, SearchResult } from '$lib/types';

interface IndexedDoc {
	id: string;
	source: ContentSource;
	relPath: string;
	title: string;
	content: string;
	// Confirmed by direct type-check experiment (not just assumed): removing
	// this line and passing a version of IndexedDoc without it to
	// `Document<T, true>` fails to compile with "Index signature for type
	// 'string' is missing in type '...'" — flexsearch's own DocumentData
	// constraint structurally requires an index signature, so this can't be
	// tightened away. `string` (rather than flexsearch's own broader
	// DocumentValue union) is still the narrowest signature that both
	// satisfies the constraint and matches the fact that every field on
	// this interface actually is a string.
	[key: string]: string;
}

interface BuiltIndex {
	index: Document<IndexedDoc, true>;
	docs: Map<string, IndexedDoc>;
}

const TTL_MS = 20_000;
let cache: { built: BuiltIndex; builtAt: number } | null = null;

async function collectDocs(): Promise<IndexedDoc[]> {
	const docs: IndexedDoc[] = [];
	const sources = Object.keys(SOURCE_DIRS) as ContentSource[];

	for (const source of sources) {
		const dir = SOURCE_DIRS[source];
		const files = await fg(`**/*.{${TEXT_EXTENSIONS.join(',')}}`, { cwd: dir }).catch(() => []);

		for (const relPath of files) {
			const abs = path.join(dir, relPath);
			const raw = await readFile(abs, 'utf-8').catch(() => null);
			if (raw === null) continue;

			let frontmatter: Record<string, unknown>;
			let content: string;
			try {
				({ data: frontmatter, content } = matter(raw));
			} catch (err) {
				// Same defensive skip as wikiGraph.ts — malformed frontmatter in
				// one file shouldn't break search across the whole wiki.
				logger.warn('skipped file with invalid frontmatter', {
					source,
					file: relPath,
					reason: (err as Error).message
				});
				continue;
			}

			const title =
				(frontmatter.title as string) ??
				path.basename(relPath).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');

			docs.push({
				id: `${source}:${relPath.replace(/\\/g, '/')}`,
				source,
				relPath: relPath.replace(/\\/g, '/'),
				title,
				content
			});
		}
	}

	return docs;
}

async function buildIndex(): Promise<BuiltIndex> {
	const docs = await collectDocs();

	const index = new Document<IndexedDoc, true>({
		document: {
			id: 'id',
			index: [
				{ field: 'title', tokenize: 'forward' },
				{ field: 'content', tokenize: 'forward' }
			],
			store: true
		}
	});

	const docMap = new Map<string, IndexedDoc>();
	for (const doc of docs) {
		index.add(doc);
		docMap.set(doc.id, doc);
	}

	return { index, docs: docMap };
}

async function getIndex(forceRefresh = false): Promise<BuiltIndex> {
	if (!forceRefresh && cache && Date.now() - cache.builtAt < TTL_MS) {
		return cache.built;
	}
	const built = await buildIndex();
	cache = { built, builtAt: Date.now() };
	return built;
}

export function makeSnippet(content: string, query: string, radius = 70): string {
	const lowerContent = content.toLowerCase();
	const lowerQuery = query.toLowerCase();

	// flexsearch itself matches per-token (tokenize: 'forward'), so a
	// multi-word query can match a document that only contains SOME of the
	// words, not the exact phrase together. Looking only for the full
	// literal phrase (the original approach) would miss those and fall
	// back to the document's first 140 characters regardless of where the
	// actual match was — falling back further to the first individual
	// query word that does appear literally gives a much better chance of
	// centering the snippet on genuinely relevant text.
	let idx = lowerContent.indexOf(lowerQuery);
	if (idx === -1) {
		const words = lowerQuery.split(/\s+/).filter(Boolean);
		for (const word of words) {
			const wordIdx = lowerContent.indexOf(word);
			if (wordIdx !== -1) {
				idx = wordIdx;
				break;
			}
		}
	}

	if (idx === -1) return content.slice(0, radius * 2).trim();
	const start = Math.max(0, idx - radius);
	const end = Math.min(content.length, idx + query.length + radius);
	return `${start > 0 ? '…' : ''}${content.slice(start, end).trim()}${end < content.length ? '…' : ''}`;
}

/**
 * Searches raw/source/wiki together. wiki and source are weighted above raw
 * (see SOURCE_PRIORITY in paths.ts) so they surface first even when raw has
 * a slightly closer text match.
 */
export async function searchContent(query: string, limit = 30): Promise<SearchResult[]> {
	const q = query.trim();
	if (!q) return [];

	const { index, docs } = await getIndex();

	// Document.search() with multiple indexed fields returns one entry per
	// field: [{ field: 'title', result: [{id, doc}, ...] }, { field: 'content', ... }]
	const fieldResults = await index.search(q, { limit: 200, enrich: true });

	// A doc's rank = the best (lowest) position it got in any field, so a
	// title hit and a content hit for the same doc don't get double counted.
	const bestRank = new Map<string, number>();
	for (const fieldResult of fieldResults) {
		fieldResult.result.forEach((entry, position) => {
			const id = String(entry.id);
			const current = bestRank.get(id);
			if (current === undefined || position < current) bestRank.set(id, position);
		});
	}

	const scored: SearchResult[] = [];
	for (const [id, rank] of bestRank.entries()) {
		const doc = docs.get(id);
		if (!doc) continue;

		const relevance = 1 / (rank + 1); // 1.0 for the top hit, decays from there
		const priority = SOURCE_PRIORITY[doc.source];

		scored.push({
			id: doc.id,
			source: doc.source,
			path: doc.relPath,
			title: doc.title,
			snippet: makeSnippet(doc.content, q),
			score: relevance * priority
		});
	}

	scored.sort((a, b) => b.score - a.score);
	return scored.slice(0, limit);
}

export function invalidateSearchCache(): void {
	cache = null;
}
