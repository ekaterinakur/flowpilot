import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { GitHubApiError } from '../github/github-api.error.js';
import type { GitHubUser } from '../github/github.schemas.js';
import { CredentialService } from './credential.service.js';
import { opaqueTokenPattern, randomToken, tokenHash } from './token.util.js';

import type { PreviousSession, SessionPrincipal } from './session.types.js';

@Injectable()
export class SessionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CredentialService) private readonly credentials: CredentialService,
  ) {}

  async establish(
    user: GitHubUser,
    accessToken: string,
    tokenExpiresAt: Date | null,
    previousSession?: PreviousSession,
  ) {
    const token = randomToken();
    const hash = tokenHash(token);
    const expiresAt = new Date(
      Math.min(Date.now() + 7 * 86400_000, tokenExpiresAt?.getTime() ?? Infinity),
    );
    if (expiresAt.getTime() <= Date.now())
      throw new UnauthorizedException('Authentication expired.');
    if (previousSession && !opaqueTokenPattern.test(previousSession.token))
      throw new UnauthorizedException('Authentication required.');
    await this.prisma.$transaction(async (tx) => {
      if (previousSession) {
        const consumed = await tx.session.deleteMany({
          where: {
            id: previousSession.id,
            tokenHash: tokenHash(previousSession.token),
            expiresAt: { gt: new Date() },
          },
        });
        if (consumed.count !== 1)
          throw new UnauthorizedException('Authentication expired. Start a new sign-in.');
      }
      const owner = await tx.user.upsert({
        where: { githubUserId: BigInt(user.id) },
        create: { githubUserId: BigInt(user.id), login: user.login },
        update: { login: user.login },
      });
      await tx.workspace.upsert({
        where: { ownerUserId: owner.id },
        create: { ownerUserId: owner.id },
        update: {},
      });
      await tx.session.create({
        data: {
          userId: owner.id,
          tokenHash: hash,
          expiresAt,
          githubUserTokenEncrypted: this.credentials.encrypt(accessToken, `session:${hash}`),
        },
      });
    });
    return { token, expiresAt };
  }

  async authenticate(token: string | undefined): Promise<SessionPrincipal> {
    if (!token || !opaqueTokenPattern.test(token))
      throw new UnauthorizedException('Authentication required.');
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { user: { include: { workspace: true } } },
    });
    if (!session || session.expiresAt.getTime() <= Date.now() || !session.user.workspace) {
      if (session) await this.prisma.session.deleteMany({ where: { id: session.id } });
      throw new UnauthorizedException('Authentication required.');
    }
    return {
      sessionId: session.id,
      userId: session.userId,
      workspaceId: session.user.workspace.id,
      githubUserId: String(session.user.githubUserId),
      login: session.user.login,
      expiresAt: session.expiresAt,
    };
  }

  async withGitHubToken<T>(
    principal: SessionPrincipal,
    operation: (token: string) => Promise<T>,
  ): Promise<T> {
    // Re-read the record so a logout/rotation cannot reuse an already authenticated request's token.
    const session = await this.prisma.session.findFirst({
      where: { id: principal.sessionId, userId: principal.userId, expiresAt: { gt: new Date() } },
    });
    if (!session) throw new UnauthorizedException('Authentication required.');
    try {
      return await operation(
        this.credentials.decrypt(session.githubUserTokenEncrypted, `session:${session.tokenHash}`),
      );
    } catch (error) {
      if (
        error instanceof GitHubApiError &&
        error.code === 'UNAUTHORIZED' &&
        error.credentialType === 'user'
      ) {
        await this.prisma.session.deleteMany({ where: { id: principal.sessionId } });
        throw new UnauthorizedException('GitHub authorization expired. Sign in again.');
      }
      throw error;
    }
  }

  async logout(token: string | undefined): Promise<void> {
    if (token && opaqueTokenPattern.test(token))
      await this.prisma.session.deleteMany({ where: { tokenHash: tokenHash(token) } });
  }
}
