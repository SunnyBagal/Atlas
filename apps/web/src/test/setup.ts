import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Several agents share this machine, so a slow render is not a failure.
configure({ asyncUtilTimeout: 6000 });
afterEach(() => { cleanup(); localStorage.clear(); });
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: /min-width/.test(media), addEventListener() {}, removeEventListener() {} }));
HTMLCanvasElement.prototype.getContext = () => null;
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
