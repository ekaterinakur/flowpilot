import { test, expect, type Page, type APIRequestContext, type Cookie } from '@playwright/test';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import type { GitHubInstallationDto } from '@flowpilot/contracts/github';

let session: AuthSessionDto;
let sessionCookies: Cookie[];

async function authenticate(request: APIRequestContext, code = 'browser-fixture') {
  const start = await request.get('/api/auth/github', { maxRedirects: 0 });
  expect(start.status()).toBe(303);
  const state = new URL(start.headers().location).searchParams.get('state');
  const callback = await request.get(`/api/auth/github/callback?state=${state}&code=${code}`, {
    maxRedirects: 0,
  });
  expect(callback.status()).toBe(303);
  return (await request.get('/api/auth/session')).json() as Promise<AuthSessionDto>;
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' });
  session = await authenticate(context.request);
  sessionCookies = await context.cookies();
  await context.close();
});
const installation: GitHubInstallationDto = {
  id: 'installation',
  githubInstallationId: '9007199254740993',
  accountId: '123',
  accountLogin: 'fixture-owner',
  accountType: 'USER',
  status: 'ACTIVE',
  repositorySelection: 'SELECTED',
  lastSyncedAt: null,
};

async function mockSession(page: Page) {
  await page.context().addCookies(sessionCookies);
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: session }));
  await page.route('**/api/workspaces/*/github/installations', (route) =>
    route.fulfill({ json: [installation] }),
  );
}

test('server renders isolated sessions and hydration avoids a duplicate initial session request', async ({
  page,
  browser,
}) => {
  const anonymous = await page.request.get('/connections/github');
  expect(await anonymous.text()).toContain('Sign in to your workspace');
  await page.context().addCookies(sessionCookies);
  const authenticated = await page.request.get('/connections/github');
  const html = await authenticated.text();
  expect(html).toContain('browser-owner');
  const cookie = sessionCookies.find((value) => value.name === 'flowpilot_session')!;
  expect(html).not.toContain(cookie.value);

  const other = await browser.newContext({ baseURL: 'http://127.0.0.1:3100' });
  try {
    await authenticate(other.request, 'other-user');
    const otherHtml = await (await other.request.get('/connections/github')).text();
    expect(otherHtml).toContain('browser-other-owner');
    expect(otherHtml).not.toContain('"login":"browser-owner"');
  } finally {
    await other.close();
  }

  let sessionRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/auth/session') sessionRequests++;
  });
  await page.goto('/connections/github');
  await expect(page.getByText('Signed in as')).toContainText('browser-owner');
  await expect(
    page.getByRole('button', { name: 'Discover installations', exact: true }),
  ).toBeEnabled();
  expect(sessionRequests).toBe(0);
});

