import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
class ResizeObserver { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver ||= ResizeObserver;
globalThis.DOMMatrixReadOnly ||= class { constructor() { this.m22 = 1; } };
Object.defineProperties(HTMLElement.prototype, {
  offsetWidth: { configurable: true, get() { return 200; } },
  offsetHeight: { configurable: true, get() { return 80; } },
});
if (typeof globalThis.localStorage?.clear !== 'function') {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key), clear: () => store.clear(),
  } });
}
window.matchMedia ||= (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
window.scrollTo ||= (() => {});
Element.prototype.scrollTo ||= (() => {});
Element.prototype.scrollIntoView ||= (() => {});
Element.prototype.animate ||= (() => ({ cancel() {}, finish() {} }));
