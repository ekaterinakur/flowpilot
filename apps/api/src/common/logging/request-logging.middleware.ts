import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { recordOrEmpty } from '../utils/record.util.js';
import { requestContext } from './request-context.js';

const logger = new Logger('HttpRequest');
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const healthRoutes = new Set(['/api/health', '/api/health/ready']);

export function requestLoggingMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  // Always create a server-owned ID; untrusted headers cannot spoof correlation.
  const requestId = randomUUID();
  const started = performance.now();
  response.setHeader('X-Request-ID', requestId);
  requestContext.run({ requestId }, () => {
    let recorded = false;
    const record = (outcome: 'completed' | 'aborted') => {
      if (recorded) return;
      recorded = true;
      response.off('finish', finish);
      response.off('close', close);
      // Express supplies the matched route template. Never fall back to a raw URL.
      const path: unknown = recordOrEmpty(request.route).path;
      const route = typeof path === 'string' ? path : 'unmatched';
      const statusCode =
        outcome === 'completed' || response.headersSent ? response.statusCode : null;
      if (
        outcome === 'completed' &&
        statusCode !== null &&
        statusCode < 400 &&
        healthRoutes.has(route)
      )
        return;
      const entry = {
        event: 'http.request',
        requestId,
        method: methods.has(request.method) ? request.method : 'OTHER',
        route,
        statusCode,
        outcome,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
      };
      if (outcome === 'aborted') logger.warn(entry);
      else if (statusCode !== null && statusCode >= 500) logger.error(entry);
      else if (statusCode !== null && statusCode >= 400) logger.warn(entry);
      else logger.log(entry);
    };
    const finish = () => record('completed');
    const close = () => record(response.writableFinished ? 'completed' : 'aborted');
    response.once('finish', finish);
    response.once('close', close);
    next();
  });
}
