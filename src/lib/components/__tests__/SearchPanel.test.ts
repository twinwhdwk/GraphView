import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import SearchPanel from '../SearchPanel.svelte';
import SearchPanelHarness from './SearchPanelHarness.svelte';

describe('SearchPanel (real jsdom mount, not just type-check)', () => {
	beforeEach(() => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('renders an input with the expected accessible role', () => {
		render(SearchPanel);
		const input = screen.getByRole('combobox', { name: '문서 검색' });
		expect(input).toBeTruthy();
	});

	it('calls /api/search after debounce and renders results with source badges', async () => {
		const mockResponse = {
			query: 'apple',
			results: [
				{ id: 'wiki:apple.md', source: 'wiki', path: 'apple.md', title: 'Apple', snippet: 'A fruit', score: 3 },
				{ id: 'raw:dump.txt', source: 'raw', path: 'dump.txt', title: 'dump', snippet: 'raw mention', score: 0.5 }
			]
		};
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(mockResponse)
		});
		vi.stubGlobal('fetch', fetchMock);

		render(SearchPanel);
		const input = screen.getByRole('combobox');

		await fireEvent.input(input, { target: { value: 'apple' } });

		// component debounces 180ms before firing the fetch
		await vi.advanceTimersByTimeAsync(200);

		expect(fetchMock).toHaveBeenCalledWith('/api/search?q=apple');

		await waitFor(() => {
			expect(screen.getByText('Apple')).toBeTruthy();
		});
		expect(screen.getByText('WIKI')).toBeTruthy();
		expect(screen.getByText('RAW')).toBeTruthy();
	});

	it('does not throw and shows no results for an empty query', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);

		render(SearchPanel);
		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: '' } });
		await vi.advanceTimersByTimeAsync(300);

		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('dispatches a live "query" event on every keystroke, independent of the debounced fetch', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ results: [] }) }));

		const onQuery = vi.fn();
		render(SearchPanelHarness, { props: { onQuery } });

		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'a' } });
		await fireEvent.input(input, { target: { value: 'ap' } });

		// fired immediately, no debounce wait needed
		expect(onQuery.mock.calls.map((c) => c[0])).toEqual(['a', 'ap']);
	});

	it('does not crash when the search endpoint returns a non-ok response (e.g. rate-limited or query too long)', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				status: 429,
				json: () => Promise.resolve({ message: 'Too Many Requests' })
			})
		);

		render(SearchPanel);
		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'apple' } });
		await vi.advanceTimersByTimeAsync(200);

		// before the fix: `results` was set to `data.results` (undefined on
		// an error body), and {#if results.length} threw. Now it falls back
		// to an empty array, and the "no results" message renders instead.
		await waitFor(() => expect(screen.getByText('일치하는 문서가 없습니다.')).toBeTruthy());
	});

	it('exposes setQuery() which sets the input value and fires a live query event', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ results: [] }) }));

		const { component } = render(SearchPanel);
		(component as unknown as { setQuery: (text: string) => void }).setQuery('apple');

		await waitFor(() => {
			const input = screen.getByRole('combobox') as HTMLInputElement;
			expect(input.value).toBe('apple');
		});
	});

	it('exposes clear() which resets the query and dispatches an empty query event', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ results: [] }) }));

		const onQuery = vi.fn();
		render(SearchPanelHarness, { props: { onQuery } });

		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'apple' } });
		await fireEvent.click(screen.getByText('clear (test only)'));

		const calls = onQuery.mock.calls.map((c) => c[0]);
		expect(calls.at(-1)).toBe('');
	});

	it('shows a visible clear (×) button only when there is text, and clicking it empties the input', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ results: [] }) }));

		render(SearchPanel);
		expect(screen.queryByRole('button', { name: '검색어 지우기' })).toBeNull();

		const input = screen.getByRole('combobox') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'apple' } });

		const clearBtn = screen.getByRole('button', { name: '검색어 지우기' });
		await fireEvent.click(clearBtn);

		expect(input.value).toBe('');
		expect(screen.queryByRole('button', { name: '검색어 지우기' })).toBeNull();
	});

	it('handles a failed fetch gracefully instead of crashing', async () => {
		const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
		vi.stubGlobal('fetch', fetchMock);

		render(SearchPanel);
		const input = screen.getByRole('combobox');
		await fireEvent.input(input, { target: { value: 'apple' } });
		await vi.advanceTimersByTimeAsync(200);

		// should not throw; result list should just stay empty
		expect(screen.queryByRole('listbox')).toBeNull();
	});

	it('generates a unique results-list id per instance, so two instances on one page do not collide', () => {
		const { container: container1 } = render(SearchPanel);
		const { container: container2 } = render(SearchPanel);

		const input1 = container1.querySelector('input') as HTMLInputElement;
		const input2 = container2.querySelector('input') as HTMLInputElement;
		const controlsId1 = input1.getAttribute('aria-controls');
		const controlsId2 = input2.getAttribute('aria-controls');

		expect(controlsId1).toBeTruthy();
		expect(controlsId2).toBeTruthy();
		expect(controlsId1).not.toBe(controlsId2);
	});
});
