import { Test } from '@nestjs/testing';
import { PrismaService } from '../database/prisma.service.js';
import { OAuthAttemptCleanupService } from './oauth-attempt-cleanup.service.js';

describe('Bounded OAuth attempt cleanup', () => {
  const findMany = vi.fn<() => Promise<{ id: string }[]>>();
  const deleteMany = vi.fn<() => Promise<{ count: number }>>();
  let cleanup: OAuthAttemptCleanupService;
  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        OAuthAttemptCleanupService,
        { provide: PrismaService, useValue: { oAuthAttempt: { findMany, deleteMany } } },
      ],
    }).compile();
    cleanup = module.get(OAuthAttemptCleanupService);
    findMany.mockReset().mockResolvedValue([]);
    deleteMany.mockReset().mockResolvedValue({ count: 0 });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('selects at most one indexed batch and scopes deletion by both IDs and expiry', async () => {
    const now = new Date();
    findMany.mockResolvedValue([{ id: 'first' }, { id: 'second' }]);
    await cleanup.run();
    expect(findMany).toHaveBeenCalledWith({
      where: { expiresAt: { lte: now } },
      orderBy: { expiresAt: 'asc' },
      take: 100,
      select: { id: true },
    });
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['first', 'second'] }, expiresAt: { lte: now } },
    });
  });
  it('does not issue a deletion for an empty batch', async () => {
    await cleanup.run();
    expect(deleteMany).not.toHaveBeenCalled();
  });
  it('coalesces concurrent cleanup and suppresses further queries until the next interval', async () => {
    let release!: (value: { id: string }[]) => void;
    findMany.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = cleanup.run();
    const second = cleanup.run();
    expect(second).toBe(first);
    expect(findMany).toHaveBeenCalledOnce();
    release([]);
    await Promise.all([first, second]);
    await cleanup.run();
    expect(findMany).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    await cleanup.run();
    expect(findMany).toHaveBeenCalledTimes(2);
  });
  it('releases a failed cleanup without spinning repeated database requests', async () => {
    findMany.mockRejectedValueOnce(new Error('Database unavailable'));
    await expect(cleanup.run()).rejects.toThrow('Database unavailable');
    await cleanup.run();
    expect(findMany).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    await cleanup.run();
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
