import { generateKeyPairSync } from 'node:crypto';
import { validateGitHubConfig } from './github.config.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const valid = {
  GITHUB_APP_ID: '123',
  GITHUB_CLIENT_ID: 'client-fixture',
  GITHUB_CLIENT_SECRET: 'secret-fixture',
  GITHUB_PRIVATE_KEY_BASE64: Buffer.from(privateKey).toString('base64'),
};

describe('GitHub App configuration', () => {
  it('decodes and validates an RSA private key without coercing the app ID to Number', () => {
    expect(validateGitHubConfig({ ...valid, GITHUB_APP_ID: '9007199254740993' })).toEqual({
      appId: '9007199254740993',
      clientId: valid.GITHUB_CLIENT_ID,
      clientSecret: valid.GITHUB_CLIENT_SECRET,
      privateKey,
    });
  });

  it.each([
    { GITHUB_APP_ID: undefined },
    { GITHUB_APP_ID: '0' },
    { GITHUB_APP_ID: '1e3' },
    { GITHUB_APP_ID: '01' },
    { GITHUB_APP_ID: '-1' },
    { GITHUB_APP_ID: ' 123' },
    { GITHUB_APP_ID: '1.5' },
    { GITHUB_APP_ID: '9223372036854775808' },
    { GITHUB_CLIENT_ID: '' },
    { GITHUB_CLIENT_SECRET: ' ' },
    { GITHUB_PRIVATE_KEY_BASE64: undefined },
    { GITHUB_PRIVATE_KEY_BASE64: 'not base64!' },
    { GITHUB_PRIVATE_KEY_BASE64: Buffer.from('secret-fixture').toString('base64') },
  ])('rejects invalid configuration without echoing credentials (case %#)', (override) => {
    try {
      validateGitHubConfig({ ...valid, ...override });
      expect.fail('Configuration should have been rejected');
    } catch (error) {
      expect(String(error)).toContain('Invalid GitHub App configuration');
      expect(String(error)).not.toContain(valid.GITHUB_CLIENT_SECRET);
      expect(String(error)).not.toContain(valid.GITHUB_PRIVATE_KEY_BASE64);
      expect(error).not.toHaveProperty('cause');
    }
  });

  it('rejects non-RSA and weak RSA private keys', () => {
    const keys = [
      generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey,
      generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey,
    ];
    for (const key of keys) {
      const pem = key.export({ type: 'pkcs8', format: 'pem' });
      expect(() =>
        validateGitHubConfig({
          ...valid,
          GITHUB_PRIVATE_KEY_BASE64: Buffer.from(pem).toString('base64'),
        }),
      ).toThrow('Invalid GitHub App configuration');
    }
  });
});
