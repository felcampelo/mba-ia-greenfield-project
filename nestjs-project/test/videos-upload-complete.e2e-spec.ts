import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
} from '../src/queue/video-processing.contract';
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

describe('videos-upload-complete', () => {
  let app: INestApplication<App>;
  let videos: Repository<Video>;
  let queue: Queue;
  let owner: E2eUser;

  beforeAll(async () => {
    app = await createE2eApp();
    videos = app.get(DataSource).getRepository(Video);
    queue = app.get(getQueueToken(VIDEO_PROCESSING_QUEUE), { strict: false });
  });

  beforeEach(async () => {
    await cleanE2eState(app);
    owner = await createConfirmedUser(app, 'dono@example.com');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanE2eState(app);
    await app.close();
  });

  const complete = (video: Video, authorization = owner.authorization) =>
    request(app.getHttpServer())
      .post(`/videos/${video.public_id}/upload/complete`)
      .set('Authorization', authorization);

  const reload = (video: Video) => videos.findOneByOrFail({ id: video.id });

  /** A single-part upload with all of its bytes already in the storage. */
  async function sendSmallVideo(): Promise<Video> {
    const content = randomBytes(5000);
    const video = await startUpload(app, owner, { size_bytes: content.length });
    expect(await sendPart(app, video, 1, content)).toBe(200);
    return video;
  }

  // 1. Concluir o upload

  it('conclui-e-enfileira', async () => {
    const video = await sendSmallVideo();

    const response = await complete(video);

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      public_id: video.public_id,
      status: 'processing',
    });
    expect((await reload(video)).status).toBe(VideoStatus.PROCESSING);
    const jobs = await queue.getJobs(['waiting']);
    expect(jobs.map(({ name, data }) => ({ name, data: data as unknown })))
      // One job, with the contract the worker expects.
      .toEqual([{ name: PROCESS_VIDEO_JOB, data: { video_id: video.id } }]);
  });

  it('repetir-nao-duplica-o-job', async () => {
    const video = await sendSmallVideo();

    const responses = [await complete(video), await complete(video)];

    expect(responses.map(({ status }) => status)).toEqual([202, 202]);
    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
  });

  it('retoma-depois-de-parte-faltando', async () => {
    const video = await startUpload(app, owner, {
      size_bytes: PART_SIZE + 1000,
    });
    // The storage only joins parts of at least 5 MiB, except the last one.
    await sendPart(app, video, 1, Buffer.alloc(PART_SIZE));

    const incomplete = await complete(video);

    expect(incomplete.status).toBe(409);
    expect(incomplete.body).toMatchObject({ error: 'UPLOAD_INCOMPLETE' });
    expect((await reload(video)).status).toBe(VideoStatus.DRAFT);
    expect(await queue.getJobCountByTypes('waiting')).toBe(0);

    await sendPart(app, video, 2, Buffer.alloc(1000));
    const completed = await complete(video);

    expect(completed.status).toBe(202);
    expect(completed.body).toMatchObject({ status: 'processing' });
  });

  // 2. Tratar falhas

  it('recusa-tamanho-divergente', async () => {
    const video = await startUpload(app, owner, { size_bytes: 5000 });
    await sendPart(app, video, 1, randomBytes(4999));

    const response = await complete(video);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ error: 'UPLOAD_SIZE_MISMATCH' });
    expect(await reload(video)).toMatchObject({
      status: VideoStatus.ERROR,
      error_reason: 'UPLOAD_SIZE_MISMATCH',
    });
    const storage = app.get(StorageService, { strict: false });
    expect(await storage.getObjectSize(multipartOf(video))).toBeNull();
    expect(await storage.listUploadedParts(multipartOf(video))).toBeNull();
    expect(await queue.getJobCountByTypes('waiting')).toBe(0);
  });

  it('fila-indisponivel-mantem-rascunho', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const video = await sendSmallVideo();
    jest.spyOn(queue, 'add').mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const unavailable = await complete(video);

    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toMatchObject({
      error: 'PROCESSING_QUEUE_UNAVAILABLE',
    });
    expect((await reload(video)).status).toBe(VideoStatus.DRAFT);

    const repeated = await complete(video);

    expect(repeated.status).toBe(202);
    expect(repeated.body).toMatchObject({ status: 'processing' });
    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
  });

  it('recusa-video-em-error-e-acesso-indevido', async () => {
    const draft = await sendSmallVideo();
    const other = await createConfirmedUser(app, 'outro@example.com');

    const foreign = await complete(draft, other.authorization);
    const anonymous = await request(app.getHttpServer()).post(
      `/videos/${draft.public_id}/upload/complete`,
    );
    await videos.update(draft.id, { status: VideoStatus.ERROR });
    const failed = await complete(draft);

    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    expect(anonymous.status).toBe(401);
    expect(failed.status).toBe(409);
    expect(failed.body).toMatchObject({ error: 'UPLOAD_NOT_IN_PROGRESS' });
  });
});
