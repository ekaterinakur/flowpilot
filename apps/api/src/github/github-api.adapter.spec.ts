import { generateKeyPairSync } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { requestContext } from '../common/logging/request-context.js';
import { GitHubApiAdapter, GITHUB_FETCH } from './github-api.adapter.js';
import { GitHubApiModule } from './github-api.module.js';
import { GITHUB_CONFIG } from './github.config.js';

const config = {
  appId: '123',
  clientId: 'client-fixture',
  clientSecret: 'secret-fixture',
  privateKey: generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey,
};
const installation = {
  id: 456,
  app_id: 123,
  account: { id: 10, login: 'example', type: 'Organization' },
  repository_selection: 'selected',
  suspended_at: null,
  permissions: { metadata: 'read', members: 'read' },
};
const repository = {
  id: 789,
  owner: { login: 'example' },
  name: 'repo',
  full_name: 'example/repo',
  default_branch: 'main',
  private: true,
};

function requestUrl(input: Parameters<typeof globalThis.fetch>[0]): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function jsonBody(body: RequestInit['body']): string {
  if (typeof body !== 'string') throw new Error('Expected a JSON string request body');
  return body;
}

function response(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}
function tokenResponse(): Response {
  return response(
    {
      token: 'ghs_installation_fixture',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      permissions: { metadata: 'read' },
      repository_selection: 'selected',
    },
    201,
  );
}

function useFakeAbortTimeouts(): void {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), milliseconds);
    return controller.signal;
  });
}

