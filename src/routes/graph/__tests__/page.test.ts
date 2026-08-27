import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/svelte';
import Page from '../+page.svelte';
// Imported via the concrete stub path (not the $app/* alias) so
// svelte-check's real SvelteKit types don't complain about these
// test-only extra exports — Vite resolves this to the exact same module
// instance the component gets through the $app/stores/$app/navigation
// aliases (see vitest.config.ts), so state is still shared correctly.
import { setStubPageUrl } from '../../../../test-stubs/app-stores';
import { lastGotoCall as gotoCallRef, resetGotoMock } from '../../../../test-stubs/app-navigation';

// Controllable WebSocket mock so we can drive open/message/close from the test
class MockWebSocket {
	static instances: MockWebSocket[] = [];
	listeners: Record<string, ((e: unknown) => void)[]> = {};
	readyState = 0;
	url: string;

	constructor(url: string) {
		this.url = url;
		MockWebSocket.instances.push(this);
	}
	addEventListener(type: string, cb: (e: unknown) => void) {
		(this.listeners[type] ??= []).push(cb);
	}
	removeEventListener() {}
	close() {
		this.readyState = 3;
		this.listeners.close?.forEach((cb) => cb({}));
	}
	// test helpers
	emitOpen() {
		this.readyState = 1;
		this.listeners.open?.forEach((cb) => cb({}));
	}
	emitMessage(data: unknown) {
		this.listeners.message?.forEach((cb) => cb({ data: JSON.stringify(data) }));
	}
}

