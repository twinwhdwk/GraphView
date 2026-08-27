import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import ColorGroupsPanel from '../ColorGroupsPanel.svelte';

describe('ColorGroupsPanel', () => {
	it('shows the toggle button without a count when there are no groups', () => {
		render(ColorGroupsPanel, { props: { colorGroups: [] } });
		expect(screen.getByRole('button', { name: '색상 그룹' })).toBeTruthy();
	});

	it('shows the group count in the toggle button label', () => {
		render(ColorGroupsPanel, { props: { colorGroups: [{ query: 'fruit', color: '#f2789a' }] } });
		expect(screen.getByRole('button', { name: '색상 그룹 (1)' })).toBeTruthy();
	});

	it('calls onToggleOpen when the toggle button is clicked', async () => {
		const onToggleOpen = vi.fn();
		render(ColorGroupsPanel, { props: { colorGroups: [], onToggleOpen } });
		await fireEvent.click(screen.getByRole('button', { name: '색상 그룹' }));
		expect(onToggleOpen).toHaveBeenCalled();
	});

	it('shows the empty hint only when open with no groups, and the popover only when open', () => {
		const { rerender } = render(ColorGroupsPanel, { props: { colorGroups: [], open: false } });
		expect(screen.queryByText(/검색어와 색을 짝지어/)).toBeNull();

		rerender({ colorGroups: [], open: true });
		expect(screen.getByText(/검색어와 색을 짝지어/)).toBeTruthy();
	});

	it('calls onAdd when "+ 그룹 추가" is clicked', async () => {
		const onAdd = vi.fn();
		render(ColorGroupsPanel, { props: { colorGroups: [], open: true, onAdd } });
		await fireEvent.click(screen.getByRole('button', { name: '+ 그룹 추가' }));
		expect(onAdd).toHaveBeenCalled();
	});

	it('calls onUpdate with the index and patch when the query input changes', async () => {
		const onUpdate = vi.fn();
		render(ColorGroupsPanel, {
			props: { colorGroups: [{ query: 'old', color: '#f2789a' }], open: true, onUpdate }
		});
		const input = screen.getByPlaceholderText('검색어 (제목/태그)');
		await fireEvent.input(input, { target: { value: 'new query' } });
		expect(onUpdate).toHaveBeenCalledWith(0, { query: 'new query' });
	});

	it('calls onRemove with the correct index when a group is deleted', async () => {
		const onRemove = vi.fn();
		render(ColorGroupsPanel, {
			props: {
				colorGroups: [
					{ query: 'first', color: '#f2789a' },
					{ query: 'second', color: '#c792ea' }
				],
				open: true,
				onRemove
			}
		});
		const deleteButtons = screen.getAllByRole('button', { name: '그룹 삭제' });
		await fireEvent.click(deleteButtons[1]);
		expect(onRemove).toHaveBeenCalledWith(1);
	});
});
