import { Inject, Injectable, Logger } from '@nestjs/common';
import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';
import { z } from 'zod';
import { getLinkTarget } from '../common/http/link-header.js';
import { createTimeoutSignal } from '../common/http/timed-fetch.js';
import { recordOrEmpty } from '../common/utils/record.util.js';
import { requestContext } from '../common/logging/request-context.js';
import { GITHUB_CONFIG, type GitHubConfig } from './github.config.js';
import { GitHubApiError, type GitHubCredentialType } from './github-api.error.js';
import {
  appSchema,
  credentialSchema,
  githubIdSchema,
  installationSchema,
  installationTokenSchema,
  membershipSchema,
  organizationNameSchema,
  repositorySchema,
  userSchema,
  userCodeInputSchema,
  userTokenSchema,
  type GitHubInstallation,
  type GitHubRepository,
  type GitHubInstallationToken,
} from './github.schemas.js';

export const GITHUB_FETCH = Symbol('GITHUB_FETCH');
const GITHUB_API_VERSION = '2026-03-10';
const REQUEST_TIMEOUT_MS = 5_000;
const LISTING_TIMEOUT_MS = 30_000;

type GitHubOperation =
  | 'getApp'
  | 'getInstallation'
  | 'getAuthenticatedUser'
  | 'exchangeUserCode'
  | 'getOrganizationMembership'
  | 'listUserInstallations'
  | 'createInstallationToken'
  | 'listInstallationRepositories';
const quietLog = { debug() {}, info() {}, warn() {}, error() {} };

@Injectable()
export class GitHubApiAdapter {
  private readonly logger = new Logger(GitHubApiAdapter.name);
  private appClient: Octokit;
  private readonly tokens = new Map<string, GitHubInstallationToken>();
  private readonly pendingTokens = new Map<string, Promise<GitHubInstallationToken>>();
  private authenticationVersion = 0;

  constructor(
    @Inject(GITHUB_CONFIG) private readonly config: GitHubConfig,
    @Inject(GITHUB_FETCH) private readonly fetch: typeof globalThis.fetch,
  ) {
    this.appClient = this.createAppClient();
  }

  private client(options: ConstructorParameters<typeof Octokit>[0] = {}): Octokit {
    const client = new Octokit({
      ...options,
      log: quietLog,
      request: { fetch: this.fetch },
    });
    client.request = client.request.defaults({
      headers: { 'X-GitHub-Api-Version': GITHUB_API_VERSION },
    });
    client.hook.wrap('request', async (request, options) => {
      const signal = createTimeoutSignal(REQUEST_TIMEOUT_MS, options.request.signal);
      // Octokit can share request defaults between calls. Replace the nested
      // options so this deadline cannot poison later or concurrent requests.
      options.request = { ...options.request, signal };
      try {
        const response = await request(options);
        // Octokit may swallow response-body read errors, including aborts.
        // Check after its parsing as well as when it throws an HTTP error.
        if (signal.aborted) throw new GitHubApiError('TIMEOUT');
        return response;
      } catch (error) {
        if (signal.aborted) throw new GitHubApiError('TIMEOUT');
        throw error;
      }
    });
    return client;
  }

  private createAppClient(): Octokit {
    return this.client({
      authStrategy: createAppAuth,
      auth: { appId: this.config.appId, privateKey: this.config.privateKey },
    });
  }

  // The future connection service calls this when it observes disconnect/revocation.
  clearAuthenticationCache(): void {
    this.authenticationVersion++;
    this.tokens.clear();
    this.pendingTokens.clear();
    this.appClient = this.createAppClient();
  }

  async getApp(): Promise<z.output<typeof appSchema>> {
    return this.run('getApp', 'app', async () =>
      this.parse(appSchema, (await this.appClient.request('GET /app')).data),
    );
  }

  async getInstallation(installationId: string): Promise<GitHubInstallation> {
    const id = this.input(githubIdSchema, installationId);
    return this.run('getInstallation', 'app', async () =>
      this.parse(
        installationSchema,
        (await this.appClient.request(`GET /app/installations/${id}`)).data,
      ),
    );
  }

  async getAuthenticatedUser(userAccessToken: string): Promise<z.output<typeof userSchema>> {
    const client = this.client({ auth: this.input(credentialSchema, userAccessToken) });
    return this.run('getAuthenticatedUser', 'user', async () =>
      this.parse(userSchema, (await client.request('GET /user')).data),
    );
  }

