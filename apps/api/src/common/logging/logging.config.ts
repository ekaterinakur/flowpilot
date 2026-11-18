import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { z } from 'zod';

const loggingSchema = z.object({
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
});

export function createApplicationLogger(env: NodeJS.ProcessEnv): ConsoleLogger {
  const result = loggingSchema.safeParse(env);
  if (!result.success) throw new Error('LOG_LEVEL must be error, warn, info, or debug.');
  const level = result.data.LOG_LEVEL;
  const logLevels: LogLevel[] = ['fatal', 'error'];
  if (level !== 'error') logLevels.push('warn');
  if (level === 'info' || level === 'debug') logLevels.push('log');
  if (level === 'debug') logLevels.push('debug');
  return new ConsoleLogger({ json: true, colors: false, logLevels });
}
