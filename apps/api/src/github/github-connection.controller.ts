import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';
import { CsrfGuard, SessionGuard } from '../identity/identity.guards.js';
import { IdentityErrorFilter } from '../identity/identity-error.filter.js';
import type { AuthenticatedRequest } from '../identity/identity.http.types.js';
import { GitHubConnectionService } from './github-connection.service.js';
import {
  workspaceSchema,
  installationParamsSchema,
  connectSchema,
  repositoryPageQuerySchema,
} from './github-connection.schemas.js';

function input<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException('Invalid request.');
  return result.data;
}

@Controller('workspaces/:workspaceId/github/installations')
@UseFilters(IdentityErrorFilter)
@UseGuards(SessionGuard, CsrfGuard)
export class GitHubConnectionController {
  constructor(
    @Inject(GitHubConnectionService) private readonly connections: GitHubConnectionService,
  ) {}

  @Get('discovery')
  discover(
    @Req() request: AuthenticatedRequest,
    @Param() params: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.connections.discover(request.principal, input(workspaceSchema, params).workspaceId);
  }

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Param() params: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.connections.list(request.principal, input(workspaceSchema, params).workspaceId);
  }

  @Post()
  connect(@Req() request: AuthenticatedRequest, @Param() params: unknown, @Body() body: unknown) {
    return this.connections.connect(
      request.principal,
      input(workspaceSchema, params).workspaceId,
      input(connectSchema, body).githubInstallationId,
    );
  }

  @Post(':installationId/sync')
  @HttpCode(200)
  sync(@Req() request: AuthenticatedRequest, @Param() params: unknown) {
    const { workspaceId, installationId } = input(installationParamsSchema, params);
    return this.connections.sync(request.principal, workspaceId, installationId);
  }

  @Get(':installationId/repositories')
  repositories(
    @Req() request: AuthenticatedRequest,
    @Param() params: unknown,
    @Query() query: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const { workspaceId, installationId } = input(installationParamsSchema, params);
    return this.connections.repositories(
      request.principal,
      workspaceId,
      installationId,
      input(repositoryPageQuerySchema, query),
    );
  }

  @Delete(':installationId')
  @HttpCode(204)
  disconnect(@Req() request: AuthenticatedRequest, @Param() params: unknown) {
    const { workspaceId, installationId } = input(installationParamsSchema, params);
    return this.connections.disconnect(request.principal, workspaceId, installationId);
  }
}
