import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { GitHubApiModule } from './github-api.module.js';
import { GitHubConnectionController } from './github-connection.controller.js';
import { GitHubConnectionService } from './github-connection.service.js';
import { GitHubInstallationAuthorizationService } from './github-installation-authorization.service.js';

@Module({
  imports: [DatabaseModule, IdentityModule, GitHubApiModule],
  controllers: [GitHubConnectionController],
  providers: [GitHubConnectionService, GitHubInstallationAuthorizationService],
})
export class GitHubConnectionModule {}
