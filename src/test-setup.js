import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Node 25+ defines a global localStorage stub without methods when --localstorage-file
// is not passed, which can shadow jsdom's Storage. Provide a clean in-memory Storage.
function createMemoryStorage() {
	let store = new Map();
	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key) {
			const k = String(key);
			return store.has(k) ? store.get(k) : null;
		},
		key(index) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key) {
			store.delete(String(key));
		},
		setItem(key, value) {
			store.set(String(key), String(value));
		}
	};
}

if (typeof globalThis.localStorage?.getItem !== 'function') {
	const storage = createMemoryStorage();
	Object.defineProperty(globalThis, 'localStorage', {
		value: storage,
		configurable: true,
		writable: true
	});
	if (typeof window !== 'undefined') {
		Object.defineProperty(window, 'localStorage', {
			value: storage,
			configurable: true,
			writable: true
		});
	}
}

// jsdom does not implement ResizeObserver or window.matchMedia, which some UI
// components (e.g. svelte-select, sveltestrap) expect in a browser environment.
if (typeof globalThis.ResizeObserver === 'undefined') {
	globalThis.ResizeObserver = class ResizeObserver {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
}

if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
	Element.prototype.scrollIntoView = vi.fn();
}

if (typeof window !== 'undefined' && !window.matchMedia) {
	window.matchMedia = vi.fn().mockImplementation((query) => ({
		matches: false,
		media: query,
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn()
	}));
}

// Uint8Array.fromBase64 is native in Node 25+, polyfill for Node 20/22 LTS in CI
if (typeof Uint8Array.fromBase64 !== 'function') {
	Uint8Array.fromBase64 = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}
