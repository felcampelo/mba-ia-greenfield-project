import { randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import {
  cleanE2eState,
  createConfirmedUser,
  createE2eApp,
  type E2eUser,
} from './helpers/e2e-app';
import { createStoredVideo } from './helpers/stored-video';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const ONE_MINUTE_MS = 60 * 1000;

describe('videos-stream', () => {
  const content = randomBytes(3 * 1024 * 1024);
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

  const getStream = (
    { public_id }: Video,
    authorization = owner.authorization,
  ) =>
    request(app.getHttpServer())
      .get(`/videos/${public_id}/stream`)
      .set('Authorization', authorization);

  // 1. Reproduzir por trechos

  it('entrega-url-de-reproducao', async () => {
    for (const content_type of ['video/mp4', 'video/webm']) {
      const video = await createStoredVideo(app, owner, content, {
        content_type,
      });

      const response = await getStream(video);

      expect(response.status).toBe(200);
      const { url, expires_at } = response.body as Record<string, string>;
      const lifetime = new Date(expires_at).getTime() - Date.now();
      expect(Math.abs(lifetime - SIX_HOURS_MS)).toBeLessThan(ONE_MINUTE_MS);
      const file = await fetch(url);
      expect(file.status).toBe(200);
      expect(file.headers.get('content-type')).toBe(content_type);
      await file.body?.cancel();
    }
  });

  it('responde-206-a-trechos', async () => {
    const video = await createStoredVideo(app, owner, content);
    const { url } = (await getStream(video)).body as { url: string };

    const start = await fetch(url, { headers: { Range: 'bytes=0-1023' } });
    const middle = await fetch(url, {
      headers: { Range: 'bytes=2000000-2004095' },
    });

    expect(start.status).toBe(206);
    expect(start.headers.get('content-range')).toBe(
      `bytes 0-1023/${content.length}`,
    );
    expect(Buffer.from(await start.arrayBuffer())).toEqual(
      content.subarray(0, 1024),
    );
    expect(middle.status).toBe(206);
    expect(Buffer.from(await middle.arrayBuffer())).toEqual(
      content.subarray(2_000_000, 2_004_096),
    );
  });

  // 2. Recusar reprodução

  it('recusa-video-nao-pronto-e-acesso-indevido', async () => {
    const video = await createStoredVideo(app, owner, content);
    const other = await createConfirmedUser(app, 'outro@example.com');

    const foreign = await getStream(video, other.authorization);
    const anonymous = await request(app.getHttpServer()).get(
      `/videos/${video.public_id}/stream`,
    );

    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    expect(anonymous.status).toBe(401);
    for (const status of [
      VideoStatus.DRAFT,
      VideoStatus.PROCESSING,
      VideoStatus.ERROR,
    ]) {
      await app.get(DataSource).getRepository(Video).update(video.id, {
        status,
      });

      const response = await getStream(video);

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ error: 'VIDEO_NOT_READY' });
    }
  });
});
