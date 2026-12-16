import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';

// Mock SvelteKit's $app/navigation so we can assert redirects without a router
vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

// Mock echarts because jsdom does not implement HTMLCanvasElement rendering
vi.mock('echarts', () => ({
	init: vi.fn(() => ({
		setOption: vi.fn(),
		resize: vi.fn(),
		dispose: vi.fn(),
		on: vi.fn()
	}))
}));

import { goto } from '$app/navigation';
import { symbols } from '../../../symbols.svelte.js';
import { load } from './+page.js';
import BrowseSymbolPage from './+page.svelte';

function makeTestFirmware() {
	const fnMain = {
		name: 'main',
		file: '/src/app/main.c',
		symtype: 'fn',
		address: 0x1000,
		size: 128,
		secidx: 0,
		stack_size: 32,
		max_stack_size_callees: 64,
		stack_qualifiers: 'static',
		callers: [],
		callees: [{ dynamic: false, to: 0x1080 }]
	};

	const fnHelper = {
		name: 'helper_fn',
		file: '/src/app/helper.c',
		symtype: 'fn',
		address: 0x1080,
		size: 64,
		secidx: 0,
		stack_size: 16,
		max_stack_size_callees: 16,
		stack_qualifiers: 'static',
		callers: [{ from: 0x1000 }],
		callees: []
	};

	const varConfig = {
		name: 'g_config',
		file: '/src/app/config.c',
		symtype: 'var',
		address: 0x20000100,
		size: 8,
		secidx: 1,
		type: 'AppConfig',
		// 8 bytes: [0x01, 0x00, 0x00, 0x00, 0x2a, 0x00, 0x00, 0x00]
		staticInitData: btoa(String.fromCharCode(1, 0, 0, 0, 42, 0, 0, 0))
	};

	return {
		firmware_hash: 'test_hash_1',
		functions: [fnMain, fnHelper],
		variables: [varConfig],
		sections: [
			{ name: '.text', size: 1024 },
			{ name: '.data', size: 256 }
		],
		types: [
			{
				name: 'AppConfig',
				members: [
					{ name: 'enabled', byte_offset: 0, size: 4, is_pointer: false },
					{ name: 'threshold', byte_offset: 4, size: 4, is_pointer: false }
				]
			}
		],
		SymPathByAddr: {
			0x1000: '/src/app/main.c/main',
			0x1080: '/src/app/helper.c/helper_fn',
			0x20000100: '/src/app/config.c/g_config'
		},
		symPathByName: {
			'/src/app/main.c/main': fnMain,
			'/src/app/helper.c/helper_fn': fnHelper,
			'/src/app/config.c/g_config': varConfig
		}
	};
}

function setupSymbols(version = 'v1.0', fw = makeTestFirmware()) {
	symbols.symbols = { [version]: fw };
	symbols.selected_version = version;
	symbols.elfDataProvided = true;
}

describe('browse/[version]/[...symbol_name]/+page.js load()', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		symbols.symbols = {};
		symbols.elfDataProvided = false;
	});

	it('redirects to home when ELF data has not been provided', async () => {
		const result = await load({
			route: { id: '/browse/[version]/[...symbol_name]' },
			params: { version: 'v1.0', symbol_name: 'src/app' }
		});

		expect(goto).toHaveBeenCalledTimes(1);
		expect(goto).toHaveBeenCalledWith(expect.stringContaining('/#/'));
		expect(result).toBeUndefined();
	});

	it('returns params without redirecting when ELF data is loaded', async () => {
		setupSymbols();
		const params = { version: 'v1.0', symbol_name: 'src/app/main.c/main' };

		const result = await load({
			route: { id: '/browse/[version]/[...symbol_name]' },
			params
		});

		expect(goto).not.toHaveBeenCalled();
		expect(result).toEqual(params);
	});
});

