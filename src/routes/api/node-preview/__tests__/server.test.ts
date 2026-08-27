import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

describe('/api/node-preview (real filesystem, real handler)', () => {
	let tmpWikiDir: string;

	beforeEach(() => {
		// paths.ts computes WIKI_DIR once at module-eval time from
		// process.env.WIKI_DIR — without resetting the module cache, every
		// test after the first would keep reusing the *first* test's
		// (by-then-deleted) tmpWikiDir instead of its own fresh one.
		vi.resetModules();
		tmpWikiDir = mkdtempSync(path.join(tmpdir(), 'wiki-preview-test-'));
		process.env.WIKI_DIR = tmpWikiDir;
		writeFileSync(
			path.join(tmpWikiDir, 'apple.md'),
			'---\ntitle: Apple\n---\nApple is a fruit. See [[Banana]].\n'
		);
	});

	afterEach(() => {
		rmSync(tmpWikiDir, { recursive: true, force: true });
		delete process.env.WIKI_DIR;
	});

	async function callHandler(path_: string) {
		const { GET } = await import('../+server');
		const url = new URL(`http://localhost/api/node-preview?path=${encodeURIComponent(path_)}`);
		return GET({ url } as never);
	}

	it('returns a preview for a real file inside WIKI_DIR', async () => {
		const res = await callHandler('apple.md');
		const body = await res.json();
		expect(body.preview).toContain('Apple is a fruit');
		expect(body.preview).toContain('Banana');
	});

	it('rejects a path traversal attempt with 400, not the target file contents', async () => {
		await expect(callHandler('../../../../../../etc/passwd')).rejects.toMatchObject({ status: 400 });
	});

	it('rejects non-.md/.mdx extensions with 400', async () => {
		await expect(callHandler('apple.txt')).rejects.toMatchObject({ status: 400 });
	});

	it('returns 404 for a file that does not exist', async () => {
		await expect(callHandler('nonexistent.md')).rejects.toMatchObject({ status: 404 });
	});

	it('falls back to raw content instead of crashing on malformed frontmatter', async () => {
		writeFileSync(path.join(tmpWikiDir, 'broken.md'), '---\ntitle: "unclosed\n---\nBroken body text.\n');
		const res = await callHandler('broken.md');
		const body = await res.json();
		expect(body.preview).toContain('Broken body text');
	});
});
