import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { loadRootEnvironment } from './load-root-environment.js';

vi.mock('node:fs', () => ({ existsSync: vi.fn() }));
vi.mock('node:process', () => ({ loadEnvFile: vi.fn() }));

describe('root environment loading', () => {
  afterEach(() => vi.resetAllMocks());

  it('loads the monorepo environment from the shared module location', () => {
    vi.mocked(existsSync).mockReturnValue(true);
    loadRootEnvironment();
    // Workspace scripts run from apps/api; the loader must also work in dist/common/config.
    const envFile = resolve(process.cwd(), '../../.env');
    expect(existsSync).toHaveBeenCalledWith(envFile);
    expect(loadEnvFile).toHaveBeenCalledWith(envFile);
  });

  it('allows environment-only setup when no root .env exists', () => {
    vi.mocked(existsSync).mockReturnValue(false);
    loadRootEnvironment();
    expect(loadEnvFile).not.toHaveBeenCalled();
  });
});
