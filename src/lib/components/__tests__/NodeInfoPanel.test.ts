import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import NodeInfoPanel from '../NodeInfoPanel.svelte';
import type { GraphNode } from '$lib/types';

const apple: GraphNode = { id: 'apple', label: 'Apple', tags: ['fruit'], path: 'apple.md', exists: true, linkCount: 3 };
const banana: GraphNode = { id: 'banana', label: 'Banana', tags: [], path: 'banana.md', exists: true, linkCount: 2 };
const ghost: GraphNode = { id: 'missing page', label: 'Missing Page', tags: [], path: '', exists: false, linkCount: 1 };

describe('NodeInfoPanel', () => {
	it('renders nothing when no node is selected', () => {
		const { container } = render(NodeInfoPanel, { props: { node: null, outgoing: [], incoming: [] } });
		expect(container.querySelector('.panel')).toBeNull();
	});

	it('shows the node title, path, and tags for a real file', () => {
		render(NodeInfoPanel, { props: { node: apple, outgoing: [banana], incoming: [] } });
		expect(screen.getByText('Apple')).toBeTruthy();
		expect(screen.getByText('apple.md')).toBeTruthy();
		expect(screen.getByText('#fruit')).toBeTruthy();
	});

	it('shows a ghost badge instead of a path for unresolved links', () => {
		render(NodeInfoPanel, { props: { node: ghost, outgoing: [], incoming: [apple] } });
		expect(screen.getByText('아직 작성되지 않은 문서')).toBeTruthy();
	});

	it('lists outgoing links and backlinks with correct empty states', () => {
		render(NodeInfoPanel, { props: { node: apple, outgoing: [banana], incoming: [] } });
		expect(screen.getByText('Banana')).toBeTruthy();
		expect(screen.getByText('이 문서를 링크하는 문서가 없습니다.')).toBeTruthy();
	});

	it('calls onNavigate when a linked document is clicked', async () => {
		const onNavigate = vi.fn();
		render(NodeInfoPanel, { props: { node: apple, outgoing: [banana], incoming: [], onNavigate } });
		await fireEvent.click(screen.getByText('Banana'));
		expect(onNavigate).toHaveBeenCalledWith('banana');
	});

	it('calls onTagClick with the tag text when a tag chip is clicked', async () => {
		const onTagClick = vi.fn();
		render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [], onTagClick } });
		await fireEvent.click(screen.getByRole('button', { name: '#fruit' }));
		expect(onTagClick).toHaveBeenCalledWith('fruit');
	});

	it('calls onToggleLocalView with the node id when the local-view button is clicked', async () => {
		const onToggleLocalView = vi.fn();
		render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [], onToggleLocalView } });
		await fireEvent.click(screen.getByRole('button', { name: /이 노드 기준으로 그래프 보기/ }));
		expect(onToggleLocalView).toHaveBeenCalledWith('apple');
	});

	it('shows "돌아가기" wording instead when this node is already the local-view root', () => {
		render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [], isLocalViewRoot: true } });
		expect(screen.getByRole('button', { name: /전체 그래프로 돌아가기/ })).toBeTruthy();
		expect(screen.queryByRole('button', { name: /이 노드 기준으로 그래프 보기/ })).toBeNull();
	});

	it('calls onClose when the close button is clicked', async () => {
		const onClose = vi.fn();
		render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [], onClose } });
		await fireEvent.click(screen.getByRole('button', { name: '정보 패널 닫기' }));
		expect(onClose).toHaveBeenCalled();
	});

	it('moves focus to the close button when a new node is selected (accessibility)', async () => {
		const { rerender } = render(NodeInfoPanel, { props: { node: null, outgoing: [], incoming: [] } });

		rerender({ node: apple, outgoing: [], incoming: [] });
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '정보 패널 닫기' })));
	});

	it('does not steal focus again if the same node reloads with a new object reference', async () => {
		const { rerender } = render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [] } });
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '정보 패널 닫기' })));

		// simulate a live refresh producing a fresh object for the same node id
		const appleReloaded = { ...apple };
		const input = document.createElement('input');
		document.body.appendChild(input);
		input.focus();

		rerender({ node: appleReloaded, outgoing: [], incoming: [] });
		await new Promise((r) => setTimeout(r, 10));

		expect(document.activeElement).toBe(input);
		input.remove();
	});

	it('fetches and shows a content preview for a real node', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ preview: 'Apple is a fruit.' }) })
		);

		render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [] } });

		await waitFor(() => expect(screen.getByText('Apple is a fruit.')).toBeTruthy());
		expect(fetch).toHaveBeenCalledWith('/api/node-preview?path=apple.md');

		vi.unstubAllGlobals();
	});

	it('does not fetch a preview for a ghost node (no file to read)', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);

		render(NodeInfoPanel, { props: { node: ghost, outgoing: [], incoming: [] } });
		await new Promise((r) => setTimeout(r, 20));

		expect(fetchMock).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it('shows an error message instead of crashing when the preview fetch fails', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

		render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [] } });

		await waitFor(() => expect(screen.getByText('미리보기를 불러올 수 없습니다.')).toBeTruthy());
		vi.unstubAllGlobals();
	});

	it('does not re-fetch when the same node reloads with a new object reference', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ preview: 'Apple is a fruit.' }) });
		vi.stubGlobal('fetch', fetchMock);

		const { rerender } = render(NodeInfoPanel, { props: { node: apple, outgoing: [], incoming: [] } });
		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

		rerender({ node: { ...apple }, outgoing: [], incoming: [] });
		await new Promise((r) => setTimeout(r, 20));

		expect(fetchMock).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});
});
