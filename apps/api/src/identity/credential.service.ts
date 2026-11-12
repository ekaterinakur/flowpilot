import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { IDENTITY_CONFIG, type IdentityConfig } from './identity.config.js';

@Injectable()
export class CredentialService {
  constructor(@Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig) {}

  encrypt(value: string, context: string): Buffer<ArrayBuffer> {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.config.encryptionKey, nonce);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), encrypted]);
  }

  decrypt(value: Uint8Array, context: string): string {
    try {
      const data = Buffer.from(value);
      if (data.length < 30 || data[0] !== 1) throw new Error();
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.config.encryptionKey,
        data.subarray(1, 13),
      );
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(data.subarray(13, 29));
      return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString('utf8');
    } catch {
      throw new UnauthorizedException('Authentication required.');
    }
  }
}
