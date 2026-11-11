import { createTimedFetch } from './timed-fetch.js';

describe('createTimedFetch', () => {
  let transport: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      const controller = new AbortController();
      setTimeout(
        () => controller.abort(new DOMException('Request timed out', 'TimeoutError')),
        milliseconds,
      );
      return controller.signal;
    });
    transport = vi.fn<typeof globalThis.fetch>();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function hangUntilAborted(): void {
    transport.mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) reject(signal.reason);
          else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
  }

  it('forwards the request and options and returns the original response', async () => {
    const response = new Response('ok');
    transport.mockResolvedValueOnce(response);
    const options = { method: 'POST', headers: { 'x-example': 'fixture' }, body: 'example' };

    await expect(createTimedFetch(transport, 1000)('https://example.com', options)).resolves.toBe(
      response,
    );
    expect(transport).toHaveBeenCalledWith('https://example.com', {
      ...options,
      signal: expect.any(AbortSignal),
    });
  });

  it('aborts a pending request at the configured deadline with a native timeout error', async () => {
    hangUntilAborted();
    const result = expect(
      createTimedFetch(transport, 1000)('https://example.com'),
    ).rejects.toMatchObject({ name: 'TimeoutError' });

    await vi.advanceTimersByTimeAsync(999);
    expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;
  });

  it('preserves caller cancellation and its original reason', async () => {
    hangUntilAborted();
    const controller = new AbortController();
    const reason = new Error('Caller cancelled');
    const result = expect(
      createTimedFetch(transport, 1000)('https://example.com', { signal: controller.signal }),
    ).rejects.toBe(reason);

    controller.abort(reason);
    await result;
  });

  it('preserves an already-aborted caller signal', async () => {
    hangUntilAborted();
    const reason = new DOMException('Already cancelled', 'AbortError');
    await expect(
      createTimedFetch(transport, 1000)('https://example.com', {
        signal: AbortSignal.abort(reason),
      }),
    ).rejects.toBe(reason);
  });

  it('preserves cancellation supplied through a Request object', async () => {
    hangUntilAborted();
    const controller = new AbortController();
    const request = new Request('https://example.com', { signal: controller.signal });
    const reason = new Error('Request cancelled');
    const result = expect(createTimedFetch(transport, 1000)(request)).rejects.toBe(reason);

    controller.abort(reason);
    await result;
  });

  it.each(['signal', 'null'] as const)(
    'allows RequestInit.%s to override a Request signal',
    async (override) => {
      const requestController = new AbortController();
      const initController = new AbortController();
      const request = new Request('https://example.com', { signal: requestController.signal });
      transport.mockResolvedValueOnce(new Response('ok'));

      await createTimedFetch(transport, 1000)(request, {
        signal: override === 'signal' ? initController.signal : null,
      });
      const signal = transport.mock.calls[0][1]?.signal;
      requestController.abort();
      expect(signal?.aborted).toBe(false);
      if (override === 'signal') {
        initController.abort();
        expect(signal?.aborted).toBe(true);
      }
    },
  );

  it('does not abort the caller controller when its own timeout expires', async () => {
    hangUntilAborted();
    const controller = new AbortController();
    const result = expect(
      createTimedFetch(transport, 1000)('https://example.com', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });

    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(controller.signal.aborted).toBe(false);
  });

  it('forwards non-cancellation failures unchanged', async () => {
    const error = new TypeError('Network unavailable');
    transport.mockRejectedValueOnce(error);
    await expect(createTimedFetch(transport, 1000)('https://example.com')).rejects.toBe(error);
  });
});
