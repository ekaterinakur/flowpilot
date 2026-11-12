import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { GitHubInstallation as StoredInstallation } from '../generated/prisma/client.js';
import { SessionService } from '../identity/session.service.js';
import type { SessionPrincipal } from '../identity/session.types.js';
import { GitHubApiAdapter } from './github-api.adapter.js';
import { GitHubApiError } from './github-api.error.js';
import { toDiscoveredInstallationDto } from './github-connection.mapper.js';
import type {
  DiscoveredGitHubInstallation,
  GitHubInstallationDiscovery,
} from './github-connection.types.js';
import { InstallationUnavailableError } from './github-installation-unavailable.error.js';
import { GITHUB_CONFIG, type GitHubConfig } from './github.config.js';
import type { GitHubInstallation } from './github.schemas.js';

@Injectable()
export class GitHubInstallationAuthorizationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(GitHubApiAdapter) private readonly github: GitHubApiAdapter,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(GITHUB_CONFIG) private readonly config: GitHubConfig,
  ) {}

  private withVerifiedUser<T>(
    principal: SessionPrincipal,
    operation: (token: string) => Promise<T>,
  ): Promise<T> {
    return this.sessions.withGitHubToken(principal, async (token) => {
      const user = await this.github.getAuthenticatedUser(token);
      if (user.id !== principal.githubUserId)
        throw new ForbiddenException('GitHub identity mismatch.');
      return operation(token);
    });
  }

  private async verifyOwner(
    principal: SessionPrincipal,
    token: string,
    installation: GitHubInstallation,
  ): Promise<void> {
    if (installation.appId !== this.config.appId)
      throw new ForbiddenException('GitHub installation access denied.');
    if (installation.suspendedAt) throw new InstallationUnavailableError('SUSPENDED');
    if (installation.account.type === 'User') {
      if (installation.account.id !== principal.githubUserId)
        throw new ForbiddenException('GitHub installation access denied.');
    } else {
      const membership = await this.github.getOrganizationMembership(
        token,
        installation.account.login,
      );
      if (
        membership.state !== 'active' ||
        membership.role !== 'admin' ||
        membership.organization.id !== installation.account.id ||
        membership.user.id !== principal.githubUserId
      ) {
        throw new ForbiddenException('Organization owner authority required.');
      }
    }
  }

  async authorize(
    principal: SessionPrincipal,
    id: string,
    stored?: StoredInstallation,
  ): Promise<GitHubInstallation> {
    try {
      const installation = await this.withVerifiedUser(principal, async (token) => {
        const accessible = (await this.github.listUserInstallations(token)).find(
          (value) => value.id === id,
        );
        if (!accessible) throw new InstallationUnavailableError('REVOKED');
        let current: GitHubInstallation;
        try {
          current = await this.github.getInstallation(id);
        } catch (error) {
          if (error instanceof GitHubApiError && error.code === 'NOT_FOUND')
            throw new InstallationUnavailableError('REVOKED');
          throw error;
        }
        if (
          current.id !== id ||
          current.account.id !== accessible.account.id ||
          current.account.type !== accessible.account.type ||
          (stored &&
            (String(stored.accountId) !== current.account.id ||
              stored.accountType !== (current.account.type === 'User' ? 'USER' : 'ORGANIZATION')))
        ) {
          throw new ForbiddenException('GitHub installation identity mismatch.');
        }
        await this.verifyOwner(principal, token, current);
        return current;
      });
      return installation;
    } catch (error) {
      if (error instanceof InstallationUnavailableError) {
        if (stored)
          await this.prisma.gitHubInstallation.updateMany({
            where: {
              id: stored.id,
              workspaceId: stored.workspaceId,
              syncVersion: stored.syncVersion,
            },
            data: { status: error.installationStatus, syncVersion: { increment: 1 } },
          });
        this.github.clearAuthenticationCache();
      }
      throw error;
    }
  }

  async discover(principal: SessionPrincipal): Promise<GitHubInstallationDiscovery> {
    return this.withVerifiedUser(principal, async (token) => {
      const candidates = await this.github.listUserInstallations(token);
      const installations: DiscoveredGitHubInstallation[] = [];
      for (const candidate of candidates) {
        try {
          await this.verifyOwner(principal, token, candidate);
        } catch (error) {
          if (
            error instanceof ForbiddenException ||
            (error instanceof GitHubApiError && ['FORBIDDEN', 'NOT_FOUND'].includes(error.code))
          )
            continue;
          throw error;
        }
        installations.push(toDiscoveredInstallationDto(candidate));
      }
      return { installations };
    });
  }
}
