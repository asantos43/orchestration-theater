// SPDX-License-Identifier: MPL-2.0
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HEARTBEAT_LOGGER, withHeartbeat, type RelatedNotification } from './heartbeat.js';

afterEach(() => {
  vi.useRealTimers();
});

function request(progressToken?: string | number): {
  sent: RelatedNotification[];
  req: Parameters<typeof withHeartbeat>[0];
} {
  const sent: RelatedNotification[] = [];
  return {
    sent,
    req: {
      ...(progressToken === undefined ? {} : { _meta: { progressToken } }),
      notify: (notification) => {
        sent.push(notification);
        return Promise.resolve();
      },
    },
  };
}

/** A work that ends after `ms` of fake time. */
function slow(ms: number): () => Promise<string> {
  return () =>
    new Promise((resolve) => {
      setTimeout(() => {
        resolve('done');
      }, ms);
    });
}

describe('withHeartbeat (#563)', () => {
  it('sends notifications/progress with the token at each interval while the work lasts', async () => {
    vi.useFakeTimers();
    const { sent, req } = request('tok-1');
    const result = withHeartbeat(req, { mode: 'auto', intervalMs: 1000 }, 'consult', slow(3500));
    await vi.advanceTimersByTimeAsync(3500);
    await expect(result).resolves.toBe('done');
    expect(sent).toHaveLength(3);
    expect(sent[0]).toEqual({
      method: 'notifications/progress',
      params: { progressToken: 'tok-1', progress: 1, message: 'consult is still running (1s)' },
    });
    expect(sent.map((n) => n.params?.progress)).toEqual([1, 2, 3]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(3);
  });

  it('auto without a token sends notifications/message; progress without a token sends nothing', async () => {
    vi.useFakeTimers();
    const auto = request();
    const a = withHeartbeat(auto.req, { mode: 'auto', intervalMs: 1000 }, 'consult', slow(1500));
    const only = request();
    const p = withHeartbeat(
      only.req,
      { mode: 'progress', intervalMs: 1000 },
      'consult',
      slow(1500),
    );
    await vi.advanceTimersByTimeAsync(1500);
    await expect(a).resolves.toBe('done');
    await expect(p).resolves.toBe('done');
    expect(auto.sent).toEqual([
      {
        method: 'notifications/message',
        params: { level: 'info', logger: HEARTBEAT_LOGGER, data: 'consult is still running (1s)' },
      },
    ]);
    expect(only.sent).toEqual([]);
  });

  it('off, no request or a fast work send nothing', async () => {
    vi.useFakeTimers();
    const off = request('t');
    const o = withHeartbeat(off.req, { mode: 'off', intervalMs: 1000 }, 'x', slow(5000));
    const none = withHeartbeat(undefined, { mode: 'auto', intervalMs: 1000 }, 'x', slow(5000));
    const fast = request('t');
    const f = withHeartbeat(fast.req, { mode: 'auto', intervalMs: 1000 }, 'x', slow(10));
    await vi.advanceTimersByTimeAsync(5000);
    await expect(Promise.all([o, none, f])).resolves.toEqual(['done', 'done', 'done']);
    expect(off.sent).toEqual([]);
    expect(fast.sent).toEqual([]);
  });

  it('a failed notification goes to onError and the work still answers; a failed work stops the beat', async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const notify = vi.fn(() => Promise.reject(new Error('closed')));
    const ok = withHeartbeat(
      { _meta: { progressToken: 1 }, notify },
      { mode: 'auto', intervalMs: 1000 },
      'x',
      slow(2500),
      (error) => errors.push(error),
    );
    await vi.advanceTimersByTimeAsync(2500);
    await expect(ok).resolves.toBe('done');
    expect(errors).toHaveLength(2);
    const failing = withHeartbeat(
      { _meta: { progressToken: 1 }, notify },
      { mode: 'auto', intervalMs: 1000 },
      'x',
      () => Promise.reject(new Error('boom')),
    );
    await expect(failing).rejects.toThrow('boom');
    notify.mockClear();
    await vi.advanceTimersByTimeAsync(3000);
    expect(notify).not.toHaveBeenCalled();
  });
});
