import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';

@Injectable()
export class OAuthAttemptCleanupService {
  private nextCleanupAt = 0;
  private pending?: Promise<void>;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  run(): Promise<void> {
    if (this.pending) return this.pending;
    const now = Date.now();
    if (now < this.nextCleanupAt) return Promise.resolve();
    this.nextCleanupAt = now + 60_000;
    this.pending = this.removeExpired(new Date(now)).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async removeExpired(now: Date): Promise<void> {
    // The existing expiresAt index supports this ordered, bounded selection.
    const expired = await this.prisma.oAuthAttempt.findMany({
      where: { expiresAt: { lte: now } },
      orderBy: { expiresAt: 'asc' },
      take: 100,
      select: { id: true },
    });
    if (expired.length)
      await this.prisma.oAuthAttempt.deleteMany({
        where: {
          id: { in: expired.map((attempt) => attempt.id) },
          expiresAt: { lte: now },
        },
      });
  }
}
