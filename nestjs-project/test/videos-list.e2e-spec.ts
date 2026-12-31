import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { createTestVideo } from '../src/test/create-test-video';
import {
  cleanE2eState,
  createConfirmedUser,
  createE2eApp,
  type E2eUser,
} from './helpers/e2e-app';

describe('videos-list', () => {
  let app: INestApplication<App>;
  let owner: E2eUser;

  beforeAll(async () => {
    app = await createE2eApp();
  });

  beforeEach(async () => {
    await cleanE2eState(app);
    owner = await createConfirmedUser(app, 'dono@example.com');
  });

  afterAll(async () => {
    await cleanE2eState(app);
    await app.close();
  });

  const list = (query = '') =>
    request(app.getHttpServer())
      .get(`/videos${query}`)
      .set('Authorization', owner.authorization);

  it('lista-so-os-videos-do-dono', async () => {
    const other = await createConfirmedUser(app, 'outro@example.com');
    const [mine] = await Promise.all(
      [owner, other].map(({ user }) =>
        createTestVideo(app.get(DataSource), { channel_id: user.channel.id }),
      ),
    );

    const response = await list();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      items: [{ public_id: mine.public_id, status: 'processing' }],
      total: 1,
      page: 1,
      limit: 20,
    });
    // An internal field in any item would leak from this text.
    expect(response.text).not.toContain(mine.id);
    expect(response.text).not.toContain('storage_key');
  });

  it('lista-vazia', async () => {
    const response = await list('?page=3&limit=10');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [], total: 0, page: 3, limit: 10 });
  });

  it('recusa-paginacao-invalida-e-acesso-anonimo', async () => {
    for (const query of ['?limit=51', '?page=0', '?page=abc', '?other=1']) {
      expect((await list(query)).status).toBe(400);
    }
    const anonymous = await request(app.getHttpServer()).get('/videos');
    expect(anonymous.status).toBe(401);
  });
});
