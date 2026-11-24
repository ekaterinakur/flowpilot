import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { recordOrEmpty } from '../common/utils/record.util.js';
import type { GitHubInstallation as StoredInstallation } from '../generated/prisma/client.js';
import type { SessionPrincipal } from '../identity/session.types.js';
import { GitHubApiAdapter } from './github-api.adapter.js';
import { GitHubApiError } from './github-api.error.js';
import {
  toInstallationDto,
  toInstallationMetadata,
  toRepositoryPage,
} from './github-connection.mapper.js';
import type {
  GitHubInstallationDiscovery,
  GitHubInstallationDto,
  GitHubRepositoryPage,
  GitHubRepositorySyncResult,
} from '@flowpilot/contracts/github';
import { GitHubInstallationAuthorizationService } from './github-installation-authorization.service.js';
import { InstallationUnavailableError } from './github-installation-unavailable.error.js';
import type { GitHubRepository } from './github.schemas.js';
import type { RepositoryPageQuery } from './github-connection.schemas.js';

@Injectable()
export class GitHubConnectionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(GitHubApiAdapter) private readonly github: GitHubApiAdapter,
    @Inject(GitHubInstallationAuthorizationService)
    private readonly authorization: GitHubInstallationAuthorizationService,
  ) {}

  private async requireWorkspace(principal: SessionPrincipal, workspaceId: string): Promise<void> {
    if (
      workspaceId !== principal.workspaceId ||
      !(await this.prisma.workspace.findFirst({
        where: { id: workspaceId, ownerUserId: principal.userId },
        select: { id: true },
      }))
    )
      throw new NotFoundException('Workspace not found.');
  }

  private async owned(
    principal: SessionPrincipal,
    workspaceId: string,
    id: string,
  ): Promise<StoredInstallation> {
    await this.requireWorkspace(principal, workspaceId);
    const value = await this.prisma.gitHubInstallation.findFirst({ where: { id, workspaceId } });
    if (!value) throw new NotFoundException('Installation not found.');
    return value;
  }

  async discover(
    principal: SessionPrincipal,
    workspaceId: string,
  ): Promise<GitHubInstallationDiscovery> {
    await this.requireWorkspace(principal, workspaceId);
    return this.authorization.discover(principal);
  }

  async connect(
    principal: SessionPrincipal,
    workspaceId: string,
    githubInstallationId: string,
  ): Promise<GitHubInstallationDto> {
    await this.requireWorkspace(principal, workspaceId);
    const existing = await this.prisma.gitHubInstallation.findUnique({
      where: { githubInstallationId: BigInt(githubInstallationId) },
    });
    if (existing && existing.workspaceId !== workspaceId)
      throw new ConflictException('Installation is already connected.');
    const remote = await this.authorization.authorize(
      principal,
      githubInstallationId,
      existing ?? undefined,
    );
    const metadata = toInstallationMetadata(remote);
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        if (!existing)
          return tx.gitHubInstallation.create({
            data: { ...metadata, workspaceId, githubInstallationId: BigInt(remote.id) },
          });
        const changed = await tx.gitHubInstallation.updateMany({
          where: { id: existing.id, workspaceId, syncVersion: existing.syncVersion },
          data: { ...metadata, syncVersion: { increment: 1 } },
        });
        if (changed.count !== 1)
          throw new ConflictException('Installation changed. Retry the operation.');
        return tx.gitHubInstallation.findUniqueOrThrow({ where: { id: existing.id } });
      });
      return toInstallationDto(result);
    } catch (error) {
      if (recordOrEmpty(error).code === 'P2002')
        throw new ConflictException('Installation is already connected.');
      throw error;
    }
  }

  async list(principal: SessionPrincipal, workspaceId: string): Promise<GitHubInstallationDto[]> {
    await this.requireWorkspace(principal, workspaceId);
    const values = await this.prisma.gitHubInstallation.findMany({
      where: { workspaceId },
      orderBy: { id: 'asc' },
    });
    for (const value of values) {
      // Local status does not replace fresh GitHub authorization.
      try {
        await this.authorization.authorize(principal, String(value.githubInstallationId), value);
      } catch (error) {
        if (!(error instanceof InstallationUnavailableError)) throw error;
      }
    }
    return (
      await this.prisma.gitHubInstallation.findMany({
        where: { workspaceId, id: { in: values.map((value) => value.id) } },
        orderBy: { id: 'asc' },
      })
    ).map(toInstallationDto);
  }

  async sync(
    principal: SessionPrincipal,
    workspaceId: string,
    id: string,
  ): Promise<GitHubRepositorySyncResult> {
    const stored = await this.owned(principal, workspaceId, id);
    if (stored.status !== 'ACTIVE')
      throw new ForbiddenException('Reconnect this installation before synchronizing.');
    await this.authorization.authorize(principal, String(stored.githubInstallationId), stored);
    // Reserve before network discovery. Any newer sync invalidates this operation even if it later fails.
    const reserved = await this.prisma.gitHubInstallation.updateMany({
      where: { id, workspaceId, syncVersion: stored.syncVersion, status: 'ACTIVE' },
      data: { syncVersion: { increment: 1 } },
    });
    if (reserved.count !== 1)
      throw new ConflictException('Installation changed. Retry the operation.');
    const version = stored.syncVersion + 1;
    const current = { ...stored, syncVersion: version };
    let repositories: GitHubRepository[];
    try {
      repositories = await this.github.listInstallationRepositories(
        String(stored.githubInstallationId),
      );
    } catch (error) {
      if (
        error instanceof GitHubApiError &&
        error.credentialType !== 'app' &&
        (['FORBIDDEN', 'NOT_FOUND'].includes(error.code) ||
          (error.code === 'UNAUTHORIZED' && error.credentialType === 'installation'))
      ) {
        await this.prisma.gitHubInstallation.updateMany({
          where: { id, workspaceId, syncVersion: version },
          data: { status: 'REVOKED', syncVersion: { increment: 1 } },
        });
        this.github.clearAuthenticationCache();
      }
      throw error;
    }
    const remote = await this.authorization.authorize(
      principal,
      String(stored.githubInstallationId),
      current,
    );
    const ids = repositories.map((repository) => BigInt(repository.id));
    if (new Set(ids).size !== ids.length) throw new GitHubApiError('INVALID_RESPONSE');
    const syncedAt = new Date();
    await this.prisma.$transaction(
      async (tx) => {
        const changed = await tx.gitHubInstallation.updateMany({
          where: { id, workspaceId, syncVersion: version, status: 'ACTIVE' },
          data: { ...toInstallationMetadata(remote), lastSyncedAt: syncedAt },
        });
        if (changed.count !== 1)
          throw new ConflictException('Installation changed. Retry the operation.');
        for (const repository of repositories) {
          const { id: githubId, ...metadata } = repository;
          const key = { installationId: id, githubRepositoryId: BigInt(githubId) };
          await tx.repository.upsert({
            where: { installationId_githubRepositoryId: key },
            create: { ...key, ...metadata },
            update: { ...metadata, removedAt: null },
          });
        }
        await tx.repository.updateMany({
          where: { installationId: id, removedAt: null, githubRepositoryId: { notIn: ids } },
          data: { removedAt: syncedAt },
        });
      },
      { maxWait: 2_000, timeout: 15_000 },
    );
    return { synchronizedAt: syncedAt.toISOString(), repositoryCount: ids.length };
  }

  async repositories(
    principal: SessionPrincipal,
    workspaceId: string,
    id: string,
    query: RepositoryPageQuery = { limit: 20 },
  ): Promise<GitHubRepositoryPage> {
    const stored = await this.owned(principal, workspaceId, id);
    if (query.cursor && query.cursor.installationId !== id)
      throw new BadRequestException('Invalid repository cursor.');
    if (stored.status !== 'ACTIVE')
      throw new ForbiddenException('GitHub installation access is unavailable.');
    await this.authorization.authorize(principal, String(stored.githubInstallationId), stored);
    const current = await this.prisma.gitHubInstallation.findFirst({
      where: { id, workspaceId, status: 'ACTIVE' },
      include: {
        repositories: {
          where: { removedAt: null, ...(query.cursor ? { id: { gt: query.cursor.id } } : {}) },
          orderBy: { id: 'asc' },
          take: query.limit + 1,
        },
      },
    });
    if (!current) throw new NotFoundException('Installation not found.');
    return toRepositoryPage(id, current.repositories, query.limit);
  }

  async disconnect(principal: SessionPrincipal, workspaceId: string, id: string): Promise<void> {
    await this.owned(principal, workspaceId, id);
    // Local removal is intentionally possible when GitHub is unavailable or access has been revoked.
    await this.prisma.$transaction(async (tx) => {
      // Share intake's installation lock before cascading its published descendants.
      await tx.$queryRaw`SELECT "id" FROM "GitHubInstallation"
        WHERE "id" = ${id}::uuid AND "workspaceId" = ${workspaceId}::uuid FOR UPDATE`;
      await tx.gitHubInstallation.deleteMany({ where: { id, workspaceId } });
    });
    this.github.clearAuthenticationCache();
  }
}