describe('GitHub API adapter (real Octokit, mocked HTTP transport)', () => {
  let transport: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;
  let adapter: GitHubApiAdapter;
  const warnLog = vi.fn();
  const debugLog = vi.fn();
  const errorLog = vi.fn();

  beforeEach(() => {
    warnLog.mockClear();
    debugLog.mockClear();
    errorLog.mockClear();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(warnLog);
    vi.spyOn(Logger.prototype, 'debug').mockImplementation(debugLog);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(errorLog);
    transport = vi.fn<typeof globalThis.fetch>();
    adapter = new GitHubApiAdapter(config, transport);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('correlates a timeout with its operation and never logs credentials or raw SDK details', async () => {
    transport.mockRejectedValue(new DOMException('secret-raw-error', 'TimeoutError'));
    await expect(
      requestContext.run({ requestId: 'request-one' }, () =>
        adapter.getAuthenticatedUser('secret-user-token'),
      ),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(errorLog).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'github.operation',
        operation: 'getAuthenticatedUser',
        requestId: 'request-one',
        credentialType: 'user',
        errorCode: 'TIMEOUT',
        outcome: 'failure',
        requestTimeoutMs: 5000,
        durationMs: expect.any(Number),
      }),
    );
    expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(
      /secret-|BEGIN PRIVATE KEY|authorization/,
    );
  });

  it('logs successful operations only at debug level without logging response contents', async () => {
    transport.mockResolvedValue(response({ id: 123, slug: 'secret-app-slug' }));
    await adapter.getApp();
    expect(warnLog).not.toHaveBeenCalled();
    expect(debugLog).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'github.operation',
        operation: 'getApp',
        outcome: 'success',
      }),
    );
    expect(JSON.stringify(debugLog.mock.calls)).not.toContain('secret-app-slug');
  });

  it('excludes nested SDK request and response details from failure logs', async () => {
    transport.mockRejectedValue(
      Object.assign(new Error('secret-sdk-message'), {
        status: 500,
        request: { headers: { authorization: 'secret-jwt' }, body: 'secret-client-secret' },
        response: {
          data: { message: 'secret-upstream-message' },
          headers: { 'set-cookie': 'secret-cookie' },
        },
      }),
    );
    await expect(adapter.getApp()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(errorLog).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'github.operation',
        operation: 'getApp',
        errorCode: 'UNAVAILABLE',
      }),
    );
    expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(/secret-|authorization|set-cookie/);
  });

  it('can be injected without starting OAuth routes or making startup API calls', async () => {
    const module = await Test.createTestingModule({ imports: [GitHubApiModule] })
      .overrideProvider(GITHUB_CONFIG)
      .useValue(config)
      .overrideProvider(GITHUB_FETCH)
      .useValue(transport)
      .compile();
    expect(module.get(GitHubApiAdapter)).toBeInstanceOf(GitHubApiAdapter);
    expect(transport).not.toHaveBeenCalled();
    await module.close();
  });

  it('signs App requests with a JWT and returns only the validated App identity', async () => {
    transport.mockResolvedValueOnce(response({ id: 123, slug: 'flowpilot' }));
    await expect(adapter.getApp()).resolves.toEqual({ id: '123', slug: 'flowpilot' });
    const [url, init] = transport.mock.calls[0];
    expect(requestUrl(url)).toBe('https://api.github.com/app');
    const headers = new Headers(init?.headers);
    expect(headers.get('x-github-api-version')).toBe('2026-03-10');
    const jwt = headers.get('authorization')?.replace(/^bearer /i, '') ?? '';
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()) as {
      iss: string;
      exp: number;
      iat: number;
    };
    expect(String(claims.iss)).toBe(config.appId);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(jwt).not.toContain(config.privateKey);
  });

  it('retrieves installation metadata using App authentication', async () => {
    transport.mockResolvedValueOnce(response(installation));
    await expect(adapter.getInstallation('456')).resolves.toMatchObject({
      id: '456',
      appId: '123',
      account: { id: '10' },
      repositorySelection: 'selected',
    });
    expect(requestUrl(transport.mock.calls[0][0])).toBe(
      'https://api.github.com/app/installations/456',
    );
  });

  it('uses the user access token for both identity and organization membership', async () => {
    transport.mockResolvedValueOnce(response({ id: 10, login: 'owner' })).mockResolvedValueOnce(
      response({
        state: 'active',
        role: 'admin',
        organization: { id: 20, login: 'example' },
        user: { id: 10, login: 'owner' },
      }),
    );
    await expect(adapter.getAuthenticatedUser('ghu_user_fixture')).resolves.toEqual({
      id: '10',
      login: 'owner',
    });
    await expect(
      adapter.getOrganizationMembership('ghu_user_fixture', 'example'),
    ).resolves.toMatchObject({
      state: 'active',
      role: 'admin',
      organization: { id: '20' },
      user: { id: '10' },
    });
    expect(requestUrl(transport.mock.calls[1][0])).toBe(
      'https://api.github.com/user/memberships/orgs/example',
    );
    for (const [, init] of transport.mock.calls) {
      expect(new Headers(init?.headers).get('authorization')).toBe('token ghu_user_fixture');
    }
  });

  it.each([
    ['active', 'member'],
    ['pending', 'admin'],
  ])('preserves membership %s/%s rather than granting owner authority', async (state, role) => {
    transport.mockResolvedValueOnce(
      response({
        state,
        role,
        organization: { id: 20, login: 'example' },
        user: { id: 10, login: 'owner' },
      }),
    );
    await expect(
      adapter.getOrganizationMembership('ghu_user_fixture', 'example'),
    ).resolves.toMatchObject({ state, role });
  });

  it('exchanges an OAuth code with PKCE server-side and discards the refresh token', async () => {
    transport.mockResolvedValueOnce(
      response({
        access_token: 'ghu_user_fixture',
        token_type: 'bearer',
        expires_in: 28800,
        refresh_token: 'ghr_discard_fixture',
      }),
    );
    const result = await adapter.exchangeUserCode(
      'code-fixture',
      'v'.repeat(43),
      'http://localhost:3000/api/auth/github/callback',
    );
    expect(result.accessToken).toBe('ghu_user_fixture');
    expect(result.expiresAt?.getTime()).toBeGreaterThan(Date.now());
    expect(result).not.toHaveProperty('refreshToken');
    const [url, init] = transport.mock.calls[0];
    expect(requestUrl(url)).toBe('https://github.com/login/oauth/access_token');
    expect(JSON.parse(jsonBody(init?.body))).toMatchObject({
      client_secret: config.clientSecret,
      code_verifier: 'v'.repeat(43),
    });
    expect(requestUrl(url)).not.toContain(config.clientSecret);
  });

  it('handles non-expiring OAuth responses explicitly', async () => {
    transport.mockResolvedValueOnce(
      response({ access_token: 'ghu_fixture', token_type: 'bearer' }),
    );
    await expect(
      adapter.exchangeUserCode(
        'code',
        'v'.repeat(43),
        'https://flowpilot.example/api/auth/github/callback',
      ),
    ).resolves.toEqual({ accessToken: 'ghu_fixture', expiresAt: null });
  });

  it('sanitizes OAuth errors returned with HTTP 200', async () => {
    transport.mockResolvedValueOnce(
      response({ error: 'bad_verification_code', error_description: config.clientSecret }),
    );
    await expect(
      adapter.exchangeUserCode(
        'code',
        'v'.repeat(43),
        'https://flowpilot.example/api/auth/github/callback',
      ),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'GitHub API request failed (UNAUTHORIZED).',
    });
  });

  it('paginates user installations with the user token', async () => {
    transport
      .mockResolvedValueOnce(
        response({ total_count: 2, installations: [installation] }, 200, {
          link: '<https://api.github.com/user/installations?per_page=100&page=2>; rel="next"',
        }),
      )
      .mockResolvedValueOnce(
        response({ total_count: 2, installations: [{ ...installation, id: 457 }] }),
      );
    expect(
      (await adapter.listUserInstallations('ghu_user_fixture')).map((item) => item.id),
    ).toEqual(['456', '457']);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(new URL(requestUrl(transport.mock.calls[0][0])).searchParams.get('per_page')).toBe(
      '100',
    );
  });

  it('caches installation tokens, supports forced refresh and clears cached authentication', async () => {
    transport.mockImplementation(async () => tokenResponse());
    await adapter.getInstallationToken('456');
    await adapter.getInstallationToken('456');
    expect(transport).toHaveBeenCalledOnce();
    expect(JSON.parse(jsonBody(transport.mock.calls[0][1]?.body))).toEqual({
      permissions: { metadata: 'read' },
    });
    await adapter.getInstallationToken('456', true);
    expect(transport).toHaveBeenCalledTimes(2);
    adapter.clearAuthenticationCache();
    await adapter.getInstallationToken('456');
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it('does not share installation tokens between installations', async () => {
    transport.mockImplementation(async () => tokenResponse());
    await adapter.getInstallationToken('456');
    await adapter.getInstallationToken('457');
    expect(transport).toHaveBeenCalledTimes(2);
    expect(requestUrl(transport.mock.calls[1][0])).toContain('/installations/457/access_tokens');
  });

  it('refreshes an expired installation token on the next request', async () => {
    vi.useFakeTimers();
    transport.mockImplementation(async () => tokenResponse());
    await adapter.getInstallationToken('456');
    vi.setSystemTime(Date.now() + 3600_000);
    await adapter.getInstallationToken('456');
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('discovers every repository page and preserves large numeric IDs losslessly', async () => {
    const large = '9007199254740993';
    transport
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(
        response({ total_count: 2, repositories: [repository] }, 200, {
          link: '<https://api.github.com/installation/repositories?per_page=100&page=2>; rel="next"',
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            repositories: [{ ...repository, id: large, default_branch: null }],
          }).replace(`"${large}"`, large),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
    const result = await adapter.listInstallationRepositories('456');
    expect(result.map((repo) => repo.id)).toEqual(['789', large]);
    expect(result[1]).toMatchObject({
      owner: 'example',
      fullName: 'example/repo',
      defaultBranch: null,
      isPrivate: true,
    });
    expect(new Headers(transport.mock.calls[1][1]?.headers).get('authorization')).toBe(
      'token ghs_installation_fixture',
    );
  });

  it.each([
    '<https://api.github.com/installation/repositories?page=2>; type="application/json"; rel="next"',
    '<https://api.github.com/installation/repositories?page=2>; rel=next',
    '<https://api.github.com/installation/repositories?page=2>; title="Previous, next; pages"; rel="alternate next"',
    '<?page=2>; rel=next',
  ])('follows next links with reordered or unquoted parameters (case %#)', async (link) => {
    transport
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(response({ repositories: [repository] }, 200, { link }))
      .mockResolvedValueOnce(response({ repositories: [{ ...repository, id: 790 }] }));
    await expect(adapter.listInstallationRepositories('456')).resolves.toMatchObject([
      { id: '789' },
      { id: '790' },
    ]);
    expect(requestUrl(transport.mock.calls[2][0])).toBe(
      'https://api.github.com/installation/repositories?page=2',
    );
  });

  it('rejects malformed pagination headers instead of returning a partial snapshot', async () => {
    transport.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(
      response({ repositories: [repository] }, 200, {
        link: '<https://api.github.com/installation/repositories?page=2>; rel="next',
      }),
    );
    await expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('retains large installation IDs in request URLs', async () => {
    transport.mockResolvedValueOnce(tokenResponse());
    await adapter.getInstallationToken('9007199254740993');
    expect(requestUrl(transport.mock.calls[0][0])).toContain(
      '/installations/9007199254740993/access_tokens',
    );
  });

  it('restarts pagination after a single forced token refresh on 401', async () => {
    transport
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(
        response({ repositories: [repository] }, 200, {
          link: '<https://api.github.com/installation/repositories?page=2>; rel="next"',
        }),
      )
      .mockResolvedValueOnce(response({ message: 'expired' }, 401))
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(response({ repositories: [repository] }));
    expect(await adapter.listInstallationRepositories('456')).toHaveLength(1);
    expect(transport).toHaveBeenCalledTimes(5);
  });

  it('does not loop on persistent installation authentication failure', async () => {
    transport
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(response({}, 401))
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(response({}, 401));
    await expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(transport).toHaveBeenCalledTimes(4);
  });

  it('rejects an incomplete discovery snapshot when a later page fails', async () => {
    transport
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(
        response({ repositories: [repository] }, 200, {
          link: '<https://api.github.com/installation/repositories?page=2>; rel="next"',
        }),
      )
      .mockResolvedValueOnce(response({ message: 'private diagnostic' }, 503));
    await expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });

  it('does not treat an upstream conflict as an empty repository snapshot', async () => {
    transport.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(response({}, 409));
    await expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });

  it.each([
    'https://untrusted.example/installation/repositories?page=2',
    'https://api.github.com/user/installations?page=2',
    'https://api.github.com/installation/repositories?per_page=100',
    '//untrusted.example/installation/repositories?page=2',
    'https://fixture@api.github.com/installation/repositories?page=2',
    'https://api.github.com/installation/repositories?page=2#unexpected',
  ])(
    'rejects unsafe or cyclic pagination links before sending credentials (case %#)',
    async (next) => {
      transport.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(
        response({ repositories: [repository] }, 200, {
          link: `<${next}>; type="application/json"; rel=next`,
        }),
      );
      await expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
        code: 'INVALID_RESPONSE',
      });
      expect(transport).toHaveBeenCalledTimes(2);
    },
  );

  it.each([403, 404])(
    'fails closed when GitHub refuses the organization membership check with %s',
    async (status) => {
      transport.mockResolvedValueOnce(response({ message: 'not accessible' }, status));
      await expect(
        adapter.getOrganizationMembership('ghu_user_fixture', 'example'),
      ).rejects.toMatchObject({ code: status === 403 ? 'FORBIDDEN' : 'NOT_FOUND' });
      expect(transport).toHaveBeenCalledOnce();
    },
  );

  it('rejects unknown organization roles rather than treating them as owners', async () => {
    transport.mockResolvedValueOnce(
      response({
        state: 'active',
        role: 'custom-role',
        organization: { id: 20, login: 'example' },
        user: { id: 10, login: 'owner' },
      }),
    );
    await expect(
      adapter.getOrganizationMembership('ghu_user_fixture', 'example'),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('preserves suspension metadata for a later authorization decision', async () => {
    const suspendedAt = new Date().toISOString();
    transport.mockResolvedValueOnce(response({ ...installation, suspended_at: suspendedAt }));
    await expect(adapter.getInstallation('456')).resolves.toMatchObject({ suspendedAt });
  });

  it('deduplicates concurrent token minting for the same installation', async () => {
    transport.mockImplementation(async () => tokenResponse());
    await Promise.all([adapter.getInstallationToken('456'), adapter.getInstallationToken('456')]);
    expect(transport).toHaveBeenCalledOnce();
  });

  it('evicts token cache entries after one hundred installations', async () => {
    transport.mockImplementation(async () => tokenResponse());
    for (let id = 1; id <= 101; id++) await adapter.getInstallationToken(String(id));
    await adapter.getInstallationToken('1');
    expect(transport).toHaveBeenCalledTimes(102);
  });

  it('rejects token responses with an expired lifetime', async () => {
    transport.mockResolvedValueOnce(
      response(
        { token: 'ghs_fixture', expires_at: new Date(Date.now() - 1000).toISOString() },
        201,
      ),
    );
    await expect(adapter.getInstallationToken('456')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('bounds the whole paginated discovery even when individual requests complete within five seconds', async () => {
    useFakeAbortTimeouts();
    let page = 1;
    transport.mockImplementation(async (url, init) => {
      if (requestUrl(url).includes('/access_tokens')) return tokenResponse();
      await new Promise<void>((resolve, reject) => {
        setTimeout(resolve, 4500);
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('aborted', 'AbortError')),
          { once: true },
        );
      });
      page++;
      return response({ repositories: [repository] }, 200, {
        link: `<https://api.github.com/installation/repositories?page=${page}>; rel="next"`,
      });
    });
    const assertion = expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(30_000);
    await assertion;
  });

  it('ends discovery at thirty seconds when a 401 at second 29 starts a slow token refresh', async () => {
    useFakeAbortTimeouts();
    let mints = 0;
    let pages = 0;
    transport.mockImplementation(async (url) => {
      if (requestUrl(url).includes('/access_tokens')) {
        mints++;
        if (mints === 2) await new Promise((resolve) => setTimeout(resolve, 4000));
        return tokenResponse();
      }
      pages++;
      await new Promise((resolve) => setTimeout(resolve, pages <= 6 ? 4500 : 2000));
      if (pages === 7) return response({}, 401);
      return response({ repositories: [repository] }, 200, {
        link: `<https://api.github.com/installation/repositories?page=${pages + 1}>; rel="next"`,
      });
    });

    const assertion = expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    // JWT signing uses real WebCrypto work; let it finish without advancing the fake clock.
    await vi.waitFor(() => expect(mints).toBe(1), { interval: 0 });
    await vi.advanceTimersByTimeAsync(29_000);
    await vi.waitFor(() => expect(mints).toBe(2), { interval: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(mints).toBe(2);
    expect(pages).toBe(7);
    // Finish the independently bounded mint and verify discovery does not start another page.
    await vi.advanceTimersByTimeAsync(3000);
    expect(pages).toBe(7);
  });

  it.each([true, false])(
    'isolates a short token-wait deadline from other callers (starts first: %s)',
    async (startsFirst) => {
      useFakeAbortTimeouts();
      transport.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 4000));
        return tokenResponse();
      });
      const signal = AbortSignal.timeout(1000);
      const first = startsFirst ? undefined : adapter.getInstallationToken('456');
      const short = adapter.getInstallationToken('456', false, signal);
      const long = first ?? adapter.getInstallationToken('456');
      const assertion = expect(short).rejects.toMatchObject({ code: 'TIMEOUT' });

      await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce(), { interval: 0 });
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
      expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(false);
      const another = adapter.getInstallationToken('456');
      await vi.advanceTimersByTimeAsync(3000);
      await expect(long).resolves.toMatchObject({ token: 'ghs_installation_fixture' });
      await expect(another).resolves.toMatchObject({ token: 'ghs_installation_fixture' });
      expect(transport).toHaveBeenCalledOnce();
    },
  );

  it('rejects an expired token-wait deadline before making a request', async () => {
    await expect(
      adapter.getInstallationToken('456', true, AbortSignal.abort()),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [500, 'UNAVAILABLE'],
  ])('maps HTTP %s to %s without returning provider diagnostics', async (status, code) => {
    transport.mockResolvedValueOnce(response({ message: config.clientSecret }, Number(status)));
    await expect(adapter.getApp()).rejects.toMatchObject({
      code,
      message: `GitHub API request failed (${code}).`,
    });
  });

  it.each([403, 429])('handles rate limit HTTP %s without sleeping/retrying', async (status) => {
    transport.mockResolvedValueOnce(
      response({ message: 'rate limit exceeded' }, status, { 'retry-after': '45' }),
    );
    await expect(adapter.getApp()).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 45,
    });
    expect(transport).toHaveBeenCalledOnce();
  });

  it.each(['identity', 'membership', 'installations'] as const)(
    'labels confirmed user-token rejection from %s',
    async (operation) => {
      transport.mockResolvedValueOnce(response({}, 401));
      const request =
        operation === 'identity'
          ? adapter.getAuthenticatedUser('ghu_fixture')
          : operation === 'membership'
            ? adapter.getOrganizationMembership('ghu_fixture', 'example')
            : adapter.listUserInstallations('ghu_fixture');
      await expect(request).rejects.toMatchObject({ code: 'UNAUTHORIZED', credentialType: 'user' });
    },
  );
  it.each(['metadata', 'mint'] as const)(
    'labels App JWT rejection during %s',
    async (operation) => {
      transport.mockResolvedValueOnce(response({}, 401));
      const request =
        operation === 'metadata'
          ? adapter.getInstallation('456')
          : adapter.getInstallationToken('456');
      await expect(request).rejects.toMatchObject({ code: 'UNAUTHORIZED', credentialType: 'app' });
    },
  );
  it('labels installation-token rejection after its bounded refresh', async () => {
    transport
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(response({}, 401))
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(response({}, 401));
    await expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      credentialType: 'installation',
    });
  });
  it('keeps App mint failures distinct during repository discovery', async () => {
    transport.mockResolvedValueOnce(response({}, 401));
    await expect(adapter.listInstallationRepositories('456')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      credentialType: 'app',
    });
  });
  it('labels OAuth exchange rejection separately from user-token rejection', async () => {
    transport.mockResolvedValueOnce(response({ error: 'bad_verification_code' }));
    await expect(
      adapter.exchangeUserCode('code', 'v'.repeat(43), 'http://localhost/callback'),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED', credentialType: 'oauth' });
  });

  it('recognizes primary rate limits using response headers', async () => {
    transport.mockResolvedValueOnce(
      response({}, 403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60),
      }),
    );
    await expect(adapter.getApp()).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 60,
    });
  });

  it('sanitizes transport failures containing credentials', async () => {
    transport.mockRejectedValueOnce(new Error(config.clientSecret));
    await expect(adapter.getApp()).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: 'GitHub API request failed (UNAVAILABLE).',
    });
  });

  it('translates native timeout errors wrapped by Octokit into a safe GitHub error', async () => {
    transport.mockRejectedValueOnce(
      new DOMException('Private transport diagnostic', 'TimeoutError'),
    );
    await expect(adapter.getApp()).rejects.toMatchObject({
      code: 'TIMEOUT',
      message: 'GitHub API request failed (TIMEOUT).',
    });
  });

  it('aborts hanging HTTP requests after five seconds', async () => {
    useFakeAbortTimeouts();
    transport.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    const assertion = expect(
      adapter.getAuthenticatedUser('ghu_user_fixture'),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
  });

  it('gives reused App client requests independent timeout signals', async () => {
    useFakeAbortTimeouts();
    transport.mockImplementation(async () => response(installation));
    await expect(adapter.getInstallation('456')).resolves.toMatchObject({ id: '456' });
    const firstSignal = transport.mock.calls[0][1]?.signal;
    await vi.advanceTimersByTimeAsync(5_001);
    expect(firstSignal?.aborted).toBe(true);
    await expect(adapter.getInstallation('456')).resolves.toMatchObject({ id: '456' });
    const secondSignal = transport.mock.calls[1][1]?.signal;
    expect(secondSignal).not.toBe(firstSignal);
    expect(secondSignal?.aborted).toBe(false);
  });

  it('keeps concurrent App requests independent and gives a later request its full deadline', async () => {
    useFakeAbortTimeouts();
    transport.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    const first = expect(adapter.getInstallation('456')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1), { interval: 0 });
    await vi.advanceTimersByTimeAsync(1_000);
    const second = expect(adapter.getInstallation('457')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(2), { interval: 0 });
    await vi.advanceTimersByTimeAsync(4_000);
    await first;
    expect(transport.mock.calls[1][1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(999);
    expect(transport.mock.calls[1][1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await second;
  });

  it.each([200, 401, 429])(
    'reports TIMEOUT when HTTP %s headers arrive but the JSON body stalls',
    async (status) => {
      useFakeAbortTimeouts();
      transport.mockImplementation(async (_url, init) => {
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"id":'));
            init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), {
              once: true,
            });
          },
        });
        return new Response(body, { status, headers: { 'content-type': 'application/json' } });
      });
      const assertion = expect(
        adapter.getAuthenticatedUser('ghu_user_fixture'),
      ).rejects.toMatchObject({
        code: 'TIMEOUT',
        message: 'GitHub API request failed (TIMEOUT).',
      });
      await vi.advanceTimersByTimeAsync(4_999);
      expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
      expect(transport).toHaveBeenCalledOnce();
    },
  );

  it('accepts a JSON body that finishes before the request deadline', async () => {
    useFakeAbortTimeouts();
    transport.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              setTimeout(() => {
                controller.enqueue(new TextEncoder().encode('{"id":10,"login":"owner"}'));
                controller.close();
              }, 4_000);
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    );
    const assertion = expect(
      adapter.getAuthenticatedUser('ghu_user_fixture'),
    ).resolves.toMatchObject({
      id: '10',
      login: 'owner',
    });
    await vi.advanceTimersByTimeAsync(4_000);
    await assertion;
  });

  it('rejects malformed API data rather than returning unchecked objects', async () => {
    transport.mockResolvedValueOnce(response({ id: -1, login: 'invalid' }));
    await expect(adapter.getAuthenticatedUser('ghu_user_fixture')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('rejects invalid IDs and OAuth input before making HTTP calls', async () => {
    await expect(adapter.getInstallation('9223372036854775808')).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(adapter.getInstallation('../other')).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(
      adapter.exchangeUserCode('code', 'short', 'https://flowpilot.example/callback'),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(transport).not.toHaveBeenCalled();
  });
});
