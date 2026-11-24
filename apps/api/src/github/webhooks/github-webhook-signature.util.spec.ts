import { createHmac } from 'node:crypto';
import { verifyGitHubSignature } from './github-webhook-signature.util.js';

const secret = 'fixture-only-webhook-secret';
const body = Buffer.from(' {"message":"Привіт 🌍"}\n');
const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('GitHub HMAC verification', () => {
  it('verifies exact UTF-8 bytes', () => {
    expect(verifyGitHubSignature(body, signature, secret)).toBe(true);
  });
  it.each([
    undefined,
    '',
    ['signature'],
    'sha1=abc',
    'sha256=ab',
    `sha256=${'g'.repeat(64)}`,
    `${signature},${signature}`,
    `sha256=${'0'.repeat(64)}`,
  ])('rejects malformed or invalid signatures (%s)', (value) => {
    expect(verifyGitHubSignature(body, value, secret)).toBe(false);
  });
  it('rejects changed whitespace, Unicode bytes and a different key', () => {
    expect(verifyGitHubSignature(Buffer.from(body.toString().trim()), signature, secret)).toBe(
      false,
    );
    expect(verifyGitHubSignature(Buffer.from(' {"message":"Hello 🌍"}\n'), signature, secret)).toBe(
      false,
    );
    expect(verifyGitHubSignature(body, signature, 'another-key')).toBe(false);
  });
});
