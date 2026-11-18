import {
  Inject,
  Injectable,
  BadRequestException,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { GitHubApiAdapter } from '../github/github-api.adapter.js';
import { GITHUB_CONFIG, type GitHubConfig } from '../github/github.config.js';
import { CredentialService } from './credential.service.js';
import { opaqueTokenPattern, randomToken, tokenHash } from './token.util.js';
import { IDENTITY_CONFIG, OAUTH_ATTEMPT_TTL_MS, type IdentityConfig } from './identity.config.js';
import { SessionService } from './session.service.js';
import type { PreviousSession } from './session.types.js';
import type { ConsumedOAuthCallback } from './oauth.types.js';
import { OAuthAttemptCleanupService } from './oauth-attempt-cleanup.service.js';
import { oauthCallbackSchema } from './oauth.schemas.js';

const GITHUB_AUTHORIZATION_URL = 'https://github.com/login/oauth/authorize';

@Injectable()
export class OAuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(GitHubApiAdapter) private readonly github: GitHubApiAdapter,
    @Inject(CredentialService) private readonly credentials: CredentialService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(OAuthAttemptCleanupService) private readonly cleanup: OAuthAttemptCleanupService,
    @Inject(GITHUB_CONFIG) private readonly githubConfig: GitHubConfig,
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}

  async start(previousToken?: string) {
    await this.cleanup.run();
    const state = randomToken();
    const browserBinding = randomToken();
    const verifier = randomToken();
    let sessionId: string | undefined;
    if (previousToken) {
      try {
        sessionId = (await this.sessions.authenticate(previousToken)).sessionId;
      } catch (error) {
        if (!(error instanceof UnauthorizedException)) throw error;
      }
    }
    await this.prisma.oAuthAttempt.create({
      data: {
        stateHash: tokenHash(state),
        browserBindingHash: tokenHash(browserBinding),
        purpose: 'LOGIN',
        sessionId,
        pkceVerifierEncrypted: this.credentials.encrypt(verifier, `oauth:${tokenHash(state)}`),
        expiresAt: new Date(Date.now() + OAUTH_ATTEMPT_TTL_MS),
      },
    });
    const url = new URL(GITHUB_AUTHORIZATION_URL);
    url.search = new URLSearchParams({
      client_id: this.githubConfig.clientId,
      redirect_uri: this.config.callbackUrl,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    return { url: url.href, state, browserBinding };
  }

  async consumeCallback(
    query: unknown,
    browserBinding: string | undefined,
    previousToken?: string,
  ): Promise<ConsumedOAuthCallback> {
    const result = oauthCallbackSchema.safeParse(query);
    if (!result.success || !browserBinding || !opaqueTokenPattern.test(browserBinding))
      throw new BadRequestException('Invalid authorization attempt.');
    const { state, code, error } = result.data;
    const stateHash = tokenHash(state);
    const attempt = await this.prisma.oAuthAttempt.findUnique({ where: { stateHash } });
    if (
      !attempt ||
      attempt.browserBindingHash !== tokenHash(browserBinding) ||
      attempt.expiresAt.getTime() <= Date.now() ||
      attempt.purpose !== 'LOGIN' ||
      !attempt.pkceVerifierEncrypted
    )
      throw new BadRequestException('Invalid authorization attempt.');
    let previousSession: PreviousSession | undefined;
    if (attempt.sessionId) {
      if (!previousToken) throw new BadRequestException('Invalid authorization attempt.');
      const principal = await this.sessions.authenticate(previousToken);
      if (principal.sessionId !== attempt.sessionId)
        throw new BadRequestException('Invalid authorization attempt.');
      previousSession = { id: attempt.sessionId, token: previousToken };
    }
    // Atomic consumption happens before code exchange. A failed exchange must start a fresh attempt.
    const consumed = await this.prisma.oAuthAttempt.deleteMany({
      where: {
        id: attempt.id,
        stateHash,
        browserBindingHash: tokenHash(browserBinding),
        expiresAt: { gt: new Date() },
      },
    });
    if (consumed.count !== 1) throw new BadRequestException('Invalid authorization attempt.');
    return {
      stateHash: attempt.stateHash,
      verifierEncrypted: attempt.pkceVerifierEncrypted,
      code,
      error,
      previousSession,
    };
  }

  async completeCallback(consumed: ConsumedOAuthCallback) {
    const { stateHash, verifierEncrypted, code, error, previousSession } = consumed;
    if (error) throw new ForbiddenException('GitHub authorization was denied.');
    if (!code) throw new BadRequestException('Missing authorization code.');
    const token = await this.github.exchangeUserCode(
      code,
      this.credentials.decrypt(verifierEncrypted, `oauth:${stateHash}`),
      this.config.callbackUrl,
    );
    const user = await this.github.getAuthenticatedUser(token.accessToken);
    return this.sessions.establish(user, token.accessToken, token.expiresAt, previousSession);
  }
}
