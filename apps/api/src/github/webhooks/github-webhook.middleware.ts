import { raw } from 'express';
import type { RequestHandler } from 'express';
import { recordOrEmpty } from '../../common/utils/record.util.js';

export const GITHUB_WEBHOOK_PATH = '/api/webhooks/github';
const parseRaw = raw({ type: 'application/json', limit: 1024 * 1024, inflate: false });

// Register before Nest's ordinary JSON middleware, without changing other routes.
export const githubWebhookBodyMiddleware: RequestHandler = (request, response, next) => {
  if (request.method !== 'POST') return next();
  response.setHeader('Cache-Control', 'no-store');
  const type = request.headers['content-type'];
  const encoding = request.headers['content-encoding'];
  if (
    typeof type !== 'string' ||
    !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(type) ||
    (encoding !== undefined && encoding.toLowerCase() !== 'identity')
  ) {
    response
      .status(415)
      .json({ statusCode: 415, message: 'Unsupported webhook content type or encoding.' });
    return;
  }
  parseRaw(request, response, (error?: unknown) => {
    if (error) {
      // body-parser errors may retain the submitted body. Never forward them to Nest's logger.
      const status = recordOrEmpty(error).type === 'entity.too.large' ? 413 : 400;
      response.status(status).json({ statusCode: status, message: 'Invalid webhook body.' });
      return;
    }
    // Empty requests have no parsed body. Keep the signature input unambiguous.
    if (request.body === undefined) request.body = Buffer.alloc(0);
    next();
  });
};