  // Protocol exchange only. State, browser binding, sessions and redirect handling belong to FP-003B.
  async exchangeUserCode(
    code: string,
    verifier: string,
    redirectUri: string,
  ): Promise<z.output<typeof userTokenSchema>> {
    const input = this.input(userCodeInputSchema, { code, verifier, redirectUri });
    return this.run('exchangeUserCode', 'oauth', async () => {
      const response = await this.client().request(
        'POST https://github.com/login/oauth/access_token',
        {
          headers: { accept: 'application/json' },
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          code: input.code,
          code_verifier: input.verifier,
          redirect_uri: input.redirectUri,
        },
      );
      if (recordOrEmpty(response.data).error)
        throw new GitHubApiError('UNAUTHORIZED', undefined, 'oauth');
      // Refresh tokens are deliberately not returned or persisted in this MVP.
      return this.parse(userTokenSchema, response.data);
    });
  }

  async getOrganizationMembership(
    userAccessToken: string,
    organization: string,
  ): Promise<z.output<typeof membershipSchema>> {
    const client = this.client({ auth: this.input(credentialSchema, userAccessToken) });
    const org = this.input(organizationNameSchema, organization);
    return this.run('getOrganizationMembership', 'user', async () =>
      this.parse(
        membershipSchema,
        (await client.request('GET /user/memberships/orgs/{org}', { org })).data,
      ),
    );
  }

  async listUserInstallations(userAccessToken: string): Promise<GitHubInstallation[]> {
    const client = this.client({ auth: this.input(credentialSchema, userAccessToken) });
    return this.run('listUserInstallations', 'user', () =>
      this.paginate(
        client,
        '/user/installations',
        'installations',
        installationSchema,
        AbortSignal.timeout(LISTING_TIMEOUT_MS),
      ),
    );
  }

  async getInstallationToken(
    installationId: string,
    refresh = false,
    signal?: AbortSignal,
  ): Promise<GitHubInstallationToken> {
    const id = this.input(githubIdSchema, installationId);
    if (signal?.aborted) throw new GitHubApiError('TIMEOUT');
    if (refresh) this.tokens.delete(id);
    const cached = this.tokens.get(id);
    if (!refresh && cached && Date.parse(cached.expiresAt) > Date.now() + 60_000)
      return { ...cached };
    const pending = this.pendingTokens.get(id);
    if (pending) return this.waitForToken(pending, signal);
    if (this.pendingTokens.size >= 100) throw new GitHubApiError('UNAVAILABLE');
    const version = this.authenticationVersion;
    const promise: Promise<GitHubInstallationToken> = this.run(
      'createInstallationToken',
      'app',
      async () => {
        // auth-app 8.3.1 coerces installationId through Number. Keep the exact string in this REST URL.
        const { data } = await this.appClient.request(
          `POST /app/installations/${id}/access_tokens`,
          {
            permissions: { metadata: 'read' },
          },
        );
        const raw = recordOrEmpty(data);
        const token = this.parse(installationTokenSchema, {
          token: raw.token,
          expiresAt: raw.expires_at,
        });
        if (Date.parse(token.expiresAt) <= Date.now()) throw new GitHubApiError('INVALID_RESPONSE');
        if (version === this.authenticationVersion) {
          if (this.tokens.size >= 100) {
            const oldest = this.tokens.keys().next().value;
            if (oldest !== undefined) this.tokens.delete(oldest);
          }
          this.tokens.set(id, token);
        }
        return token;
      },
    ).finally(() => {
      if (this.pendingTokens.get(id) === promise) this.pendingTokens.delete(id);
    });
    this.pendingTokens.set(id, promise);
    return this.waitForToken(promise, signal);
  }

  private async waitForToken(
    promise: Promise<GitHubInstallationToken>,
    signal?: AbortSignal,
  ): Promise<GitHubInstallationToken> {
    if (!signal) return { ...(await promise) };
    // A caller's deadline must not cancel a shared mint needed by other callers.
    // The mint keeps its five-second HTTP timeout and owns pendingTokens cleanup.
    return new Promise((resolve, reject) => {
      const abort = () => reject(new GitHubApiError('TIMEOUT'));
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
      void promise.then(
        (token) => {
          signal.removeEventListener('abort', abort);
          resolve({ ...token });
        },
        (error: unknown) => {
          signal.removeEventListener('abort', abort);
          reject(error);
        },
      );
    });
  }

