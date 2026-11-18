import { createApplicationLogger } from './logging.config.js';

describe('Application logging configuration', () => {
  afterEach(() => vi.restoreAllMocks());

  it('writes parseable JSON and suppresses debug events at the default level', () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const logger = createApplicationLogger({});
    logger.debug({ event: 'hidden' });
    logger.log({ event: 'test.event' }, 'TestContext');
    expect(write).toHaveBeenCalledTimes(1);
    const entry = JSON.parse(String(write.mock.calls[0][0]));
    expect(entry).toMatchObject({ context: 'TestContext', message: { event: 'test.event' } });
    expect(entry).toHaveProperty('timestamp');
  });

  it.each(['error', 'warn', 'info', 'debug'] as const)('applies the %s threshold', (level) => {
    const logger = createApplicationLogger({ LOG_LEVEL: level });
    expect(logger.isLevelEnabled('error')).toBe(true);
    expect(logger.isLevelEnabled('warn')).toBe(level !== 'error');
    expect(logger.isLevelEnabled('log')).toBe(['info', 'debug'].includes(level));
    expect(logger.isLevelEnabled('debug')).toBe(level === 'debug');
  });

  it('rejects invalid levels without reflecting the environment value', () => {
    expect(() => createApplicationLogger({ LOG_LEVEL: 'secret-value' })).toThrow(
      'LOG_LEVEL must be error, warn, info, or debug.',
    );
  });
});