describe('browse/[version]/[...symbol_name]/+page.svelte', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		setupSymbols();
		// FunctionSymbolPage optionally calls a global WASM helper `get_fn_calltree`
		globalThis.get_fn_calltree = vi.fn(() =>
			JSON.stringify({
				unresolved: [],
				branches: [],
				tree: {
					name: 'main',
					stack_size: 32,
					calls: []
				}
			})
		);
	});

	afterEach(() => {
		delete globalThis.get_fn_calltree;
	});

	it('renders the directory summary and SymbolTable when multiple symbols match', () => {
		render(BrowseSymbolPage, {
			props: {
				data: { version: 'v1.0', symbol_name: 'src/app' }
			}
		});

		// Breadcrumb shows parent link "src" and active item "app"
		const srcLink = screen.getByRole('link', { name: 'src' });
		expect(srcLink).toHaveAttribute('href', expect.stringContaining('/#/browse/v1.0/src'));
		expect(screen.getByText('app')).toBeInTheDocument();

		// Summary counts: 2 functions and 1 variable under /src/app
		expect(screen.getByText(/2 function and 1 variable symbols in this path/)).toBeInTheDocument();

		// SymbolTable renders all matching symbols
		expect(screen.getByText('main')).toBeInTheDocument();
		expect(screen.getByText('helper_fn')).toBeInTheDocument();
		expect(screen.getByText('g_config')).toBeInTheDocument();
	});

	it('renders all symbols when symbol_name is root ("/" or "")', () => {
		render(BrowseSymbolPage, {
			props: {
				data: { version: 'v1.0', symbol_name: '' }
			}
		});

		expect(screen.getByText(/2 function and 1 variable symbols in this path/)).toBeInTheDocument();
	});

	it('renders FunctionSymbolPage when path matches a single function', () => {
		render(BrowseSymbolPage, {
			props: {
				data: { version: 'v1.0', symbol_name: 'src/app/main.c/main' }
			}
		});

		// Breadcrumb parent links
		expect(screen.getByRole('link', { name: 'src' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'app' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'main.c' })).toBeInTheDocument();

		// FunctionSymbolPage details
		expect(screen.getByText('0x1000')).toBeInTheDocument();
		expect(screen.getByText(/128 bytes/)).toBeInTheDocument();
		expect(screen.getByText(/32 bytes - qualified as 'static'/)).toBeInTheDocument();
	});

	it('matches a single function by hex address', () => {
		render(BrowseSymbolPage, {
			props: {
				data: { version: 'v1.0', symbol_name: '0x1080' }
			}
		});

		// '0x1080' appears in both the active breadcrumb and the FunctionSymbolPage table
		expect(screen.getByRole('cell', { name: '0x1080' })).toBeInTheDocument();
		expect(screen.getByText(/64 bytes/)).toBeInTheDocument();
		expect(screen.getByText(/16 bytes - qualified as 'static'/)).toBeInTheDocument();
	});

	it('renders VariableSymbolPage when path matches a single variable', () => {
		render(BrowseSymbolPage, {
			props: {
				data: { version: 'v1.0', symbol_name: 'src/app/config.c/g_config' }
			}
		});

		// VariableSymbolPage details
		expect(screen.getByText('0x20000100')).toBeInTheDocument();
		expect(screen.getByText('8 bytes')).toBeInTheDocument();
		expect(screen.getByText('AppConfig')).toBeInTheDocument();
		expect(screen.getByText('.data')).toBeInTheDocument();

		// Struct member interpretation from staticInitData + VariableTypes
		expect(screen.getByText('Interpretation')).toBeInTheDocument();
		expect(screen.getByText('enabled')).toBeInTheDocument();
		expect(screen.getByText('threshold')).toBeInTheDocument();
		expect(screen.getByText('[42,0,0,0] - 0x2a')).toBeInTheDocument();
	});

	it('handles a non-matching path gracefully with 0 functions and 0 variables', () => {
		render(BrowseSymbolPage, {
			props: {
				data: { version: 'v1.0', symbol_name: 'does/not/exist' }
			}
		});

		expect(screen.getByText(/0 function and 0 variable symbols in this path/)).toBeInTheDocument();
	});
});
