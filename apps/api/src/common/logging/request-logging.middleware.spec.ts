import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { requestContext } from './request-context.js';
import { requestLoggingMiddleware } from './request-logging.middleware.js';

function fixture(route = '/api/workspaces/:workspaceId/github/installations') {
  const request = {
    method: 'GET',
    route: { path: route },
    originalUrl: '/api/workspaces/private-id/github/installations?code=secret-code',
    headers: {
      cookie: 'secret-cookie',
      authorization: 'secret-token',
      'x-request-id': 'spoofed-id',
    },
    body: { client_secret: 'secret-body' },
  };
  const response = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headersSent: false,
    writableFinished: false,
    setHeader: vi.fn(),
  });
  return { request, response };
}

describe('HTTP request logging', () => {
  const info = vi.fn();
  const warn = vi.fn();
  const error = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Logger.prototype, 'log').mockImplementation(info);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(warn);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(error);
  });
  afterEach(() => vi.restoreAllMocks());

  it('returns a fresh request ID and logs a route template once without request secrets', () => {
    const { request, response } = fixture();
    let requestId: string | undefined;
    requestLoggingMiddleware(request as unknown as Request, response as unknown as Response, () => {
      requestId = requestContext.getStore()?.requestId;
    });
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.setHeader).toHaveBeenCalledWith('X-Request-ID', requestId);
    response.emit('finish');
    response.emit('close');
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0][0]).toMatchObject({
      event: 'http.request',
      requestId,
      statusCode: 200,
      outcome: 'completed',
      route: '/api/workspaces/:workspaceId/github/installations',
      durationMs: expect.any(Number),
    });
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/private-id|secret-|spoofed-id/);
    expect(response.listenerCount('finish') + response.listenerCount('close')).toBe(0);
    expect(requestContext.getStore()).toBeUndefined();
  });

  it('keeps concurrent async request contexts isolated', async () => {
    const execute = (delay: number) => {
      const { request, response } = fixture();
      let operation!: Promise<string>;
      requestLoggingMiddleware(
        request as unknown as Request,
        response as unknown as Response,
        () => {
          const initial = requestContext.getStore()!.requestId;
          operation = (async () => {
            await new Promise<void>((resolve) => setTimeout(resolve, delay));
            expect(requestContext.getStore()?.requestId).toBe(initial);
            response.emit('finish');
            return initial;
          })();
        },
      );
      return operation;
    };
    const [first, second] = await Promise.all([execute(10), execute(1)]);
    expect(first).not.toBe(second);
    expect(requestContext.getStore()).toBeUndefined();
  });

  it('records an interrupted response once without inventing a successful status', () => {
    const { request, response } = fixture();
    requestLoggingMiddleware(
      request as unknown as Request,
      response as unknown as Response,
      () => {},
    );
    response.emit('close');
    response.emit('finish');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatchObject({ outcome: 'aborted', statusCode: null });
    expect(info).not.toHaveBeenCalled();
  });

  it.each(['/api/health', '/api/health/ready'])(
    'suppresses successful %s probes but records failures',
    (route) => {
      const success = fixture(route);
      requestLoggingMiddleware(
        success.request as unknown as Request,
        success.response as unknown as Response,
        () => {},
      );
      success.response.emit('finish');
      expect(info).not.toHaveBeenCalled();
      const failure = fixture(route);
      failure.response.statusCode = 503;
      requestLoggingMiddleware(
        failure.request as unknown as Request,
        failure.response as unknown as Response,
        () => {},
      );
      failure.response.emit('finish');
      expect(error.mock.calls[0][0]).toMatchObject({ route, statusCode: 503 });
    },
  );

  it('uses a fixed fallback for unmatched routes and warns for client errors', () => {
    const { response } = fixture();
    response.statusCode = 404;
    requestLoggingMiddleware(
      { method: 'GET', originalUrl: '/secret-path?token=secret' } as Request,
      response as unknown as Response,
      () => {},
    );
    response.emit('finish');
    expect(warn.mock.calls[0][0]).toMatchObject({ route: 'unmatched', statusCode: 404 });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
  });
});
