export function createTimedFetch(
  fetch: typeof globalThis.fetch,
  timeoutMs: number,
): typeof globalThis.fetch {
  return async (input, init) => {
    // RequestInit.signal overrides a Request's signal, including an explicit null.
    const callerSignal =
      init?.signal !== undefined
        ? init.signal
        : input instanceof Request
          ? input.signal
          : undefined;
    const signal = createTimeoutSignal(timeoutMs, callerSignal);
    return fetch(input, { ...init, signal });
  };
}

export function createTimeoutSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal | null,
): AbortSignal {
  return AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(callerSignal ? [callerSignal] : [])]);
}
