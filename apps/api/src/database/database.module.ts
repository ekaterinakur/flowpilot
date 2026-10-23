import { Module } from '@nestjs/common';
import { DATABASE_CONFIG, loadDatabaseConfig } from './database.config.js';
import { PrismaService } from './prisma.service.js';

@Module({
  providers: [{ provide: DATABASE_CONFIG, useFactory: loadDatabaseConfig }, PrismaService],
  exports: [PrismaService],
})
export class DatabaseModule {}
