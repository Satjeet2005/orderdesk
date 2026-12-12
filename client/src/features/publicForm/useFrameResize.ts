import { useEffect, type RefObject } from 'react';

export const RESIZE_MESSAGE = 'jawab:resize';
const MAX_HEIGHT = 5000;
const BURST_LIMIT = 10; // messages allowed per second: a loop breaker, never reached normally

// When the form is inside embed.js's iframe, tells the parent how tall the content is so the
// iframe can grow. The message holds ONLY the height (no personal data), so it is posted with
// targetOrigin "*" (the customer's site is unknown here). The receiver checks origin and source.
//
// Feedback-loop guards: we measure a wrapper whose height does not depend on the viewport, we
// coalesce observer callbacks into one animation frame, we skip heights we already sent, and we
// cap the rate. The page is also set to overflow hidden, so a scrollbar appearing and
// disappearing cannot change the layout width back and forth.
export function useFrameResize(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || window.parent === window) return;
    document.documentElement.style.overflow = 'hidden';

    let lastSent = -1;
    let frame = 0;
    const sentAt: number[] = [];

    const send = () => {
      frame = 0;
      const height = Math.min(MAX_HEIGHT, Math.ceil(el.getBoundingClientRect().height));
      if (height < 1 || height === lastSent) return;
      const now = Date.now();
      while (sentAt.length > 0 && now - (sentAt[0] ?? now) > 1000) sentAt.shift();
      if (sentAt.length >= BURST_LIMIT) return;
      sentAt.push(now);
      lastSent = height;
      window.parent.postMessage({ type: RESIZE_MESSAGE, height }, '*');
    };

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (frame === 0) frame = requestAnimationFrame(send);
          });
    observer?.observe(el);
    send();
    return () => {
      observer?.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
      document.documentElement.style.overflow = '';
    };
  }, [ref]);
}
