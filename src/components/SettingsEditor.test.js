import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import SettingsEditor from './SettingsEditor.svelte';
import { symbols } from '../routes/symbols.svelte.js';
import * as helpers from '../routes/helpers.js';

/**
 * Helper to build a minimal, realistic firmware symbol dataset matching the
 * shape expected by SettingsEditor and the rest of the app.
 */
function makeFirmwareData({ firmwareHash = 'hash_v1', functions = [], variables = [] } = {}) {
	return {
		firmware_hash: firmwareHash,
		functions,
		variables
	};
}

function resetSymbols(newSymbols = {}) {
	symbols.symbols = newSymbols;
	symbols.symbolLinks = [];
	symbols.selected_version = null;
	symbols.selected_versions_to_compare = null;
	symbols.elfDataProvided = Object.keys(newSymbols).length > 0;
}

describe('SettingsEditor', () => {
	beforeEach(() => {
		localStorage.clear();
		resetSymbols({});
		vi.restoreAllMocks();
		// Stub window.alert so validation alerts don't throw in jsdom
		vi.spyOn(window, 'alert').mockImplementation(() => {});
	});

	it('renders without crashing when no firmware symbols are loaded', () => {
		render(SettingsEditor);

		expect(screen.getByText('pexplorer setting:')).toBeInTheDocument();
		expect(screen.getByText('Threads:')).toBeInTheDocument();
		expect(screen.getByText('Resolve dynamic calls')).toBeInTheDocument();
		expect(screen.getByText(/0 out of 0 functions have dynamic calls/)).toBeInTheDocument();
	});

	it('displays accurate static, dynamic, resolved, and unresolved call counts', () => {
		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: 'fw_abc',
				functions: [
					{
						name: 'main',
						address: 0x1000,
						callees: [
							{ dynamic: false, to: 0x1020 },
							{ dynamic: true, to: 0x1040 } // resolved dynamic call
						]
					},
					{
						name: 'work_handler',
						address: 0x1020,
						callees: [
							{ dynamic: true }, // unresolved dynamic call (no 'to')
							{ dynamic: true } // second unresolved dynamic call
						]
					},
					{
						name: 'leaf_fn',
						address: 0x1040
						// no callees property at all
					}
				]
			})
		});

		render(SettingsEditor);

		// 1 function ('work_handler') out of 3 has unresolved dynamic calls
		// 1 static call, 3 total dynamic calls, 1/3 resolved, 2 unresolved
		expect(screen.getByText(/1 out of 3 functions have dynamic calls/)).toBeInTheDocument();
		expect(screen.getByText(/There are 1\s+static and 3 dynamic calls/)).toBeInTheDocument();
		expect(
			screen.getByText(/1\/3 are resolved with at least one call candidate and 2\s+unresolved calls/)
		).toBeInTheDocument();
	});

	it('restores saved threads and dynamic calls from localStorage on mount', async () => {
		const fwHash = 'fw_saved_123';
		localStorage.setItem(
			helpers.local_storage_key,
			JSON.stringify({
				[fwHash]: {
					threads: [
						{ thread_entry_name: 'worker_thread', stack_variable_name: 'worker_stack' },
						{ thread_entry_name: 'idle_thread', size: 512 }
					],
					dynamic_calls: [{ from: 'work_handler', to: 'leaf_fn' }]
				}
			})
		);

		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: fwHash,
				functions: [
					{ name: 'worker_thread', address: 0x1000 },
					{ name: 'idle_thread', address: 0x1010 },
					{ name: 'work_handler', address: 0x1020, callees: [{ dynamic: true }] },
					{ name: 'leaf_fn', address: 0x1040 }
				],
				variables: [{ name: 'worker_stack', address: 0x20000000, size: 2048 }]
			})
		});

		render(SettingsEditor);

		// Threads table shows restored threads and resolves stack size from variables
		expect(await screen.findByText('worker_thread')).toBeInTheDocument();
		expect(screen.getByText('worker_stack')).toBeInTheDocument();
		expect(screen.getByText('2048')).toBeInTheDocument();
		expect(screen.getByText('idle_thread')).toBeInTheDocument();
		expect(screen.getByText('512')).toBeInTheDocument();

		// Dynamic calls table shows restored dynamic call
		expect(screen.getByText('work_handler')).toBeInTheDocument();
		expect(screen.getByText('leaf_fn')).toBeInTheDocument();
	});

	it('deletes a thread row and updates localStorage', async () => {
		const fwHash = 'fw_del_thread';
		localStorage.setItem(
			helpers.local_storage_key,
			JSON.stringify({
				[fwHash]: {
					threads: [{ thread_entry_name: 'worker_thread', size: 1024 }],
					dynamic_calls: []
				}
			})
		);

		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: fwHash,
				functions: [{ name: 'worker_thread', address: 0x1000 }]
			})
		});

		render(SettingsEditor);

		const threadCell = await screen.findByText('worker_thread');
		const row = threadCell.closest('tr');
		const deleteButton = within(row).getByRole('button');

		await fireEvent.click(deleteButton);

		expect(screen.queryByText('worker_thread')).not.toBeInTheDocument();
		const stored = JSON.parse(localStorage.getItem(helpers.local_storage_key));
		expect(stored[fwHash].threads).toEqual([]);
	});

	it('deletes a dynamic call row and updates localStorage', async () => {
		const fwHash = 'fw_del_dyncall';
		localStorage.setItem(
			helpers.local_storage_key,
			JSON.stringify({
				[fwHash]: {
					threads: [],
					dynamic_calls: [{ from: 'caller_fn', to: 'callee_fn' }]
				}
			})
		);

		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: fwHash,
				functions: [
					{ name: 'caller_fn', address: 0x1000, callees: [{ dynamic: true }] },
					{ name: 'callee_fn', address: 0x1020 }
				]
			})
		});

		render(SettingsEditor);

		const fromCell = await screen.findByText('caller_fn');
		const row = fromCell.closest('tr');
		const deleteButton = within(row).getByRole('button');

		await fireEvent.click(deleteButton);

		expect(screen.queryByText('caller_fn')).not.toBeInTheDocument();
		const stored = JSON.parse(localStorage.getItem(helpers.local_storage_key));
		expect(stored[fwHash].dynamic_calls).toEqual([]);
	});

	it('alerts when trying to add a thread or dynamic call without required selections', async () => {
		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: 'fw_validate',
				functions: [{ name: 'main', address: 0x1000 }]
			})
		});

		render(SettingsEditor);

		await fireEvent.click(screen.getByRole('button', { name: 'Add thread' }));
		expect(window.alert).toHaveBeenCalledWith('Add missing selected_thread_entry');

		await fireEvent.click(screen.getByRole('button', { name: 'Add dynamic call' }));
		expect(window.alert).toHaveBeenCalledWith('Add missing selected_call_from');
	});

	it('switches between firmware versions and updates displayed stats and settings', async () => {
		localStorage.setItem(
			helpers.local_storage_key,
			JSON.stringify({
				hash_v1: {
					threads: [{ thread_entry_name: 'thread_v1', size: 256 }],
					dynamic_calls: []
				},
				hash_v2: {
					threads: [{ thread_entry_name: 'thread_v2', size: 512 }],
					dynamic_calls: []
				}
			})
		);

		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: 'hash_v1',
				functions: [{ name: 'fn_a', address: 0x1000 }]
			}),
			'v2.0': makeFirmwareData({
				firmwareHash: 'hash_v2',
				functions: [
					{ name: 'fn_b', address: 0x2000, callees: [{ dynamic: true }] },
					{ name: 'fn_c', address: 0x2020 }
				]
			})
		});

		render(SettingsEditor);

		expect(await screen.findByText('thread_v1')).toBeInTheDocument();
		expect(screen.getByText(/0 out of 1 functions have dynamic calls/)).toBeInTheDocument();

		const select = screen.getByRole('combobox');
		await fireEvent.change(select, { target: { value: 'v2.0' } });

		expect(await screen.findByText('thread_v2')).toBeInTheDocument();
		expect(screen.queryByText('thread_v1')).not.toBeInTheDocument();
		expect(screen.getByText(/1 out of 2 functions have dynamic calls/)).toBeInTheDocument();
	});

	it('triggers a JSON file download when clicking Download settings', async () => {
		const fwHash = 'fw_dl';
		localStorage.setItem(
			helpers.local_storage_key,
			JSON.stringify({
				[fwHash]: {
					threads: [{ thread_entry_name: 'main_thread', size: 1024 }],
					dynamic_calls: [{ from: 'dispatch', to: 'handler_a' }]
				}
			})
		);

		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: fwHash,
				functions: [{ name: 'dispatch', address: 0x1000 }]
			})
		});

		const downloadSpy = vi.spyOn(helpers, 'download').mockImplementation(() => {});

		render(SettingsEditor);

		await fireEvent.click(screen.getByRole('button', { name: 'Download settings' }));

		expect(downloadSpy).toHaveBeenCalledTimes(1);
		const [filename, content] = downloadSpy.mock.calls[0];
		expect(filename).toBe('pexplorer-v1.0.json');
		const parsed = JSON.parse(content);
		expect(parsed.threads).toEqual([{ thread_entry_name: 'main_thread', size: 1024 }]);
		expect(parsed.dynamic_calls).toEqual([{ caller: 'dispatch', callees: ['handler_a'] }]);
	});

	it('adds a thread with a stack variable via the dropdowns and persists to localStorage', async () => {
		const fwHash = 'fw_add_thread';
		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: fwHash,
				functions: [{ name: 'sensor_task', address: 0x1000 }],
				variables: [{ name: 'sensor_stack', address: 0x20000000, size: 4096 }]
			})
		});

		const { container } = render(SettingsEditor);

		// The first table is Threads; its last row has two svelte-select inputs
		const tables = container.querySelectorAll('table');
		const threadInputs = tables[0].querySelectorAll('.svelte-select input[type="text"]');

		// Open thread entry dropdown (ArrowDown opens svelte-select) and select 'sensor_task'
		await fireEvent.focus(threadInputs[0]);
		await fireEvent.keyDown(threadInputs[0], { key: 'ArrowDown' });
		await fireEvent.click(await screen.findByText('sensor_task'));

		// Open stack variable dropdown and select 'sensor_stack'
		await fireEvent.focus(threadInputs[1]);
		await fireEvent.keyDown(threadInputs[1], { key: 'ArrowDown' });
		await fireEvent.click(await screen.findByText('sensor_stack'));

		await fireEvent.click(screen.getByRole('button', { name: 'Add thread' }));

		expect(await screen.findByText('4096')).toBeInTheDocument();
		const stored = JSON.parse(localStorage.getItem(helpers.local_storage_key));
		expect(stored[fwHash].threads).toEqual([
			{ thread_entry_name: 'sensor_task', stack_variable_name: 'sensor_stack' }
		]);
	});

	it('adds a dynamic call via the dropdowns, resolves the call, and persists to localStorage', async () => {
		const fwHash = 'fw_add_dyncall';
		resetSymbols({
			'v1.0': makeFirmwareData({
				firmwareHash: fwHash,
				functions: [
					{ name: 'dispatcher', address: 0x1000, callees: [{ dynamic: true }] },
					{ name: 'target_cb', address: 0x1040 }
				]
			})
		});

		const { container } = render(SettingsEditor);

		// Initially 0/1 resolved
		expect(screen.getByText(/0\/1 are resolved/)).toBeInTheDocument();

		// The second table is Dynamic Calls; its last row has From and To svelte-select inputs
		const tables = container.querySelectorAll('table');
		const callInputs = tables[1].querySelectorAll('.svelte-select input[type="text"]');

		await fireEvent.focus(callInputs[0]);
		await fireEvent.keyDown(callInputs[0], { key: 'ArrowDown' });
		await fireEvent.click(await screen.findByText('dispatcher'));

		await fireEvent.focus(callInputs[1]);
		await fireEvent.keyDown(callInputs[1], { key: 'ArrowDown' });
		await fireEvent.click(await screen.findByText('target_cb'));

		await fireEvent.click(screen.getByRole('button', { name: 'Add dynamic call' }));

		// The call is persisted in localStorage, linked on the caller symbol, and shown in the table
		const stored = JSON.parse(localStorage.getItem(helpers.local_storage_key));
		expect(stored[fwHash].dynamic_calls).toEqual([{ from: 'dispatcher', to: 'target_cb' }]);
		expect(symbols.symbols['v1.0'].functions[0].callees[0].to).toBe(0x1040);
		expect(symbols.symbols['v1.0'].functions[0].callees[0].to_function_name).toBe('target_cb');
		expect(within(tables[1]).getByRole('cell', { name: 'dispatcher' })).toBeInTheDocument();
		expect(within(tables[1]).getByRole('cell', { name: 'target_cb' })).toBeInTheDocument();
	});
});
