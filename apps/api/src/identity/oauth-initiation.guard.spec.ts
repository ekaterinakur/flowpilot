import type { ExecutionContext } from '@nestjs/common';
import { OAuthInitiationGuard } from './oauth-initiation.guard.js';
import type { OAuthInitiationPolicy } from './oauth-initiation.config.js';

describe('OAuth initiation rate limiting', () => {
  const policy: OAuthInitiationPolicy = {
    limit: 2,
    globalLimit: 3,
    windowMs: 60_000,
    maxPeers: 10,
  };
  let guard: OAuthInitiationGuard;
  let setHeader: ReturnType<typeof vi.fn>;
  function context(peer = '127.0.0.1', forwardedFor = 'untrusted'): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          socket: { remoteAddress: peer },
          headers: { 'x-forwarded-for': forwardedFor },
        }),
        getResponse: () => ({ setHeader }),
      }),
    } as ExecutionContext;
  }
  beforeEach(() => {
    vi.useFakeTimers();
    guard = new OAuthInitiationGuard(policy);
    setHeader = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces the peer limit, preserves the quota on rejection, and reports remaining time', () => {
    expect(guard.canActivate(context())).toBe(true);
    expect(guard.canActivate(context())).toBe(true);
    expect(() => guard.canActivate(context())).toThrow('Too many authorization requests.');
    expect(setHeader).toHaveBeenLastCalledWith('Retry-After', '60');
    vi.advanceTimersByTime(1000);
    expect(() => guard.canActivate(context())).toThrow();
    expect(setHeader).toHaveBeenLastCalledWith('Retry-After', '59');
    vi.advanceTimersByTime(59_000);
    expect(guard.canActivate(context())).toBe(true);
  });
  it('does not trust forwarded headers to reset the peer quota', () => {
    guard.canActivate(context('127.0.0.1', '192.0.2.1'));
    guard.canActivate(context('127.0.0.1', '192.0.2.2'));
    expect(() => guard.canActivate(context('127.0.0.1', '192.0.2.3'))).toThrow();
  });
  it('bounds aggregate initiation across changing peer addresses', () => {
    for (const peer of ['192.0.2.1', '192.0.2.2', '192.0.2.3']) guard.canActivate(context(peer));
    expect(() => guard.canActivate(context('192.0.2.4'))).toThrow();
  });
  it('reserves concurrent requests before any asynchronous work', async () => {
    const outcomes = await Promise.allSettled(
      Array.from({ length: 20 }, async () => guard.canActivate(context())),
    );
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(2);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(18);
  });
  it('fails closed at the memory bound without evicting active quotas, then releases expired entries', () => {
    guard = new OAuthInitiationGuard({ ...policy, limit: 1, globalLimit: 100, maxPeers: 2 });
    guard.canActivate(context('192.0.2.1'));
    guard.canActivate(context('192.0.2.2'));
    expect(() => guard.canActivate(context('192.0.2.3'))).toThrow();
    expect(() => guard.canActivate(context('192.0.2.1'))).toThrow();
    vi.advanceTimersByTime(60_000);
    expect(guard.canActivate(context('192.0.2.3'))).toBe(true);
  });
});
