import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { GitHubApiModule } from '../github/github-api.module.js';
import { CredentialService } from './credential.service.js';
import { IDENTITY_CONFIG, loadIdentityConfig } from './identity.config.js';
import { IdentityController } from './identity.controller.js';
import { SessionGuard, CsrfGuard } from './identity.guards.js';
import { OAuthService } from './oauth.service.js';
import { SessionService } from './session.service.js';
import { OAuthAttemptCleanupService } from './oauth-attempt-cleanup.service.js';
import { OAUTH_INITIATION_POLICY, oauthInitiationPolicy } from './oauth-initiation.config.js';
import { OAuthInitiationGuard } from './oauth-initiation.guard.js';

@Module({
  imports: [DatabaseModule, GitHubApiModule],
  controllers: [IdentityController],
  providers: [
    { provide: IDENTITY_CONFIG, useFactory: loadIdentityConfig },
    { provide: OAUTH_INITIATION_POLICY, useValue: oauthInitiationPolicy },
    OAuthInitiationGuard,
    OAuthAttemptCleanupService,
    CredentialService,
    SessionService,
    OAuthService,
    SessionGuard,
    CsrfGuard,
  ],
  exports: [IDENTITY_CONFIG, SessionService, SessionGuard, CsrfGuard],
})
export class IdentityModule {}
