import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { HealthModule } from './health/health.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { GitHubConnectionModule } from './github/github-connection.module.js';
import { GitHubWebhookModule } from './github/webhooks/github-webhook.module.js';

@Module({
  imports: [HealthModule, IdentityModule, GitHubConnectionModule, GitHubWebhookModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
