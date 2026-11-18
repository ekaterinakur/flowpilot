import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { loadRootEnvironment } from './common/config/load-root-environment.js';
import { createApplicationLogger } from './common/logging/logging.config.js';

async function bootstrap() {
  loadRootEnvironment();
  const app = await NestFactory.create(AppModule, { logger: createApplicationLogger(process.env) });

  configureApp(app);
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 3001);
}
await bootstrap();
