import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFrameResize } from './useFrameResize';

let observerCallback: () => void = () => {};
class FakeObserver {
  constructor(cb: () => void) {
    observerCallback = cb;
  }
  observe() {}
  disconnect() {}
}

let heights: number[];
const posted = vi.fn();
const realParent = Object.getOwnPropertyDescriptor(window, 'parent');
let frames: (() => void)[];

function Probe() {
  const ref = useRef<HTMLDivElement | null>(null);
  useFrameResize(ref);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        if (el) el.getBoundingClientRect = () => ({ height: heights[0] ?? 0 }) as DOMRect;
      }}
    />
  );
}
const flush = () => {
  const run = frames;
  frames = [];
  run.forEach((f) => f());
};
const embed = () =>
  Object.defineProperty(window, 'parent', { value: { postMessage: posted }, configurable: true });

beforeEach(() => {
  heights = [400];
  frames = [];
  posted.mockClear();
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (realParent) Object.defineProperty(window, 'parent', realParent);
  document.documentElement.style.overflow = '';
});

describe('useFrameResize', () => {
  it('does nothing when the page is not inside a frame', () => {
    render(<Probe />);
    expect(posted).not.toHaveBeenCalled();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('tells the parent the height, with nothing else in the message', () => {
    embed();
    render(<Probe />);
    expect(posted).toHaveBeenCalledTimes(1);
    expect(posted).toHaveBeenCalledWith({ type: 'jawab:resize', height: 400 }, '*');
    expect(document.documentElement.style.overflow).toBe('hidden');
  });

  it('sends again only when the height changed, and coalesces bursts into one frame', () => {
    embed();
    render(<Probe />);
    observerCallback();
    observerCallback();
    observerCallback();
    flush();
    expect(posted).toHaveBeenCalledTimes(1); // same height: nothing new
    heights = [520];
    observerCallback();
    observerCallback();
    flush();
    expect(posted).toHaveBeenCalledTimes(2);
    expect(posted).toHaveBeenLastCalledWith({ type: 'jawab:resize', height: 520 }, '*');
  });

  it('breaks a resize feedback loop (height flipping on every message) instead of spinning', () => {
    embed();
    render(<Probe />);
    for (let i = 0; i < 200; i++) {
      heights = [i % 2 === 0 ? 401 : 400];
      observerCallback();
      flush();
    }
    expect(posted.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it('caps the reported height and restores the page on unmount', () => {
    embed();
    heights = [999_999];
    const { unmount } = render(<Probe />);
    expect(posted).toHaveBeenCalledWith({ type: 'jawab:resize', height: 5000 }, '*');
    unmount();
    expect(document.documentElement.style.overflow).toBe('');
  });
});
