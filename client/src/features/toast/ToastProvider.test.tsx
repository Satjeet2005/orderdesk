import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from './ToastProvider';
import { useToast } from './useToast';

function Trigger() {
  const { showToast } = useToast();
  return (
    <>
      <button onClick={() => showToast('Saved', 'success')}>ok</button>
      <button onClick={() => showToast('Failed', 'error')}>fail</button>
    </>
  );
}

const renderToasts = () => {
  const user = userEvent.setup();
  render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
  return user;
};

describe('ToastProvider', () => {
  it('has a polite live region that stays mounted and announces new toasts', async () => {
    const user = renderToasts();
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();

    await user.click(screen.getByText('ok'));
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Success: Saved');
  });

  it('shows the type as text, not colour alone', async () => {
    const user = renderToasts();
    await user.click(screen.getByText('fail'));
    expect(screen.getByRole('status')).toHaveTextContent('Error: Failed');
  });

  it('can be dismissed with its button', async () => {
    const user = renderToasts();
    await user.click(screen.getByText('ok'));
    await user.click(screen.getByRole('button', { name: /dismiss success notification/i }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('can be dismissed with the Escape key, newest first', async () => {
    const user = renderToasts();
    await user.click(screen.getByText('ok'));
    await user.click(screen.getByText('fail'));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('status')).toHaveTextContent('Success: Saved');
    expect(screen.getByRole('status')).not.toHaveTextContent('Failed');
  });

  it('gives every toast a unique id, even when messages repeat', async () => {
    const ids: number[] = [];
    function Collector() {
      const { showToast } = useToast();
      return <button onClick={() => ids.push(showToast('same'))}>go</button>;
    }
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <Collector />
      </ToastProvider>,
    );
    await user.click(screen.getByText('go'));
    await user.click(screen.getByText('go'));
    await user.click(screen.getByText('go'));
    expect(new Set(ids).size).toBe(3);
  });

  describe('auto-dismiss', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('removes a toast after 5 seconds, not before', () => {
      render(
        <ToastProvider>
          <Trigger />
        </ToastProvider>,
      );
      // fireEvent needs no timers (userEvent would wait on the frozen clock).
      fireEvent.click(screen.getByText('ok'));
      act(() => {
        vi.advanceTimersByTime(4900);
      });
      expect(screen.getByRole('status')).toHaveTextContent('Saved');
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });
  });
});