  async listInstallationRepositories(installationId: string): Promise<GitHubRepository[]> {
    const id = this.input(githubIdSchema, installationId);
    const signal = AbortSignal.timeout(LISTING_TIMEOUT_MS);
    // Retry the entire listing once, so a failed page never returns a partial snapshot.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { token } = await this.getInstallationToken(id, attempt === 1, signal);
      try {
        return await this.run('listInstallationRepositories', 'installation', async () => {
          return this.paginate(
            this.client({ auth: token }),
            '/installation/repositories',
            'repositories',
            repositorySchema,
            signal,
          );
        });
      } catch (error) {
        if (!(error instanceof GitHubApiError) || error.code !== 'UNAUTHORIZED' || attempt === 1) {
          throw error;
        }
      }
    }
    throw new GitHubApiError('UNAUTHORIZED', undefined, 'installation');
  }

  private async paginate<S extends z.ZodType>(
    client: Octokit,
    path: string,
    collection: string,
    schema: S,
    signal: AbortSignal,
  ): Promise<z.output<S>[]> {
    const items: z.output<S>[] = [];
    const visited = new Set<string>();
    let next: string | undefined = `https://api.github.com${path}?per_page=100`;
    while (next) {
      if (signal.aborted) throw new GitHubApiError('TIMEOUT');
      const url: URL = new URL(next);
      if (
        url.origin !== 'https://api.github.com' ||
        url.pathname !== path ||
        url.username ||
        url.password ||
        url.hash ||
        visited.has(url.href)
      ) {
        throw new GitHubApiError('INVALID_RESPONSE');
      }
      visited.add(url.href);
      const response: { data: unknown; headers: { link?: string } } = await client.request(
        `GET ${url.href}`,
        { request: { signal } },
      );
      items.push(...this.parse(z.array(schema), recordOrEmpty(response.data)[collection]));
      try {
        const target = getLinkTarget(response.headers.link, 'next');
        next = target === undefined ? undefined : new URL(target, url).href;
      } catch {
        throw new GitHubApiError('INVALID_RESPONSE');
      }
    }
    return items;
  }

  private input<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
    const result = schema.safeParse(value);
    if (!result.success) throw new GitHubApiError('INVALID_INPUT');
    return result.data;
  }

  private parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
    const result = schema.safeParse(value);
    if (!result.success) throw new GitHubApiError('INVALID_RESPONSE');
    return result.data;
  }

  private async run<T>(
    name: GitHubOperation,
    credentialType: GitHubCredentialType,
    operation: () => Promise<T>,
  ): Promise<T> {
    const started = performance.now();
    let failure: GitHubApiError | undefined;
    try {
      return await operation();
    } catch (error) {
      failure = this.normalizeError(error, credentialType);
      throw failure;
    } finally {
      // Explicit fields only: SDK errors can contain tokens, request bodies and URLs.
      const entry = {
        event: 'github.operation',
        requestId: requestContext.getStore()?.requestId,
        operation: name,
        credentialType,
        outcome: failure ? 'failure' : 'success',
        errorCode: failure?.code,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        requestTimeoutMs: REQUEST_TIMEOUT_MS,
        ...(['listUserInstallations', 'listInstallationRepositories'].includes(name)
          ? { listingTimeoutMs: LISTING_TIMEOUT_MS }
          : {}),
      };
      if (
        failure &&
        (['TIMEOUT', 'UNAVAILABLE', 'INVALID_RESPONSE', 'INVALID_INPUT'].includes(failure.code) ||
          (failure.code === 'UNAUTHORIZED' && credentialType === 'app'))
      )
        this.logger.error(entry);
      else if (failure) this.logger.warn(entry);
      else this.logger.debug(entry);
    }
  }

  private normalizeError(error: unknown, credentialType: GitHubCredentialType): GitHubApiError {
    if (error instanceof GitHubApiError) return error;
    const failure = recordOrEmpty(error);
    if (failure.cause instanceof GitHubApiError) return failure.cause;
    if (
      [failure.name, recordOrEmpty(failure.cause).name].some(
        (name) => name === 'AbortError' || name === 'TimeoutError',
      )
    )
      return new GitHubApiError('TIMEOUT');
    const status = failure.status;
    const response = recordOrEmpty(failure.response);
    const headers = recordOrEmpty(response.headers);
    const message = recordOrEmpty(response.data).message;
    if (
      status === 429 ||
      (status === 403 &&
        (headers['x-ratelimit-remaining'] === '0' ||
          headers['retry-after'] ||
          (typeof message === 'string' && /rate limit/i.test(message))))
    ) {
      const retry = Number(headers['retry-after']);
      const reset = Number(headers['x-ratelimit-reset']) - Math.floor(Date.now() / 1000);
      const seconds = Number.isFinite(retry) && retry > 0 ? retry : reset;
      return new GitHubApiError(
        'RATE_LIMITED',
        Math.min(86400, Math.max(1, Math.ceil(Number.isFinite(seconds) ? seconds : 60))),
        credentialType,
      );
    }
    if (status === 401) return new GitHubApiError('UNAUTHORIZED', undefined, credentialType);
    if (status === 403) return new GitHubApiError('FORBIDDEN', undefined, credentialType);
    if (status === 404) return new GitHubApiError('NOT_FOUND', undefined, credentialType);
    return new GitHubApiError('UNAVAILABLE', undefined, credentialType);
  }
}