test('real Next rewrite + Nest + PostgreSQL: OAuth cookies, connection, repositories, sync and disconnect', async ({
  page,
  context,
}) => {
  const health = await page.request.get('/api/health');
  expect(health.ok()).toBeTruthy();
  expect(health.headers()['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  expect(await health.json()).toMatchObject({ service: 'flowpilot-api' });
  await page.route('https://github.com/login/oauth/authorize?**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>GitHub authorization fixture</h1>' }),
  );
  await page.goto('/connections/github');
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toHaveAttribute(
    'href',
    '/api/auth/github',
  );
  const start = await context.request.get('/api/auth/github', { maxRedirects: 0 });
  expect(start.status()).toBe(303);
  const authorization = new URL(start.headers().location);
  expect(authorization.origin).toBe('https://github.com');
  // Navigate separately to intercept GitHub without following any live redirect chain.
  await page.goto(authorization.href);
  await expect(page.getByRole('heading', { name: 'GitHub authorization fixture' })).toBeVisible();
  expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
  expect(authorization.searchParams.get('redirect_uri')).toBe(
    'http://127.0.0.1:3100/api/auth/github/callback',
  );
  const state = authorization.searchParams.get('state')!;
  const binding = (await context.cookies('http://127.0.0.1:3100')).find((cookie) =>
    cookie.name.startsWith('flowpilot_oauth_'),
  );
  expect(binding?.httpOnly).toBe(true);
  expect(binding?.sameSite).toBe('Lax');
  await page.goto(`/api/auth/github/callback?state=${state}&code=browser-fixture`);
  await expect(page.getByText('Signed in as')).toContainText('browser-owner');
  expect(
    (await context.cookies()).some(
      (cookie) => cookie.name === 'flowpilot_session' && cookie.httpOnly,
    ),
  ).toBe(true);
  expect(
    (await context.cookies()).some((cookie) => cookie.name === `flowpilot_oauth_${state}`),
  ).toBe(false);
  await page.getByRole('button', { name: 'Discover installations', exact: true }).click();
  await page.getByRole('button', { name: 'Connect browser-owner', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Connected browser-owner.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'View repositories' }).click();
  await expect(page.getByText('No repositories in the local snapshot.')).toBeVisible();
  await page.getByRole('button', { name: 'Synchronize repositories' }).click();
  await expect(page.getByText('Synchronized 25 repositories.')).toBeVisible();
  await page.screenshot({ path: 'test-results/github-connections-desktop.png', fullPage: true });
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Repositories for browser-owner' }).getByRole('listitem'),
  ).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Repositories for browser-owner' }).getByRole('listitem'),
  ).toHaveCount(20);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Synchronize repositories' }).click();
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Repositories for browser-owner' }).getByRole('listitem'),
  ).toHaveCount(20);
  const csrfStatus = await page.evaluate(
    async () => (await fetch('/api/auth/logout', { method: 'POST' })).status,
  );
  expect(csrfStatus).toBe(403);
  expect((await page.request.get('/api/auth/session')).status()).toBe(200);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Disconnect browser-owner', exact: true }).click();
  await expect(page.getByText('No GitHub installations connected')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
  expect((await page.request.get('/api/auth/session')).status()).toBe(401);
  expect((await context.cookies()).some((cookie) => cookie.name === 'flowpilot_session')).toBe(
    false,
  );
  await page.goto(`/api/auth/github/callback?state=${state}&code=browser-fixture`);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('invalid or expired');
});

test('real OAuth denial returns to a safe sign-in screen', async ({ page, context }) => {
  const response = await context.request.get('/api/auth/github', { maxRedirects: 0 });
  const state = new URL(response.headers().location).searchParams.get('state');
  await page.goto(
    `/api/auth/github/callback?state=${state}&error=access_denied&error_description=untrusted`,
  );
  await expect(page.getByRole('main').getByRole('alert')).toContainText('sign-in was denied');
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
  expect(page.url()).not.toContain('untrusted');
});

for (const status of [401, 403, 404, 409, 429, 502, 503]) {
  test(`handles installation error ${status} without exposing provider diagnostics`, async ({
    page,
  }) => {
    await mockSession(page);
    await page.route('**/api/workspaces/*/github/installations/discovery', (route) =>
      route.fulfill({
        status,
        headers: { 'Retry-After': '7' },
        json: { message: 'secret-provider-credential' },
      }),
    );
    await page.goto('/connections/github');
    await page.getByRole('button', { name: 'Discover installations', exact: true }).click();
    if (status === 401)
      await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
    else {
      await expect(page.getByRole('main').getByRole('alert')).toContainText('7 seconds');
      await expect(page.getByText('Signed in as')).toBeVisible();
    }
    await expect(page.locator('body')).not.toContainText('secret-provider-credential');
  });
}

