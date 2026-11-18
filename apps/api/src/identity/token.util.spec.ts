import { randomToken, tokenHash } from './token.util.js';

describe('Opaque identity tokens', () => {
  it('generates distinct 256-bit opaque tokens and SHA-256 hashes', () => {
    const first = randomToken();
    const second = randomToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
    expect(tokenHash(first)).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash(first)).not.toContain(first);
  });
});
