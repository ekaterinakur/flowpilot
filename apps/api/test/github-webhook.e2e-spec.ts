import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { GITHUB_WEBHOOK_CONFIG } from '../src/github/webhooks/github-webhook.config.js';
import * as parser from '../src/github/webhooks/github-webhook.parser.js';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import { githubConfig, identityConfig } from './identity.fixture.js';
import { webhookConfig, webhookHeaders, workflowPayload } from './workflow.fixture.js';

describe('GitHub webhook HTTP boundary', () => {
  let app: INestApplication<App>;
  const transaction = vi.fn();
  const log = vi.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(IDENTITY_CONFIG)
      .useValue(identityConfig)
      .overrideProvider(GITHUB_CONFIG)
      .useValue(githubConfig)
      .overrideProvider(GITHUB_WEBHOOK_CONFIG)
      .useValue(webhookConfig)
      .overrideProvider(DATABASE_CONFIG)
      .useValue({ url: 'postgresql://unused/unused' })
      .overrideProvider(PrismaService)
      .useValue({ $transaction: transaction, checkConnection: async () => true })
      .compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });
  beforeEach(() => {
    transaction.mockReset().mockResolvedValue({ statusCode: 200, status: 'ignored' });
    log.mockClear();
    vi.spyOn(Logger.prototype, 'log').mockImplementation(log);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(log);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(log);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await app?.close();
  });

  function send(body: string, event = 'workflow_run') {
    return request(app.getHttpServer())
      .post('/api/webhooks/github')
      .set('Content-Type', 'application/json')
      .set(webhookHeaders(body, undefined, event))
      .send(body);
  }

  it('passes exact whitespace and Unicode bytes to signature verification', async () => {
    const body = ` \n${JSON.stringify(workflowPayload(), null, 2)}\n`;
    const parse = vi.spyOn(parser, 'parseGitHubWebhook');
    await send(body).expect(200).expect('Cache-Control', 'no-store');
    expect(parse).toHaveBeenCalledWith('workflow_run', Buffer.from(body));
    expect(transaction).toHaveBeenCalledOnce();
  });

  it('returns 202 only after durable acceptance resolves', async () => {
    transaction.mockResolvedValueOnce({ statusCode: 202, status: 'accepted' });
    await send(JSON.stringify(workflowPayload())).expect(202).expect({ status: 'accepted' });
  });

  it.each([undefined, '', 'sha1=bad', `sha256=${'f'.repeat(64)}`, 'sha256=short'])(
    'rejects invalid signatures before parsing or database access (%s)',
    async (signature) => {
      const parse = vi.spyOn(parser, 'parseGitHubWebhook');
      const call = request(app.getHttpServer())
        .post('/api/webhooks/github')
        .set('Content-Type', 'application/json');
      if (signature !== undefined) call.set('X-Hub-Signature-256', signature);
      await call.send('{"secret":"private-body",').expect(401);
      expect(parse).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
      expect(JSON.stringify(log.mock.calls)).not.toContain('private-body');
    },
  );

  it('rejects a signature after the raw whitespace is changed', async () => {
    const body = JSON.stringify(workflowPayload());
    await request(app.getHttpServer())
      .post('/api/webhooks/github')
      .set('Content-Type', 'application/json')
      .set(webhookHeaders(body))
      .send(`${body}\n`)
      .expect(401);
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    'text/plain',
    'application/x-www-form-urlencoded',
    'application/json; charset=iso-8859-1',
  ])('rejects unsupported content type %s', async (type) => {
    const body = '{}';
    await request(app.getHttpServer())
      .post('/api/webhooks/github')
      .set(webhookHeaders(body))
      .set('Content-Type', type)
      .send(body)
      .expect(415);
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(['gzip', 'deflate', 'br'])(
    'rejects content encoding %s without decompressing or parsing',
    async (encoding) => {
      await send('{}').set('Content-Encoding', encoding).expect(415);
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it('accepts explicit UTF-8 and identity encoding', async () => {
    await send('{}', 'ping')
      .set('Content-Type', 'application/json; charset=utf-8')
      .set('Content-Encoding', 'identity')
      .expect(200);
  });

  it('accepts the 1 MiB boundary and rejects one extra byte', async () => {
    const body = `{"padding":"${'x'.repeat(1024 * 1024 - 14)}"}`;
    expect(Buffer.byteLength(body)).toBe(1024 * 1024);
    await send(body, 'ping').expect(200);
    transaction.mockClear();
    await send(`${body} `, 'ping').expect(413);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('maps a malformed signed payload to a sanitized 400', async () => {
    transaction.mockResolvedValueOnce({ statusCode: 400, status: 'rejected' });
    const result = await send('{"secret":"private-malformed",').expect(400);
    expect(result.body).toEqual({
      statusCode: 400,
      message: 'Invalid webhook payload or headers.',
    });
    expect(transaction).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-malformed');
  });

  it('validates delivery headers only after the signature', async () => {
    await send('{}', 'ping').set('X-GitHub-Delivery', 'not-a-delivery').expect(400);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('sanitizes database failures without forwarding Prisma diagnostics', async () => {
    transaction.mockRejectedValueOnce(new Error('private-database-url-and-payload'));
    const result = await send(JSON.stringify(workflowPayload())).expect(503);
    expect(JSON.stringify(result.body)).not.toContain('private-');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-');
  });

  it('preserves ordinary JSON endpoints, session protection and health', async () => {
    await request(app.getHttpServer()).post('/api/auth/logout').send({ example: true }).expect(403);
    await request(app.getHttpServer()).get('/api/health').expect(200);
    await request(app.getHttpServer()).get('/api/health/ready').expect(200);
  });
});
