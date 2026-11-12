import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/configure-app.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { identityConfig, githubConfig } from './identity.fixture.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const checkConnection = vi.fn<() => Promise<boolean>>();

  beforeEach(async () => {
    checkConnection.mockReset().mockResolvedValue(true);
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(IDENTITY_CONFIG)
      .useValue(identityConfig)
      .overrideProvider(GITHUB_CONFIG)
      .useValue(githubConfig)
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
  });
});
