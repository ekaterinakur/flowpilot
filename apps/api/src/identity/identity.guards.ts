import {
  Inject,
  Injectable,
  ForbiddenException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { IDENTITY_CONFIG, type IdentityConfig } from './identity.config.js';
import { cookieName, readCookie } from './identity.cookies.js';
import type { AuthenticatedRequest } from './identity.http.types.js';
import { SessionService } from './session.service.js';

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    request.principal = await this.sessions.authenticate(
      readCookie(request, cookieName(this.config, 'session')),
    );
    return true;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(@Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig) {}
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
    if (
      request.headers.origin !== new URL(this.config.frontendUrl).origin ||
      request.headers['x-flowpilot-csrf'] !== '1'
    )
      throw new ForbiddenException('Invalid request origin or CSRF header.');
    return true;
  }
}
