import { randomBytes } from 'node:crypto';
import type { IdentityConfig } from './identity.config.js';
import { cookieName, cookieOptions } from './identity.cookies.js';

const config: IdentityConfig = {
  encryptionKey: randomBytes(32),
  production: false,
  frontendUrl: 'http://localhost:3000/',
  callbackUrl: 'http://localhost:3001/api/auth/github/callback',
};

describe('Identity cookies', () => {
  it('uses secure host cookies in production and safe local cookie defaults', () => {
    const production = { ...config, production: true };
    expect(cookieName(production, 'session')).toBe('__Host-flowpilot_session');
    expect(cookieOptions(production)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
    expect(cookieName(config, 'session')).toBe('flowpilot_session');
    expect(cookieOptions(config).httpOnly).toBe(true);
  });
});
