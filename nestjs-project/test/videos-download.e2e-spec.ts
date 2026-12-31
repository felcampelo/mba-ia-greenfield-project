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

describe('videos-download', () => {
  const content = randomBytes(1024 * 1024);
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

  const getDownload = (
    { public_id }: Video,
    authorization = owner.authorization,
  ) =>
    request(app.getHttpServer())
      .get(`/videos/${public_id}/download`)
      .set('Authorization', authorization);

  // 1. Baixar o original

  it('baixa-o-arquivo-com-o-nome-original', async () => {
    const original_filename = 'Férias "2026".mp4';
    const video = await createStoredVideo(app, owner, content, {
      original_filename,
    });

    const response = await getDownload(video);

    expect(response.status).toBe(200);
    const { url, expires_at } = response.body as Record<string, string>;
    const lifetime = new Date(expires_at).getTime() - Date.now();
    expect(Math.abs(lifetime - SIX_HOURS_MS)).toBeLessThan(ONE_MINUTE_MS);
    const file = await fetch(url);
    expect(file.status).toBe(200);
    const disposition = file.headers.get('content-disposition')!;
    expect(disposition).toMatch(/^attachment;/);
    const encodedName = /filename\*=UTF-8''(\S+)$/.exec(disposition)![1];
    expect(decodeURIComponent(encodedName)).toBe(original_filename);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(content);
  });

  // 2. Recusar download

  it('recusa-video-nao-pronto', async () => {
    const video = await createStoredVideo(app, owner, content);
    for (const status of [
      VideoStatus.DRAFT,
      VideoStatus.PROCESSING,
      VideoStatus.ERROR,
    ]) {
      await app.get(DataSource).getRepository(Video).update(video.id, {
        status,
      });

      const response = await getDownload(video);

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ error: 'VIDEO_NOT_READY' });
    }
  });

  it('so-o-dono-baixa', async () => {
    const video = await createStoredVideo(app, owner, content);
    const other = await createConfirmedUser(app, 'outro@example.com');

    const foreign = await getDownload(video, other.authorization);
    const anonymous = await request(app.getHttpServer()).get(
      `/videos/${video.public_id}/download`,
    );

    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    expect(anonymous.status).toBe(401);
  });
});
