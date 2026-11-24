import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { requestContext } from '../../common/logging/request-context.js';

const publicErrors: Record<number, string> = {
  400: 'Invalid webhook payload or headers.',
  401: 'Invalid webhook signature.',
  409: 'Conflicting webhook delivery.',
};

@Catch()
export class GitHubWebhookErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(GitHubWebhookErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const candidate = error instanceof HttpException ? error.getStatus() : 503;
    const status = publicErrors[candidate] ? candidate : 503;
    if (status === 503)
      this.logger.error({
        event: 'webhook.persistence_failed',
        requestId: requestContext.getStore()?.requestId,
      });
    response.setHeader('Cache-Control', 'no-store');
    response.status(status).json({
      statusCode: status,
      message: publicErrors[status] ?? 'Webhook persistence temporarily unavailable.',
    });
  }
}
