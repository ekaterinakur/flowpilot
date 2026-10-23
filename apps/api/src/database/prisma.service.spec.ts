import { Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

describe('PrismaService lifecycle', () => {
  let service: PrismaService;

  beforeEach(() => {
    service = new PrismaService({ url: 'postgresql://unused:fixture@localhost:5433/unused' });
  });

  afterEach(() => vi.restoreAllMocks());

  it('connects on initialization and disconnects on shutdown', async () => {
    const connect = vi.spyOn(service, '$connect').mockResolvedValue();
    const disconnect = vi.spyOn(service, '$disconnect').mockResolvedValue();
    await service.onModuleInit();
    await service.onModuleDestroy();
    expect(connect).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('allows degraded startup and sanitizes the warning', async () => {
    vi.spyOn(service, '$connect').mockRejectedValue(new Error('private connection details'));
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls.flat().join(' ')).not.toContain('private');
  });

  it('rechecks connectivity after a failure instead of caching an unhealthy result', async () => {
    const query = vi
      .spyOn(service, '$queryRaw')
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce([{ '?column?': 1 }]);
    await expect(service.checkConnection()).resolves.toBe(false);
    await expect(service.checkConnection()).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
