import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { OutboxModule } from '../../outbox/outbox.module.js';
import { GITHUB_WEBHOOK_CONFIG, loadGitHubWebhookConfig } from './github-webhook.config.js';
import { GitHubWebhookController } from './github-webhook.controller.js';
import { GitHubWebhookService } from './github-webhook.service.js';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [GitHubWebhookController],
  providers: [
    GitHubWebhookService,
    { provide: GITHUB_WEBHOOK_CONFIG, useFactory: loadGitHubWebhookConfig },
  ],
})
export class GitHubWebhookModule {}
