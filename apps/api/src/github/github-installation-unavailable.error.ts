import { ForbiddenException } from '@nestjs/common';

export class InstallationUnavailableError extends ForbiddenException {
  constructor(readonly installationStatus: 'REVOKED' | 'SUSPENDED') {
    super('GitHub installation access is unavailable.');
  }
}
