import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { DATABASE_CONFIG, type DatabaseConfig } from './database.config.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(@Inject(DATABASE_CONFIG) config: DatabaseConfig) {
    super({
      adapter: new PrismaPg({
        connectionString: config.url,
        max: 5,
        connectionTimeoutMillis: 2_000,
        idleTimeoutMillis: 10_000,
        statement_timeout: 2_000,
        query_timeout: 2_500,
      }),
      // Database errors can contain connection details; log only sanitized messages below.
      log: [],
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.$connect();
    } catch {
      this.logger.warn('Database unavailable; the API will serve liveness but is not ready.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async checkConnection(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
