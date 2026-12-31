import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { createTestVideo } from '../src/test/create-test-video';
import {
  Video,
  VideoErrorReason,
  VideoStatus,
} from '../src/videos/entities/video.entity';
import {
  cleanE2eState,
  createConfirmedUser,
  createE2eApp,
  type E2eUser,
} from './helpers/e2e-app';

const METADATA = {
  duration_seconds: 93.4,
  width: 1920,
  height: 1080,
  video_codec: 'h264',
  audio_codec: 'aac',
  container: 'mp4',
};

const NOTHING_EXTRACTED = {
  duration_seconds: null,
  width: null,
  height: null,
  video_codec: null,
  audio_codec: null,
  container: null,
  thumbnail_url: null,
};

describe('videos-details', () => {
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

  const createVideo = (overrides: Partial<Video>) =>
    createTestVideo(app.get(DataSource), {
      channel_id: owner.user.channel.id,
      ...overrides,
    });

  const getDetails = (
    { public_id }: Video,
    authorization = owner.authorization,
  ) =>
    request(app.getHttpServer())
      .get(`/videos/${public_id}`)
      .set('Authorization', authorization);

  // 1. Mostrar o vídeo ao dono

  it('video-pronto-com-metadados-e-thumbnail', async () => {
    const thumbnail = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const thumbnail_key = 'video/default.jpg';
    await app
      .get(StorageService, { strict: false })
      .putObject(
        { bucket: 'thumbnails', key: thumbnail_key },
        thumbnail,
        'image/jpeg',
      );
    const video = await createVideo({
      ...METADATA,
      status: VideoStatus.READY,
      size_bytes: 157_286_400,
      thumbnail_key,
    });

    const response = await getDetails(video);

    expect(response.status).toBe(200);
    // Compares the whole body: any internal field would make it fail.
    expect(response.body).toEqual({
      ...METADATA,
      public_id: video.public_id,
      title: 'video',
      status: 'ready',
      error_reason: null,
      original_filename: 'video.mp4',
      content_type: 'video/mp4',
      size_bytes: 157_286_400,
      thumbnail_url: expect.any(String) as string,
      created_at: video.created_at.toISOString(),
    });
    const { thumbnail_url } = response.body as { thumbnail_url: string };
    const image = await fetch(thumbnail_url);
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(thumbnail);
  });

  it('video-ainda-sem-metadados', async () => {
    for (const status of [VideoStatus.DRAFT, VideoStatus.PROCESSING]) {
      const response = await getDetails(await createVideo({ status }));

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        ...NOTHING_EXTRACTED,
        status,
        error_reason: null,
      });
    }
  });

  it('video-com-erro-mostra-o-motivo', async () => {
    const video = await createVideo({
      status: VideoStatus.ERROR,
      error_reason: VideoErrorReason.UNSUPPORTED_FORMAT,
    });

    const response = await getDetails(video);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'error',
      error_reason: 'UNSUPPORTED_FORMAT',
    });
  });

  // 2. Restringir o acesso

  it('so-o-dono-acessa', async () => {
    const other = await createConfirmedUser(app, 'outro@example.com');
    const video = await createVideo({ status: VideoStatus.READY });

    const foreign = await getDetails(video, other.authorization);
    const anonymous = await request(app.getHttpServer()).get(
      `/videos/${video.public_id}`,
    );

    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    expect(anonymous.status).toBe(401);
  });
});
