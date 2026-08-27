import path from 'node:path';
import { env } from '$env/dynamic/private';
import type { ContentSource } from '$lib/types';

/**
 * Root folders holding your content, resolved relative to the project root.
 * Override via env vars if your layout differs, e.g.:
 *   WIKI_DIR=content/wiki SOURCE_DIR=content/source RAW_DIR=content/raw
 */
export const WIKI_DIR = path.resolve(env.WIKI_DIR ?? 'wiki');
export const SOURCE_DIR = path.resolve(env.SOURCE_DIR ?? 'source');
export const RAW_DIR = path.resolve(env.RAW_DIR ?? 'raw');

export const SOURCE_DIRS: Record<ContentSource, string> = {
	wiki: WIKI_DIR,
	source: SOURCE_DIR,
	raw: RAW_DIR
};

/** Higher number = ranked higher in search results. */
export const SOURCE_PRIORITY: Record<ContentSource, number> = {
	wiki: 3,
	source: 3,
	raw: 1
};

/** File extensions considered searchable/parsable text content. */
export const TEXT_EXTENSIONS = ['md', 'mdx', 'txt'];
