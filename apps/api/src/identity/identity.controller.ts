import {
  Controller,
  Get,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
  Inject,
  HttpCode,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { IDENTITY_CONFIG, OAUTH_ATTEMPT_TTL_MS, type IdentityConfig } from './identity.config.js';
import {
  cookieName,
  cookieOptions,
  oauthCookieName,
  oauthCookieNames,
  readCookie,
} from './identity.cookies.js';
import { IdentityErrorFilter } from './identity-error.filter.js';
import type { AuthenticatedRequest } from './identity.http.types.js';
import { CsrfGuard, SessionGuard } from './identity.guards.js';
import { OAuthService } from './oauth.service.js';
import { SessionService } from './session.service.js';
import { OAuthInitiationGuard } from './oauth-initiation.guard.js';
import { opaqueTokenPattern } from './token.util.js';

@Controller('auth')
@UseFilters(IdentityErrorFilter)
export class IdentityController {
  constructor(
    @Inject(OAuthService) private readonly oauth: OAuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}

  @Get('github')
  @UseGuards(OAuthInitiationGuard)
  async start(@Req() request: Request, @Res() response: Response): Promise<void> {
    const attempt = await this.oauth.start(readCookie(request, cookieName(this.config, 'session')));
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');

    for (const name of oauthCookieNames(request, this.config))
      response.clearCookie(name, cookieOptions(this.config));

    response.cookie(oauthCookieName(this.config, attempt.state), attempt.browserBinding, {
      ...cookieOptions(this.config),
      maxAge: OAUTH_ATTEMPT_TTL_MS,
    });
    response.redirect(attempt.url);
  }

  @Get('github/callback')
  async callback(@Req() request: Request, @Res() response: Response): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');

    const state = request.query.state;
    const bindingCookie =
      typeof state === 'string' && opaqueTokenPattern.test(state)
        ? oauthCookieName(this.config, state)
        : undefined;

    const attempt = await this.oauth.consumeCallback(
      request.query,
      bindingCookie ? readCookie(request, bindingCookie) : undefined,
      readCookie(request, cookieName(this.config, 'session')),
    );

    if (bindingCookie) response.clearCookie(bindingCookie, cookieOptions(this.config));

    const session = await this.oauth.completeCallback(attempt);
    response.cookie(cookieName(this.config, 'session'), session.token, {
      ...cookieOptions(this.config),
      expires: session.expiresAt,
    });
    response.redirect(this.config.frontendUrl);
  }

  @Get('session')
  @UseGuards(SessionGuard)
  session(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): AuthSessionDto {
    response.setHeader('Cache-Control', 'no-store');

    const principal = request.principal;
    return {
      user: { id: principal.userId, githubUserId: principal.githubUserId, login: principal.login },
      workspace: { id: principal.workspaceId },
      expiresAt: principal.expiresAt.toISOString(),
    };
  }

  @Post('logout')
  @UseGuards(CsrfGuard)
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.sessions.logout(readCookie(request, cookieName(this.config, 'session')));

    response.setHeader('Cache-Control', 'no-store');
    response.clearCookie(cookieName(this.config, 'session'), cookieOptions(this.config));
  }
}