describe('/graph page (real jsdom mount, full integration)', () => {
	beforeEach(() => {
		MockWebSocket.instances = [];
		vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);
		vi.useFakeTimers({ shouldAdvanceTime: true });
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('loads the graph on mount and shows the connecting status', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ nodes: [], links: [] })
		});
		vi.stubGlobal('fetch', fetchMock);

		render(Page);

		expect(fetchMock).toHaveBeenCalledWith('/api/graph');
		await waitFor(() => expect(screen.getByText('연결 중…')).toBeTruthy());
	});

	it('shows "실시간 연결됨" once the socket opens', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ nodes: [], links: [] }) })
		);

		render(Page);
		await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
		MockWebSocket.instances[0].emitOpen();

		await waitFor(() => expect(screen.getByText('실시간 연결됨')).toBeTruthy());
	});

	it('shows the empty-state message when the wiki has no nodes yet', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ nodes: [], links: [] }) })
		);

		render(Page);
		await waitFor(() => expect(screen.getByText('아직 wiki 폴더에 문서가 없어요.')).toBeTruthy());
	});

	it('refetches the graph (debounced) when a content-changed message arrives', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue({ ok: true, json: () => Promise.resolve({ nodes: [], links: [] }) });
		vi.stubGlobal('fetch', fetchMock);

		render(Page);
		await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
		expect(fetchMock).toHaveBeenCalledTimes(1); // initial load

		MockWebSocket.instances[0].emitOpen();
		MockWebSocket.instances[0].emitMessage({ type: 'content-changed', event: 'change', path: 'apple.md', at: Date.now() });

		// scheduleRefresh() debounces 400ms before calling loadGraph(true)
		await vi.advanceTimersByTimeAsync(500);

		await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/graph?refresh=1'));
	});

	it('shows a readable error message instead of crashing when /api/graph fails', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/그래프 로드 실패/)).toBeTruthy());
	});

	const sampleGraph = {
		nodes: [
			{ id: 'apple', label: 'Apple', tags: ['fruit'], path: 'apple.md', exists: true, linkCount: 2 },
			{ id: 'banana', label: 'Banana', tags: [], path: 'banana.md', exists: true, linkCount: 1 },
			{ id: 'missing page', label: 'Missing Page', tags: [], path: '', exists: false, linkCount: 1 }
		],
		links: [
			{ source: 'apple', target: 'banana' },
			{ source: 'apple', target: 'missing page' }
		]
	};

	it('shows the document/link count in the header once loaded', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(sampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서 · 2개 링크/)).toBeTruthy());
	});

	it('dims the graph via live search-as-you-type filtering and shows a match count', async () => {
		vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
			if (url.startsWith('/api/graph')) return Promise.resolve({ ok: true, json: () => Promise.resolve(sampleGraph) });
			return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
		}));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'apple' } });

		// only "Apple" matches the live filter -> match count should read 1
		await waitFor(() => expect(screen.getByText(/1개 일치/)).toBeTruthy());
	});

	it('opens the node info panel with backlinks when a search result is selected', async () => {
		vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
			if (url.startsWith('/api/graph')) return Promise.resolve({ ok: true, json: () => Promise.resolve(sampleGraph) });
			return Promise.resolve({
				ok: true,
				json: () =>
					Promise.resolve({
						results: [
							{ id: 'wiki:banana.md', source: 'wiki', path: 'banana.md', title: 'Banana', snippet: '...', score: 1 }
						]
					})
			});
		}));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'banana' } });
		await vi.advanceTimersByTimeAsync(200);

		// scope to the search dropdown specifically (the title span has an
		// unambiguous class), since the panel we're about to open will also
		// contain a "Banana" backlink entry with the same visible text.
		const resultTitle = await waitFor(() => screen.getByText('Banana', { selector: '.title' }));
		await fireEvent.click(resultTitle.closest('button')!);

		// panel should show Banana's backlink from Apple
		await waitFor(() => expect(screen.getByLabelText('문서 정보')).toBeTruthy());
		expect(screen.getByRole('button', { name: 'Apple' })).toBeTruthy(); // backlink entry
	});

	it('focuses the search box when "/" is pressed outside an input', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(sampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		expect(document.activeElement?.tagName).not.toBe('INPUT');
		await fireEvent.keyDown(window, { key: '/' });

		expect(document.activeElement).toBe(screen.getByRole('combobox'));
	});

	it('Escape closes the info panel and clears an active filter, even after focus has moved off the search box', async () => {
		vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
			if (url.startsWith('/api/graph')) return Promise.resolve({ ok: true, json: () => Promise.resolve(sampleGraph) });
			return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
		}));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const input = screen.getByRole('combobox') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'apple' } });
		await waitFor(() => expect(screen.getByText(/1개 일치/)).toBeTruthy());

		// simulate having clicked away from the search box (e.g. to explore
		// the graph) before pressing Escape — Escape's target is <body>, not
		// the input, so the fix must not rely on the input still being focused.
		input.blur();
		await fireEvent.keyDown(document.body, { key: 'Escape' });

		await waitFor(() => expect(screen.queryByText(/일치/)).toBeNull());
		expect(input.value).toBe('');
	});

	it('shows a distinct loading message (not the empty-state message) while /api/graph is still in flight', async () => {
		let resolveFetch: (v: unknown) => void;
		const pending = new Promise((r) => {
			resolveFetch = r;
		});
		vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending));

		render(Page);

		// while the fetch is still pending, we should NOT see the "no notes
		// yet" message — that's misleading, since we don't know yet whether
		// the wiki has notes or not.
		expect(screen.queryByText('아직 wiki 폴더에 문서가 없어요.')).toBeNull();
		expect(screen.getByText('그래프를 불러오는 중…')).toBeTruthy();

		resolveFetch!({
			ok: true,
			json: () =>
				Promise.resolve({
					nodes: [{ id: 'a', label: 'A', tags: [], path: 'a.md', exists: true, linkCount: 0 }],
					links: []
				})
		});
		await waitFor(() => expect(screen.getByText(/1개 문서/)).toBeTruthy());
		expect(screen.queryByText('그래프를 불러오는 중…')).toBeNull();
	});

	it('shows the genuine empty-state message once loading finishes and the wiki really has no notes', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ nodes: [], links: [] }) }));

		render(Page);
		await waitFor(() => expect(screen.getByText('아직 wiki 폴더에 문서가 없어요.')).toBeTruthy());
		expect(screen.queryByText('그래프를 불러오는 중…')).toBeNull();
	});

	const filterSampleGraph = {
		nodes: [
			{ id: 'apple', label: 'Apple', tags: ['fruit'], path: 'apple.md', exists: true, linkCount: 2 },
			{ id: 'banana', label: 'Banana', tags: ['fruit'], path: 'banana.md', exists: true, linkCount: 0 },
			{ id: 'missing page', label: 'Missing Page', tags: [], path: '', exists: false, linkCount: 1 }
		],
		links: [{ source: 'apple', target: 'missing page' }]
	};

	it('restores the selected node and filter query from the URL on load (shareable links)', async () => {
		setStubPageUrl('http://localhost/graph?node=apple&q=fruit');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByLabelText('문서 정보')).toBeTruthy());
		expect(screen.getByText('Apple')).toBeTruthy();

		const input = screen.getByRole('combobox') as HTMLInputElement;
		await waitFor(() => expect(input.value).toBe('fruit'));
	});

	it('syncs focusId/filterQuery back to the URL via goto() (shareable links)', async () => {
		resetGotoMock();
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'apple' } });

		await waitFor(() => expect(gotoCallRef).not.toBeNull());
		expect(gotoCallRef!.url).toContain('q=apple');
	});

	it('clicking a tag in the info panel filters the graph to that tag', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		// select Apple via a node click substitute: search select
		vi.stubGlobal(
			'fetch',
			vi.fn().mockImplementation((url: string) => {
				if (url.startsWith('/api/graph')) return Promise.resolve({ ok: true, json: () => Promise.resolve(filterSampleGraph) });
				return Promise.resolve({
				ok: true,
					json: () =>
						Promise.resolve({
							results: [{ id: 'wiki:apple.md', source: 'wiki', path: 'apple.md', title: 'Apple', snippet: '...', score: 1 }]
						})
				});
			})
		);
		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'apple' } });
		await vi.advanceTimersByTimeAsync(200);
		const resultTitle = await waitFor(() => screen.getByText('Apple', { selector: '.title' }));
		await fireEvent.click(resultTitle.closest('button')!);
		await waitFor(() => expect(screen.getByLabelText('문서 정보')).toBeTruthy());

		// click the "#fruit" tag chip inside the now-open panel
		await fireEvent.click(screen.getByRole('button', { name: '#fruit' }));

		// both Apple and Banana carry the "fruit" tag -> 2 matches
		await waitFor(() => expect(screen.getByText(/2개 일치/)).toBeTruthy());
		expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('fruit');
	});

	it('the orphan-nodes toggle filters to nodes with zero connections', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: '고립 노드만' }));

		// only "Banana" has linkCount === 0 in filterSampleGraph
		await waitFor(() => expect(screen.getByText(/1개 일치/)).toBeTruthy());
	});

	it('the ghost-nodes toggle filters to unresolved links, and toggling it again clears the filter', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const ghostToggle = screen.getByRole('button', { name: '미작성 문서만' });
		await fireEvent.click(ghostToggle);
		// only "Missing Page" has exists === false
		await waitFor(() => expect(screen.getByText(/1개 일치/)).toBeTruthy());

		await fireEvent.click(ghostToggle);
		await waitFor(() => expect(screen.queryByText(/일치/)).toBeNull());
	});

	async function selectApple() {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockImplementation((url: string) => {
				if (url.startsWith('/api/graph')) return Promise.resolve({ ok: true, json: () => Promise.resolve(filterSampleGraph) });
				return Promise.resolve({
				ok: true,
					json: () =>
						Promise.resolve({
							results: [{ id: 'wiki:apple.md', source: 'wiki', path: 'apple.md', title: 'Apple', snippet: '...', score: 1 }]
						})
				});
			})
		);
		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'apple' } });
		await vi.advanceTimersByTimeAsync(200);
		const resultTitle = await waitFor(() => screen.getByText('Apple', { selector: '.title' }));
		await fireEvent.click(resultTitle.closest('button')!);
		await waitFor(() => expect(screen.getByLabelText('문서 정보')).toBeTruthy());
	}

	it('entering local view shows the "로컬 뷰" pill and switches the panel button to "돌아가기" wording', async () => {
		await selectApple();

		await fireEvent.click(screen.getByRole('button', { name: /이 노드 기준으로 그래프 보기/ }));

		await waitFor(() => expect(screen.getByText(/로컬 뷰: Apple/)).toBeTruthy());
		// both the header pill and the panel button now read "돌아가기" —
		// just confirm at least one exists and the "보기" wording is gone.
		expect(screen.getAllByRole('button', { name: /전체 그래프로 돌아가기/ }).length).toBeGreaterThan(0);
		expect(screen.queryByRole('button', { name: /이 노드 기준으로 그래프 보기/ })).toBeNull();
	});

	it('exiting local view via the header pill clears it and removes the pill', async () => {
		await selectApple();
		await fireEvent.click(screen.getByRole('button', { name: /이 노드 기준으로 그래프 보기/ }));
		await waitFor(() => expect(screen.getByText(/로컬 뷰: Apple/)).toBeTruthy());

		// the pill also contains the depth stepper's +/- buttons now — target
		// the exit button specifically by its accessible name
		const pill = screen.getByText(/로컬 뷰: Apple/).closest('div')!;
		await fireEvent.click(within(pill).getByRole('button', { name: '전체 그래프로 돌아가기' }));

		await waitFor(() => expect(screen.queryByText(/로컬 뷰:/)).toBeNull());
	});

	it('entering local view clears an active text filter (it is a distinct mode, not stacked)', async () => {
		await selectApple();

		const input = screen.getByRole('combobox') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'fruit' } });
		await waitFor(() => expect(screen.getByText(/일치/)).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: /이 노드 기준으로 그래프 보기/ }));

		await waitFor(() => expect(input.value).toBe(''));
	});

	it('syncs the local view root to the URL via goto()', async () => {
		resetGotoMock();
		await selectApple();

		await fireEvent.click(screen.getByRole('button', { name: /이 노드 기준으로 그래프 보기/ }));

		await waitFor(() => expect(gotoCallRef).not.toBeNull());
		expect(gotoCallRef!.url).toContain('local=apple');
	});

	it('restores local view from the URL on load', async () => {
		setStubPageUrl('http://localhost/graph?node=apple&local=apple');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);

		await waitFor(() => expect(screen.getByText(/로컬 뷰: Apple/)).toBeTruthy());
	});

	it('falls back to the full graph if the URL references a node that no longer exists', async () => {
		setStubPageUrl('http://localhost/graph?local=deleted-node');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);

		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());
		expect(screen.queryByText(/로컬 뷰:/)).toBeNull();
	});

	it('the "고립 노드 숨기기" toggle turns off "고립 노드만" if it was active, and vice versa', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const showOnly = screen.getByRole('button', { name: '고립 노드만' });
		const hide = screen.getByRole('button', { name: '고립 노드 숨기기' });

		await fireEvent.click(showOnly);
		expect(showOnly.className).toContain('active');

		await fireEvent.click(hide);
		expect(hide.className).toContain('active');
		expect(showOnly.className).not.toContain('active');

		await fireEvent.click(showOnly);
		expect(showOnly.className).toContain('active');
		expect(hide.className).not.toContain('active');
	});

	it('the depth stepper increases/decreases and clamps at the 1..5 range', async () => {
		await selectApple();
		await fireEvent.click(screen.getByRole('button', { name: /이 노드 기준으로 그래프 보기/ }));
		await waitFor(() => expect(screen.getByText('깊이 1')).toBeTruthy());

		const decreaseBtn = screen.getByRole('button', { name: '깊이 줄이기' });
		const increaseBtn = screen.getByRole('button', { name: '깊이 늘리기' });

		// already at the minimum — decrease is disabled and stays at 1
		expect((decreaseBtn as HTMLButtonElement).disabled).toBe(true);
		await fireEvent.click(increaseBtn);
		await waitFor(() => expect(screen.getByText('깊이 2')).toBeTruthy());
		expect((decreaseBtn as HTMLButtonElement).disabled).toBe(false);

		for (let i = 0; i < 5; i++) await fireEvent.click(increaseBtn);
		await waitFor(() => expect(screen.getByText('깊이 5')).toBeTruthy());
		expect((increaseBtn as HTMLButtonElement).disabled).toBe(true);
	});

	it('syncs the local view depth to the URL only when it differs from the default (1)', async () => {
		resetGotoMock();
		await selectApple();
		await fireEvent.click(screen.getByRole('button', { name: /이 노드 기준으로 그래프 보기/ }));

		await waitFor(() => expect(gotoCallRef?.url).toContain('local=apple'));
		expect(gotoCallRef!.url).not.toContain('depth=');

		await fireEvent.click(screen.getByRole('button', { name: '깊이 늘리기' }));
		await waitFor(() => expect(gotoCallRef!.url).toContain('depth=2'));
	});

	it('restores depth and hide-toggles from the URL on load', async () => {
		setStubPageUrl('http://localhost/graph?node=apple&local=apple&depth=3&hideGhosts=1&hideOrphans=1');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);

		await waitFor(() => expect(screen.getByText('깊이 3')).toBeTruthy());
		expect(screen.getByRole('button', { name: '미작성 문서 숨기기' }).className).toContain('active');
		expect(screen.getByRole('button', { name: '고립 노드 숨기기' }).className).toContain('active');
	});

	it('"+"/"-"/arrow key shortcuts do not crash the page when pressed outside any input', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		// none of these should throw — they call into the real GraphView
		// (mounted with real force-graph + canvas in this test file)
		for (const key of ['+', '=', '-', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
			await fireEvent.keyDown(window, { key, shiftKey: key === 'ArrowUp' });
		}
	});

	it('typing "+" inside the search box is NOT hijacked as a zoom shortcut', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const input = screen.getByRole('combobox') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: '+apple' } });

		// the isTyping guard means the global '+' shortcut must not have
		// intercepted this — the input should just contain what was typed
		expect(input.value).toBe('+apple');
	});

	it('the color groups popover opens, a group can be added and configured, and its count shows on the toggle button', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const toggle = screen.getByRole('button', { name: /^색상 그룹/ });
		expect(screen.queryByText(/검색어와 색을 짝지어/)).toBeNull();

		await fireEvent.click(toggle);
		expect(screen.getByText(/검색어와 색을 짝지어/)).toBeTruthy();

		await fireEvent.click(screen.getByRole('button', { name: '+ 그룹 추가' }));
		expect(screen.queryByText(/검색어와 색을 짝지어/)).toBeNull(); // empty hint gone once a group exists
		expect(screen.getByRole('button', { name: '색상 그룹 (1)' })).toBeTruthy();

		const queryInput = screen.getByPlaceholderText('검색어 (제목/태그)') as HTMLInputElement;
		await fireEvent.input(queryInput, { target: { value: 'fruit' } });
		expect(queryInput.value).toBe('fruit');
	});

	it('removing a color group updates the count and re-shows the empty hint', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: /^색상 그룹/ }));
		await fireEvent.click(screen.getByRole('button', { name: '+ 그룹 추가' }));
		await fireEvent.click(screen.getByRole('button', { name: '그룹 삭제' }));

		expect(screen.getByRole('button', { name: '색상 그룹' })).toBeTruthy(); // no count suffix
		expect(screen.getByText(/검색어와 색을 짝지어/)).toBeTruthy();
	});

	it('syncs non-empty color groups to the URL, but omits groups with a blank query', async () => {
		resetGotoMock();
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: /^색상 그룹/ }));
		await fireEvent.click(screen.getByRole('button', { name: '+ 그룹 추가' }));

		// blank query -> should NOT appear in the synced URL yet
		await waitFor(() => expect(gotoCallRef).not.toBeNull());
		expect(gotoCallRef!.url).not.toContain('groups=');

		const queryInput = screen.getByPlaceholderText('검색어 (제목/태그)');
		await fireEvent.input(queryInput, { target: { value: 'fruit' } });

		await waitFor(() => expect(gotoCallRef!.url).toContain('groups='));
		const url = new URL(gotoCallRef!.url, 'http://localhost');
		const parsed = JSON.parse(url.searchParams.get('groups')!);
		expect(parsed).toEqual([{ query: 'fruit', color: expect.any(String) }]);
	});

	it('restores color groups from the URL on load', async () => {
		const groups = JSON.stringify([{ query: 'fruit', color: '#f2789a' }]);
		setStubPageUrl(`http://localhost/graph?groups=${encodeURIComponent(groups)}`);
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);

		await waitFor(() => expect(screen.getByRole('button', { name: '색상 그룹 (1)' })).toBeTruthy());
	});

	it('ignores a malformed "groups" URL param instead of crashing the page', async () => {
		setStubPageUrl('http://localhost/graph?groups=not-valid-json{{{');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);

		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());
		expect(screen.getByRole('button', { name: '색상 그룹' })).toBeTruthy(); // no count — parse failed gracefully
	});

	it('falls back to a palette color for a restored group whose "color" is not one of the known palette values', async () => {
		const groups = JSON.stringify([{ query: 'fruit', color: 'not-a-real-color; }body{display:none' }]);
		setStubPageUrl(`http://localhost/graph?groups=${encodeURIComponent(groups)}`);
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));

		render(Page);
		await waitFor(() => expect(screen.getByRole('button', { name: '색상 그룹 (1)' })).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: '색상 그룹 (1)' }));
		const swatch = document.querySelector('.color-swatch') as HTMLElement;
		expect(swatch.style.backgroundColor).not.toBe('');
		// the arbitrary string must not have been used as-is — it should have
		// fallen back to the first real palette color instead
		expect(swatch.getAttribute('style')).not.toContain('not-a-real-color');
	});

	it('the theme toggle cycles system -> light -> dark -> system, updating data-theme on the page root', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filterSampleGraph) }));
		vi.stubGlobal('matchMedia', (query: string) => ({
			matches: query.includes('dark'),
			addEventListener: () => {},
			removeEventListener: () => {}
		}));
		localStorage.clear();

		const { container } = render(Page);
		await waitFor(() => expect(screen.getByText(/3개 문서/)).toBeTruthy());

		const pageRoot = container.querySelector('.page') as HTMLElement;
		// system preference stubbed to "dark" above, and starts on "system"
		expect(pageRoot.getAttribute('data-theme')).toBe('dark');

		const toggle = screen.getByTitle(/테마:/);
		await fireEvent.click(toggle);
		expect(pageRoot.getAttribute('data-theme')).toBe('light');

		await fireEvent.click(toggle);
		expect(pageRoot.getAttribute('data-theme')).toBe('dark');

		await fireEvent.click(toggle);
		// back to "system", which resolves to "dark" again per the stub above
		expect(pageRoot.getAttribute('data-theme')).toBe('dark');

		localStorage.clear();
	});
});