test('loading, single sync request, partial-failure snapshot preservation and disconnect cancellation', async ({
  page,
}) => {
  await mockSession(page);
  let complete!: () => void;
  const gate = new Promise<void>((resolve) => {
    complete = resolve;
  });
  let syncs = 0;
  await page.route('**/repositories?**', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 'r',
            githubRepositoryId: '1',
            owner: 'fixture-owner',
            name: 'saved',
            fullName: 'fixture-owner/saved',
            defaultBranch: 'main',
            isPrivate: true,
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.route('**/sync', async (route) => {
    syncs++;
    expect(route.request().headers()['x-flowpilot-csrf']).toBe('1');
    await gate;
    await route.fulfill({ status: 502, json: { message: 'provider detail' } });
  });
  await page.goto('/connections/github');
  await page.getByRole('button', { name: 'View repositories' }).click();
  await expect(page.getByText('fixture-owner/saved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Synchronize repositories' }).click();
  await expect(page.getByRole('button', { name: 'Synchronizing…' })).toBeDisabled();
  await page.getByRole('button', { name: 'Synchronizing…' }).evaluate((button) => {
    (button as HTMLButtonElement).click();
  });
  await page.getByRole('button', { name: 'Hide repositories' }).click();
  await page.getByRole('button', { name: 'View repositories' }).click();
  await expect(page.getByRole('button', { name: 'Synchronizing…' })).toBeDisabled();
  expect(syncs).toBe(1);
  complete();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'GitHub is temporarily unavailable',
  );
  await expect(page.getByText('fixture-owner/saved', { exact: true })).toBeVisible();
  await page.getByRole('alert').getByRole('button', { name: 'Retry listing' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('fixture-owner/saved', { exact: true })).toBeVisible();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Disconnect fixture-owner' }).click();
  await expect(page.getByRole('heading', { name: 'fixture-owner', exact: true })).toBeVisible();
});

test('cursor navigation handles page loading and failure, retries the cursor and resets after sync', async ({
  page,
}) => {
  await mockSession(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let fail = true;
  let synchronized = false;
  const requests: (string | null)[] = [];
  const repository = (id: string) => ({
    id,
    githubRepositoryId: id,
    owner: 'fixture-owner',
    name: id,
    fullName: `fixture-owner/${id}`,
    defaultBranch: 'main',
    isPrivate: true,
  });
  await page.route('**/repositories?**', async (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get('cursor');
    expect(url.searchParams.get('limit')).toBe('20');
    requests.push(cursor);
    if (cursor === 'next' && fail) {
      await gate;
      await route.fulfill({ status: 503 });
    } else
      await route.fulfill({
        json: {
          items: [repository(cursor ? 'second' : synchronized ? 'refreshed' : 'first')],
          nextCursor: cursor ? null : synchronized ? 'new-next' : 'next',
        },
      });
  });
  await page.route('**/sync', (route) => {
    synchronized = true;
    return route.fulfill({
      json: { repositoryCount: 2, synchronizedAt: new Date().toISOString() },
    });
  });
  await page.goto('/connections/github');
  await page.getByRole('button', { name: 'View repositories' }).click();
  await expect(page.getByText('fixture-owner/first', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Loading repositories' })).toBeVisible();
  release();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'FlowPilot is temporarily unavailable',
  );
  await expect(page.getByRole('button', { name: 'Previous', exact: true })).toBeEnabled();
  fail = false;
  await page.getByRole('button', { name: 'Retry listing' }).click();
  await expect(page.getByText('fixture-owner/second', { exact: true })).toBeVisible();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Synchronize repositories' }).click();
  await expect(page.getByText('fixture-owner/refreshed', { exact: true })).toBeVisible();
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
  expect(requests.filter((cursor) => cursor === 'next')).toHaveLength(2);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  expect(requests.at(-1)).toBe('new-next');
});

test('expired sessions clear protected views; suspended installations remain disconnectable', async ({
  page,
}) => {
  await authenticate(page.context().request, 'expires-soon');
  await page.route('**/api/workspaces/*/github/installations', (route) =>
    route.fulfill({ json: [{ ...installation, status: 'SUSPENDED' }] }),
  );
  await page.goto('/connections/github');
  await expect(page.getByText('Suspended', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View repositories' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Disconnect fixture-owner' })).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
  await expect(page.getByText('Suspended', { exact: true })).toHaveCount(0);
});

test('logout during synchronization cannot restore protected views or fetch another snapshot', async ({
  page,
}) => {
  await mockSession(page);
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let repositoryRequests = 0;
  await page.route('**/repositories?**', (route) => {
    repositoryRequests++;
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.route('**/sync', async (route) => {
    await gate;
    await route.fulfill({
      json: { repositoryCount: 25, synchronizedAt: new Date().toISOString() },
    });
  });
  await page.route('**/api/auth/logout', (route) => route.fulfill({ status: 204 }));
  await page.goto('/connections/github');
  await page.getByRole('button', { name: 'View repositories' }).click();
  await expect(page.getByText('No repositories in the local snapshot.')).toBeVisible();
  const initialRequests = repositoryRequests;
  await page.getByRole('button', { name: 'Synchronize repositories' }).click();
  await expect(page.getByRole('button', { name: 'Synchronizing…' })).toBeDisabled();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
  const completed = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/sync'),
  );
  finish();
  await completed;
  await expect(page.getByRole('heading', { name: 'Connected installations' })).toHaveCount(0);
  expect(repositoryRequests).toBe(initialRequests);
});

test('failed logout preserves the session and permits a subsequent retry', async ({ page }) => {
  await mockSession(page);
  let fail = true;
  await page.route('**/api/auth/logout', (route) => route.fulfill({ status: fail ? 503 : 204 }));
  await page.goto('/connections/github');
  await expect(
    page.getByRole('button', { name: 'Discover installations', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'FlowPilot is temporarily unavailable',
  );
  await expect(page.getByText('Signed in as')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Discover installations', exact: true }),
  ).toBeEnabled();
  fail = false;
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
});

test('disconnect during synchronization cannot recreate installation or repository data', async ({
  page,
}) => {
  await mockSession(page);
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let repositoryRequests = 0;
  await page.route('**/repositories?**', (route) => {
    repositoryRequests++;
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.route('**/sync', async (route) => {
    await gate;
    await route.fulfill({
      json: { repositoryCount: 25, synchronizedAt: new Date().toISOString() },
    });
  });
  await page.route('**/installations/installation', (route) => route.fulfill({ status: 204 }));
  await page.goto('/connections/github');
  await page.getByRole('button', { name: 'View repositories' }).click();
  await expect(page.getByText('No repositories in the local snapshot.')).toBeVisible();
  const initialRequests = repositoryRequests;
  await page.getByRole('button', { name: 'Synchronize repositories' }).click();
  await expect(page.getByRole('button', { name: 'Synchronizing…' })).toBeDisabled();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Disconnect fixture-owner' }).click();
  await expect(page.getByText('No GitHub installations connected')).toBeVisible();
  const completed = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/sync'),
  );
  finish();
  await completed;
  await expect(page.getByRole('heading', { name: 'fixture-owner', exact: true })).toHaveCount(0);
  expect(repositoryRequests).toBe(initialRequests);
});

test('mobile layout stays within the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page);
  await page.goto('/connections/github');
  await expect(page.getByRole('heading', { name: 'Connect GitHub' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Discover installations', exact: true }),
  ).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: 'test-results/github-connections-mobile.png', fullPage: true });
});

test('shared page loading is accessible, responsive and respects reduced motion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page
    .context()
    .addCookies([
      { name: 'flowpilot_session', value: 'delayed-invalid-session', url: 'http://127.0.0.1:3100' },
    ]);
  await page.goto('/connections/github', { waitUntil: 'commit' });
  const loading = page.getByRole('status', { name: 'Loading GitHub connections…' });
  await expect(loading).toBeVisible();
  await expect(loading).toContainText('Loading GitHub connections…');
  await expect(loading.getByRole('button')).toHaveCount(0);
  expect(
    await loading
      .locator('[aria-hidden="true"]')
      .evaluateAll((elements) =>
        elements.every((element) => getComputedStyle(element).animationName === 'none'),
      ),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: 'test-results/page-loading-mobile.png', fullPage: true });
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toBeVisible();
  await expect(loading).toHaveCount(0);
});

test('distinguishes initial loading/failure from a confirmed empty snapshot and supports retry', async ({
  page,
}) => {
  await mockSession(page);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let failing = true;
  await page.route('**/api/workspaces/*/github/installations', async (route) => {
    if (failing) {
      await pending;
      await route.fulfill({ status: 503 });
    } else await route.fulfill({ json: [] });
  });
  await page.goto('/connections/github');
  await expect(page.getByText('Loading connections…')).toBeVisible();
  finish();
  await expect(page.getByText('Connections could not be loaded.', { exact: false })).toBeVisible();
  await expect(page.getByText('No GitHub installations connected')).toHaveCount(0);
  failing = false;
  await page.getByRole('button', { name: 'Refresh connections' }).click();
  await expect(page.getByText('No GitHub installations connected')).toBeVisible();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
});
