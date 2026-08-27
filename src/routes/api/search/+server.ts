import { json, error } from '@sveltejs/kit';
import { searchContent } from '$lib/server/searchIndex';
import { logger } from '$lib/server/logger';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	const q = url.searchParams.get('q') ?? '';
	const limitParam = Number(url.searchParams.get('limit') ?? 30);
	const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 100) : 30;

	if (q.length > 200) {
		throw error(400, 'Query too long');
	}

	try {
		const results = await searchContent(q, limit);
		return json({ query: q, results });
	} catch (err) {
		// searchContent's own file-reading/parsing steps already skip
		// individual bad files, but an unexpected failure elsewhere (e.g.
		// flexsearch itself) shouldn't take down the whole request with an
		// unhandled 500 and no record of why.
		logger.error('search request failed', { query: q, reason: (err as Error).message });
		throw error(500, 'Search failed');
	}
};
