import type { Request, CookieOptions } from 'express';
import type { IdentityConfig } from './identity.config.js';
import { opaqueTokenPattern } from './token.util.js';

export function cookieName(config: IdentityConfig, kind: 'session' | 'oauth'): string {
  return `${config.production ? '__Host-' : ''}flowpilot_${kind}`;
}
export function cookieOptions(config: IdentityConfig): CookieOptions {
  return { httpOnly: true, secure: config.production, sameSite: 'lax', path: '/' };
}
function cookieParts(request: Request): string[] {
  return (request.headers.cookie ?? '').split(';').map((part) => part.trim());
}
export function oauthCookieName(config: IdentityConfig, state: string): string {
  return `${cookieName(config, 'oauth')}_${state}`;
}
export function oauthCookieNames(request: Request, config: IdentityConfig): string[] {
  const prefix = `${cookieName(config, 'oauth')}_`;
  return [
    ...new Set(
      cookieParts(request)
        .map((part) => part.split('=')[0])
        .filter(
          (name) => name.startsWith(prefix) && opaqueTokenPattern.test(name.slice(prefix.length)),
        ),
    ),
  ];
}
export function readCookie(request: Request, name: string): string | undefined {
  const matches = cookieParts(request).filter((part) => part.startsWith(`${name}=`));
  // Ambiguous duplicate cookies fail closed; no cookie-parser dependency is needed.
  return matches.length === 1 ? matches[0].slice(name.length + 1) : undefined;
}
