import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import {
  cleanE2eState,
  createConfirmedUser,
  createE2eApp,
  type E2eUser,
} from './helpers/e2e-app';
import {
  multipartOf,
  PART_SIZE,
  sendPart,
  startUpload,
} from './helpers/video-upload';

const THREE_PARTS = 157_286_400;

describe('videos-upload-progress', () => {
  let app: INestApplication<App>;
  let videos: Repository<Video>;
  let owner: E2eUser;
  let video: Video;

  beforeAll(async () => {
    app = await createE2eApp();
    videos = app.get(DataSource).getRepository(Video);
  });

  beforeEach(async () => {
    await cleanE2eState(app);
    owner = await createConfirmedUser(app, 'dono@example.com');
    video = await startUpload(app, owner, { size_bytes: THREE_PARTS });
  });

  afterAll(async () => {
    await cleanE2eState(app);
    await app.close();
  });

  const getProgress = (publicId: string, authorization = owner.authorization) =>
    request(app.getHttpServer())
      .get(`/videos/${publicId}/upload`)
      .set('Authorization', authorization);

  // 1. Informar o andamento

  it('nenhuma-parte-enviada', async () => {
    const response = await getProgress(video.public_id);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      part_size_bytes: PART_SIZE,
      part_count: 3,
      uploaded_parts: [],
      missing_parts: [1, 2, 3],
    });
  });

  it('partes-fora-de-ordem', async () => {
    expect(await sendPart(app, video, 3, Buffer.from('c'))).toBe(200);
    expect(await sendPart(app, video, 1, Buffer.from('a'))).toBe(200);

    const response = await getProgress(video.public_id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      uploaded_parts: [1, 3],
      missing_parts: [2],
    });
  });

  // 2. Recusar consultas

  it('nao-revela-video-de-outro-canal', async () => {
    const other = await createConfirmedUser(app, 'outro@example.com');

    const foreign = await getProgress(video.public_id, other.authorization);
    const unknown = await getProgress('AAAAAAAAAAA', other.authorization);
    const anonymous = await request(app.getHttpServer()).get(
      `/videos/${video.public_id}/upload`,
    );

    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual(foreign.body);
    expect(anonymous.status).toBe(401);
  });

  it('recusa-fora-de-draft', async () => {
    for (const status of [
      VideoStatus.PROCESSING,
      VideoStatus.READY,
      VideoStatus.ERROR,
    ]) {
      await videos.update(video.id, { status });

      const response = await getProgress(video.public_id);

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ error: 'UPLOAD_NOT_IN_PROGRESS' });
    }
  });

  it('informa-upload-expirado', async () => {
    await app
      .get(StorageService, { strict: false })
      .abortMultipartUpload(multipartOf(video));

    const response = await getProgress(video.public_id);

    expect(response.status).toBe(410);
    expect(response.body).toMatchObject({ error: 'UPLOAD_EXPIRED' });
    const { status } = await videos.findOneByOrFail({ id: video.id });
    expect(status).toBe(VideoStatus.DRAFT);
  });
});
