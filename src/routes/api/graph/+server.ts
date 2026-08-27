import { json, error } from '@sveltejs/kit';
import { getWikiGraph } from '$lib/server/wikiGraph';
import { logger } from '$lib/server/logger';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	const forceRefresh = url.searchParams.get('refresh') === '1';
	try {
		const data = await getWikiGraph(forceRefresh);
		return json(data);
	} catch (err) {
		// buildGraph() already skips individual unreadable/malformed files,
		// but an unexpected failure elsewhere (e.g. the glob walk itself)
		// shouldn't take down the request with an unhandled 500 and no
		// record of why.
		logger.error('graph request failed', { reason: (err as Error).message });
		throw error(500, 'Failed to load graph');
	}
};
