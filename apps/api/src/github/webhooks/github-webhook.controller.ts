import {
  BadRequestException,
  Controller,
  Inject,
  Post,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { GitHubWebhookService } from './github-webhook.service.js';
import { GitHubWebhookErrorFilter } from './github-webhook-error.filter.js';

@Controller('webhooks/github')
@UseFilters(GitHubWebhookErrorFilter)
export class GitHubWebhookController {
  constructor(@Inject(GitHubWebhookService) private readonly webhooks: GitHubWebhookService) {}

  @Post()
  async receive(@Req() request: Request, @Res() response: Response): Promise<void> {
    if (!Buffer.isBuffer(request.body)) throw new BadRequestException();
    const result = await this.webhooks.receive(request.headers, request.body);
    response.setHeader('Cache-Control', 'no-store');
    response.status(result.statusCode).json({ status: result.status });
  }
}
