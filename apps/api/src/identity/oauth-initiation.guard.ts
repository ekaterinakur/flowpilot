import {
  HttpException,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { OAUTH_INITIATION_POLICY, type OAuthInitiationPolicy } from './oauth-initiation.config.js';

interface RateLimitWindow {
  count: number;
  expiresAt: number;
}

@Injectable()
export class OAuthInitiationGuard implements CanActivate {
  private readonly peers = new Map<string, RateLimitWindow>();
  private global: RateLimitWindow = { count: 0, expiresAt: 0 };

  constructor(@Inject(OAUTH_INITIATION_POLICY) private readonly policy: OAuthInitiationPolicy) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const now = Date.now();
    if (this.global.expiresAt <= now)
      this.global = { count: 0, expiresAt: now + this.policy.windowMs };
    if (this.global.count >= this.policy.globalLimit)
      return this.reject(response, this.global.expiresAt - now);
    // Fixed windows are inserted in expiry order. Bound pruning work as well as memory.
    let removed = 0;
    for (const [peer, bucket] of this.peers) {
      if (removed === 100 || bucket.expiresAt > now) break;
      this.peers.delete(peer);
      removed++;
    }
    // Do not trust client-supplied Forwarded/X-Forwarded-For headers.
    const peer = request.socket.remoteAddress ?? 'unknown';
    let bucket = this.peers.get(peer);
    if (bucket && bucket.expiresAt <= now) {
      this.peers.delete(peer);
      bucket = undefined;
    }
    if (!bucket) {
      if (this.peers.size >= this.policy.maxPeers) {
        const oldest = this.peers.values().next().value;
        return this.reject(response, (oldest?.expiresAt ?? now + this.policy.windowMs) - now);
      }
      bucket = { count: 0, expiresAt: now + this.policy.windowMs };
      this.peers.set(peer, bucket);
    }
    if (bucket.count >= this.policy.limit) return this.reject(response, bucket.expiresAt - now);
    // This synchronous reservation precedes all database work, including concurrent requests.
    bucket.count++;
    this.global.count++;
    return true;
  }

  private reject(response: Response, remainingMs: number): never {
    response.setHeader('Retry-After', String(Math.max(1, Math.ceil(remainingMs / 1000))));
    throw new HttpException('Too many authorization requests. Try again later.', 429);
  }
}
