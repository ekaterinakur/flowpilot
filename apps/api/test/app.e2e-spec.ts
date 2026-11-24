import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/configure-app.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { GITHUB_WEBHOOK_CONFIG } from '../src/github/webhooks/github-webhook.config.js';
import { webhookConfig } from './workflow.fixture.js';
import { identityConfig, githubConfig } from './identity.fixture.js';
import { SessionService } from '../src/identity/session.service.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const infoLog = vi.fn();
  const warnLog = vi.fn();
  const errorLog = vi.fn();
  const checkConnection = vi.fn<() => Promise<boolean>>();

  beforeEach(async () => {
    infoLog.mockClear();
    warnLog.mockClear();
    errorLog.mockClear();
    vi.spyOn(Logger.prototype, 'log').mockImplementation(infoLog);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(warnLog);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(errorLog);
    checkConnection.mockReset().mockResolvedValue(true);
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(IDENTITY_CONFIG)
      .useValue(identityConfig)
      .overrideProvider(GITHUB_CONFIG)
      .useValue(githubConfig)
      .overrideProvider(GITHUB_WEBHOOK_CONFIG)
      .useValue(webhookConfig)
      .overrideProvider(DATABASE_CONFIG)
      .useValue({ url: 'postgresql://unused/unused' })
      .overrideProvider(PrismaService)
      .useValue({ checkConnection })
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  it('/api (GET)', () => {
    return request(app.getHttpServer()).get('/api').expect(200).expect('Hello World!');
  });

  it('/api/health (GET)', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect('Content-Type', /json/);

    expect(response.body).toEqual({
      status: 'ok',
      service: 'flowpilot-api',
      timestamp: expect.any(String),
    });
    expect(new Date(response.body.timestamp).toISOString()).toBe(response.body.timestamp);
  });

  it('correlates OAuth errors without logging callback queries, cookies or caller-supplied IDs', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/auth/github/callback?state=secret-state&code=secret-code')
      .set('Cookie', 'flowpilot_session=secret-cookie')
      .set('X-Request-ID', 'secret-spoofed-id')
      .expect(400);
    const requestId = response.headers['x-request-id'];
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(warnLog).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'http.request',
        requestId,
        route: '/api/auth/github/callback',
        statusCode: 400,
      }),
    );
    expect(JSON.stringify(warnLog.mock.calls)).not.toContain('secret-');
  });

  it('logs unknown failures safely with the same request ID as the HTTP response', async () => {
    const error = new Error('secret-connection-details');
    error.name = 'secret-error-name';
    vi.spyOn(app.get(SessionService), 'authenticate').mockRejectedValueOnce(error);
    const response = await request(app.getHttpServer()).get('/api/auth/session').expect(503);
    expect(errorLog).toHaveBeenCalledWith({
      event: 'application.failure',
      requestId: response.headers['x-request-id'],
      errorType: 'UnknownError',
    });
    expect(errorLog).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'http.request',
        requestId: response.headers['x-request-id'],
        statusCode: 503,
      }),
    );
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('secret-');
    expect(response.body).toEqual({ statusCode: 503, message: 'Service temporarily unavailable.' });
  });

  it('exposes correlation headers for browser clients and assigns a unique ID to each request', async () => {
    const responses = await Promise.all(
      [0, 1].map(() =>
        request(app.getHttpServer())
          .get('/api/health')
          .set('Origin', 'http://localhost:3000')
          .expect(200),
      ),
    );
    expect(responses[0].headers['x-request-id']).not.toBe(responses[1].headers['x-request-id']);
    expect(responses[0].headers['access-control-expose-headers']).toBe('X-Request-ID');
  });

  it('does not expose health outside the /api prefix', () => {
    return request(app.getHttpServer()).get('/health').expect(404);
  });

  it('reports readiness when the database is available', async () => {
    await request(app.getHttpServer()).get('/api/health/ready').expect(200).expect({
      status: 'ok',
      service: 'flowpilot-api',
      database: 'up',
    });
  });

  it('reports unavailable readiness while keeping liveness available', async () => {
    checkConnection.mockResolvedValue(false);
    await request(app.getHttpServer()).get('/api/health/ready').expect(503).expect({
      status: 'unavailable',
      service: 'flowpilot-api',
      database: 'down',
    });
    await request(app.getHttpServer()).get('/api/health').expect(200);
    checkConnection.mockResolvedValue(true);
    await request(app.getHttpServer()).get('/api/health/ready').expect(200);
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });
});
