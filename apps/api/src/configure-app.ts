import type { INestApplication } from '@nestjs/common';
import { IDENTITY_CONFIG, type IdentityConfig } from './identity/identity.config.js';
import { requestLoggingMiddleware } from './common/logging/request-logging.middleware.js';
import {
  GITHUB_WEBHOOK_PATH,
  githubWebhookBodyMiddleware,
} from './github/webhooks/github-webhook.middleware.js';

export function configureApp(app: INestApplication): void {
  app.use(requestLoggingMiddleware);
  app.use(GITHUB_WEBHOOK_PATH, githubWebhookBodyMiddleware);
  app.setGlobalPrefix('api');
  const config = app.get<IdentityConfig>(IDENTITY_CONFIG);
  app.enableCors({
    origin: new URL(config.frontendUrl).origin,
    credentials: true,
    methods: ['GET', 'POST', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-FlowPilot-CSRF'],
    exposedHeaders: ['X-Request-ID'],
  });
}
