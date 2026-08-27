import { json, error } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { WIKI_DIR } from '$lib/server/paths';
import { extractPreview } from '$lib/server/preview';
import { logger } from '$lib/server/logger';
import type { RequestHandler } from './$types';

/**
 * On-demand content preview for a single wiki node, fetched only when the
 * info panel opens for it — kept out of /api/graph so that endpoint stays
 * cheap regardless of how much text is in each note.
 *
 * GET /api/node-preview?path=apple.md
 */
export const GET: RequestHandler = async ({ url }) => {
	const requestedPath = url.searchParams.get('path');
	if (!requestedPath) {
		throw error(400, 'Missing "path" query parameter');
	}

	// Path traversal defense: resolve the requested path against WIKI_DIR,
	// then verify the resolved absolute path is still *inside* WIKI_DIR.
	// Without this, a path like "../../../../etc/passwd" would resolve
	// outside the wiki folder entirely and this endpoint would happily
	// read and return arbitrary files on the server's filesystem.
	const resolved = path.resolve(WIKI_DIR, requestedPath);
	const withinWiki = resolved === WIKI_DIR || resolved.startsWith(WIKI_DIR + path.sep);
	if (!withinWiki) {
		logger.warn('rejected node-preview path outside WIKI_DIR', { requestedPath });
		throw error(400, 'Invalid path');
	}

	if (!/\.(md|mdx)$/i.test(resolved)) {
		throw error(400, 'Only .md/.mdx files are supported');
	}

	let raw: string;
	try {
		raw = await readFile(resolved, 'utf-8');
	} catch {
		throw error(404, 'Not found');
	}

	let content: string;
	try {
		({ content } = matter(raw));
	} catch (err) {
		// Same defensive posture as wikiGraph.ts/searchIndex.ts: malformed
		// frontmatter shouldn't 500 the request, just fall back to treating
		// the whole file as body text.
		logger.warn('node-preview: invalid frontmatter, using raw content', {
			requestedPath,
			reason: (err as Error).message
		});
		content = raw;
	}

	return json({ preview: extractPreview(content) });
};
