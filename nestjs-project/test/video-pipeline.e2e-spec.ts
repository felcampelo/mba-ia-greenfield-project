import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { generateVideo } from '../src/test/generate-video';
import { VideoResponseDto } from '../src/videos/dto/video-response.dto';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { WorkerModule } from '../src/worker.module';
import {
  cleanE2eState,
  createConfirmedUser,
  createE2eApp,
  type E2eUser,
} from './helpers/e2e-app';
import { PART_SIZE } from './helpers/video-upload';

const TWO_PARTS = PART_SIZE + 1024 * 1024;

/**
 * Fills a real video up to the given size with an MP4 `free` box, which players
 * skip. Encoding a video this large would take much longer.
 */
function padVideo(video: Buffer, size: number): Buffer {
  const padding = Buffer.alloc(size - video.length, 'x');
  padding.writeUInt32BE(padding.length, 0);
  padding.write('free', 4);
  return Buffer.concat([video, padding]);
}

const hash = (content: Buffer) =>
  createHash('sha256').update(content).digest('hex');

/** Uses only what a real client has: the API and the URLs it returns. */
describe('video-pipeline', () => {
  let app: INestApplication<App>;
  let worker: INestApplicationContext;
  let owner: E2eUser;
  let content: Buffer;

  beforeAll(async () => {
    app = await createE2eApp();
    await cleanE2eState(app);
    worker = await (
      await Test.createTestingModule({ imports: [WorkerModule] }).compile()
    ).init();
    content = padVideo(await generateVideo({ seconds: 2 }), TWO_PARTS);
  });

  beforeEach(async () => {
    await cleanE2eState(app);
    owner = await createConfirmedUser(app, 'dono@example.com');
  });

  afterAll(async () => {
    await worker.close();
    await cleanE2eState(app);
    await app.close();
  });

  async function call<T>(
    method: 'get' | 'post',
    path: string,
    status: number,
    body?: object,
  ): Promise<T> {
    const response = await request(app.getHttpServer())
      [method](path)
      .set('Authorization', owner.authorization)
      .send(body);
    expect({ path, status: response.status }).toEqual({ path, status });
    return response.body as T;
  }

  const start = () =>
    call<{ public_id: string; upload: { part_count: number } }>(
      'post',
      '/videos',
      201,
      {
        filename: 'Minha viagem.mp4',
        content_type: 'video/mp4',
        size_bytes: content.length,
      },
    );

  async function sendParts(publicId: string, parts: number[]): Promise<void> {
    const signed = await call<{
      parts: { part_number: number; url: string }[];
    }>('post', `/videos/${publicId}/upload/parts`, 200, {
      part_numbers: parts,
    });
    for (const { part_number, url } of signed.parts) {
      const from = (part_number - 1) * PART_SIZE;
      const response = await fetch(url, {
        method: 'PUT',
        body: new Uint8Array(content.subarray(from, from + PART_SIZE)),
      });
      expect(response.status).toBe(200);
    }
  }

  async function waitUntilProcessed(publicId: string) {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const video = await call<VideoResponseDto>(
        'get',
        `/videos/${publicId}`,
        200,
      );
      if (video.status !== VideoStatus.PROCESSING) return video;
      if (Date.now() > deadline) throw new Error('Video is still processing');
      await sleep(200);
    }
  }

  it('should take a video from upload to playback and download', async () => {
    const { public_id, upload } = await start();
    expect(upload.part_count).toBe(2);

    await sendParts(public_id, [1, 2]);
    await call('post', `/videos/${public_id}/upload/complete`, 202);

    const video = await waitUntilProcessed(public_id);
    expect(video).toMatchObject({
      status: 'ready',
      title: 'Minha viagem',
      size_bytes: content.length,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      container: 'mp4',
    });
    const thumbnail = await fetch(video.thumbnail_url!);
    expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
    expect((await thumbnail.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const stream = await call<{ url: string }>(
      'get',
      `/videos/${public_id}/stream`,
      200,
    );
    const range = await fetch(stream.url, {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(range.status).toBe(206);
    expect(Buffer.from(await range.arrayBuffer())).toEqual(
      content.subarray(0, 1024),
    );

    const download = await call<{ url: string }>(
      'get',
      `/videos/${public_id}/download`,
      200,
    );
    const file = await fetch(download.url);
    expect(file.headers.get('content-disposition')).toContain(
      'filename="Minha viagem.mp4"',
    );
    expect(hash(Buffer.from(await file.arrayBuffer()))).toBe(hash(content));
  });

  it('should resume an interrupted upload sending only what is missing', async () => {
    const { public_id } = await start();
    await sendParts(public_id, [2]);

    // Everything below is what a client does after coming back.
    const progress = await call<{ missing_parts: number[] }>(
      'get',
      `/videos/${public_id}/upload`,
      200,
    );
    expect(progress.missing_parts).toEqual([1]);
    await sendParts(public_id, progress.missing_parts);
    await call('post', `/videos/${public_id}/upload/complete`, 202);

    expect(await waitUntilProcessed(public_id)).toMatchObject({
      status: 'ready',
      video_codec: 'h264',
    });
  });
});
