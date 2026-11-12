import { randomBytes } from 'node:crypto';
import { CredentialService } from './credential.service.js';
import type { IdentityConfig } from './identity.config.js';

const config: IdentityConfig = {
  encryptionKey: randomBytes(32),
  production: false,
  frontendUrl: 'http://localhost:3000/',
  callbackUrl: 'http://localhost:3001/api/auth/github/callback',
};

describe('Credential protection', () => {
  const credentials = new CredentialService(config);
  it('authenticates ciphertext and binds it to the owning record and purpose', () => {
    const encrypted = credentials.encrypt('ghu_private', 'session:fixture');
    expect(encrypted.includes(Buffer.from('ghu_private'))).toBe(false);
    expect(credentials.decrypt(encrypted, 'session:fixture')).toBe('ghu_private');
    expect(credentials.encrypt('ghu_private', 'session:fixture')).not.toEqual(encrypted);
    expect(() => credentials.decrypt(encrypted, 'oauth:fixture')).toThrow(
      'Authentication required.',
    );
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 1;
    expect(() => credentials.decrypt(tampered, 'session:fixture')).toThrow(
      'Authentication required.',
    );
    expect(() =>
      new CredentialService({ ...config, encryptionKey: randomBytes(32) }).decrypt(
        encrypted,
        'session:fixture',
      ),
    ).toThrow('Authentication required.');
  });
});
