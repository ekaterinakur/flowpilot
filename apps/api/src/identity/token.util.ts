import { createHash, randomBytes } from 'node:crypto';

export const opaqueTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function tokenHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
