import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { GitHubApiError } from '../github/github-api.error.js';
import { requestContext } from '../common/logging/request-context.js';

const knownErrorTypes = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'PrismaClientKnownRequestError',
  'PrismaClientUnknownRequestError',
  'PrismaClientInitializationError',
  'PrismaClientValidationError',
]);

function githubErrorStatus(error: GitHubApiError): number {
  switch (error.code) {
    case 'RATE_LIMITED':
      return 429;
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'UNAUTHORIZED':
      return error.credentialType === 'app' || error.credentialType === 'installation' ? 502 : 401;
    default:
      return 502;
  }
}

@Catch()
export class IdentityErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(IdentityErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    response.setHeader('Cache-Control', 'no-store');
    if (error instanceof HttpException) {
      response
        .status(error.getStatus())
        .json({ statusCode: error.getStatus(), message: error.message });
    } else if (error instanceof GitHubApiError) {
      const status = githubErrorStatus(error);
      if (error.retryAfterSeconds) response.setHeader('Retry-After', error.retryAfterSeconds);
      response
        .status(status)
        .json({ statusCode: status, code: error.code, message: error.message });
    } else {
      // Do not let Nest log raw Prisma/crypto errors, which may contain credentials or query data.
      this.logger.error({
        event: 'application.failure',
        requestId: requestContext.getStore()?.requestId,
        errorType:
          error instanceof Error && knownErrorTypes.has(error.name) ? error.name : 'UnknownError',
      });
      response.status(503).json({ statusCode: 503, message: 'Service temporarily unavailable.' });
    }
  }
}
