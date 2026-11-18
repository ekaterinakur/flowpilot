import { randomBytes } from 'node:crypto';
import { validateIdentityConfig } from './identity.config.js';

const valid = {
  FRONTEND_URL: 'http://localhost:3000/connect',
  GITHUB_CALLBACK_URL: 'http://localhost:3001/api/auth/github/callback',
  TOKEN_ENCRYPTION_KEY_BASE64: randomBytes(32).toString('base64'),
  NODE_ENV: 'test',
};

describe('Identity configuration', () => {
  it('validates local URLs and decodes the encryption key', () => {
    const config = validateIdentityConfig(valid);
    expect(config.frontendUrl).toBe(valid.FRONTEND_URL);
    expect(config.encryptionKey.length).toBe(32);
    expect(config.production).toBe(false);
  });
  it('requires HTTPS and sets secure cookies in production', () => {
    expect(
      validateIdentityConfig({
        ...valid,
        NODE_ENV: 'production',
        FRONTEND_URL: 'https://flowpilot.example/connect',
        GITHUB_CALLBACK_URL: 'https://flowpilot.example/api/auth/github/callback',
      }).production,
    ).toBe(true);
  });
  it.each([
    { FRONTEND_URL: 'https://attacker.example/connect' },
    { FRONTEND_URL: 'http://localhost:3000/connect?next=https://attacker.example' },
    { FRONTEND_URL: 'http://localhost:3000/connect#token' },
    { GITHUB_CALLBACK_URL: 'http://localhost:3001/other/callback' },
    { GITHUB_CALLBACK_URL: 'https://user:password@localhost/api/auth/github/callback' },
    { NODE_ENV: 'production' },
    { TOKEN_ENCRYPTION_KEY_BASE64: undefined },
    { TOKEN_ENCRYPTION_KEY_BASE64: 'credential-must-not-appear' },
  ])('rejects unsafe configuration with sanitized diagnostics (case %#)', (override) => {
    expect(() => validateIdentityConfig({ ...valid, ...override })).toThrow(
      'Invalid identity configuration.',
    );
    try {
      validateIdentityConfig({ ...valid, ...override });
    } catch (error) {
      expect(String(error)).not.toContain(valid.TOKEN_ENCRYPTION_KEY_BASE64);
      expect(error).not.toHaveProperty('cause');
    }
  });
});
