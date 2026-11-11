import { defineConfig } from 'prisma/config';
import { loadRootEnvironment } from './src/common/config/load-root-environment.js';

loadRootEnvironment();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Generation is offline and does not require a DATABASE_URL.
  datasource: { url: process.env.DATABASE_URL },
});
