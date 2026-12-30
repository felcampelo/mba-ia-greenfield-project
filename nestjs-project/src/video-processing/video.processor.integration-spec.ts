import { once } from 'node:events';
import {
  connect,
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoPayload,
} from '../queue/video-processing.contract';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import { INTERNAL_S3_CLIENT } from '../storage/storage.constants';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { createTestVideo } from '../test/create-test-video';
import { generateVideo } from '../test/generate-video';
import { cleanTestBuckets } from '../test/test-buckets';
import { cleanTestQueue } from '../test/test-queue';
import { User } from '../users/entities/user.entity';
import {
  Video,
  VideoErrorReason,
  VideoStatus,
} from '../videos/entities/video.entity';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessor } from './video.processor';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

/** Same retries as the real job, without the 30 seconds between them. */
const FAST_RETRIES = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 300 },
};

/** Forwards connections to the storage until told to be offline. */
class StorageProxy {
  private readonly sockets = new Set<Socket>();
  private isOnline = true;
  private readonly server: Server;

  constructor(target: URL) {
    this.server = createServer((client) => {
      if (!this.isOnline) return client.destroy();
      const upstream = connect(Number(target.port), target.hostname);
      for (const [from, to] of [
        [client, upstream],
        [upstream, client],
      ]) {
        this.sockets.add(from);
        from.on('error', () => {});
        from.on('close', () => {
          this.sockets.delete(from);
          to.destroy();
        });
        from.pipe(to);
      }
    });
  }

  async start(): Promise<string> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  setOnline(isOnline: boolean): void {
    this.isOnline = isOnline;
    if (!isOnline) this.sockets.forEach((socket) => socket.destroy());
  }

  async stop(): Promise<void> {
    this.setOnline(false);
    this.server.close();
    await once(this.server, 'close');
  }
}

describe('VideoProcessor (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let queue: Queue<ProcessVideoPayload>;
  let proxy: StorageProxy;
  let mp4: Buffer;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    proxy = new StorageProxy(new URL(storageConfig().endpoint));
    const endpoint = await proxy.start();
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideoProcessingModule,
      ],
    })
      .overrideProvider(storageConfig.KEY)
      .useValue({ ...storageConfig(), endpoint })
      .compile();
    dataSource = module.get(DataSource);
    storage = module.get(StorageService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    // Before the worker starts, so it does not pick up leftovers.
    await cleanTestQueue(queue);
    await cleanAllTables(dataSource);
    await module.init();
    mp4 = await generateVideo();
  }, 30_000);

  beforeEach(() => proxy.setOnline(true));

  afterEach(async () => {
    await cleanTestQueue(queue);
    await cleanAllTables(dataSource);
  });

  afterAll(async () => {
    proxy.setOnline(true);
    await cleanTestBuckets(module.get<S3Client>(INTERNAL_S3_CLIENT));
    await module.close();
    await proxy.stop();
    jest.restoreAllMocks();
  });

  async function createVideo(content = mp4): Promise<Video> {
    const video = await createTestVideo(dataSource);
    await storage.putObject(
      { bucket: 'videos', key: video.storage_key },
      content,
      video.content_type,
    );
    return video;
  }

  const addJob = (id: string) =>
    queue.add(
      PROCESS_VIDEO_JOB,
      { video_id: id },
      { ...FAST_RETRIES, jobId: id },
    );

  const read = (id: string) =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  async function waitForStatus(id: string, status: VideoStatus) {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const video = await read(id);
      if (video.status === status) return video;
      if (Date.now() > deadline) {
        throw new Error(`Video is still ${video.status}, not ${status}`);
      }
      await sleep(50);
    }
  }

  async function waitForFailedJob(id: string) {
    const deadline = Date.now() + 10_000;
    while (!(await queue.getJobs('failed')).some((job) => job.id === id)) {
      if (Date.now() > deadline) throw new Error('Job did not fail');
      await sleep(50);
    }
    return (await queue.getJob(id))!;
  }

  it('should process a video enqueued by the API', async () => {
    const { id } = await createVideo();

    await module.get(VideoProcessingProducer).enqueue(id);

    const video = await waitForStatus(id, VideoStatus.READY);
    expect(video).toMatchObject({ width: 320, video_codec: 'h264' });
    expect(
      await storage.getObjectSize({
        bucket: 'thumbnails',
        key: video.thumbnail_key!,
      }),
    ).toBeGreaterThan(0);
  });

  it('should give up on an invalid file at the first attempt', async () => {
    const { id } = await createVideo(Buffer.from('not a video'));

    await addJob(id);

    const job = await waitForFailedJob(id);
    expect(job.attemptsMade).toBe(1);
    expect(await read(id)).toMatchObject({
      status: VideoStatus.ERROR,
      error_reason: VideoErrorReason.INVALID_VIDEO_FILE,
    });
  });

  it('should finish when the storage comes back before the last attempt', async () => {
    const { id } = await createVideo();
    const { worker } = module.get(VideoProcessor);
    const firstFailure = once(worker, 'failed');
    proxy.setOnline(false);

    await addJob(id);
    await firstFailure;

    expect((await read(id)).status).toBe(VideoStatus.PROCESSING);
    proxy.setOnline(true);
    const video = await waitForStatus(id, VideoStatus.READY);
    expect(video.error_reason).toBeNull();
  });

  it('should keep the original after failing 3 times', async () => {
    const { id, storage_key } = await createVideo();
    proxy.setOnline(false);

    await addJob(id);

    const job = await waitForFailedJob(id);
    expect(job.attemptsMade).toBe(3);
    expect(await read(id)).toMatchObject({
      status: VideoStatus.ERROR,
      error_reason: VideoErrorReason.PROCESSING_FAILED,
    });
    proxy.setOnline(true);
    expect(
      await storage.getObjectSize({ bucket: 'videos', key: storage_key }),
    ).toBe(mp4.length);
  });

  it('should not leave a video in processing when the queue discards its job', async () => {
    const { id } = await createVideo();
    const { worker } = module.get(VideoProcessor);
    await worker.pause();
    await addJob(id);
    // What the queue writes when the worker dies on the job repeatedly.
    const { host, port, prefix } = queueConfig();
    const redis = new Redis({ host, port });
    await redis.hset(
      `${prefix}:${VIDEO_PROCESSING_QUEUE}:${id}`,
      'defa',
      'job stalled more than allowable limit',
    );
    await redis.quit();

    await worker.resume();

    const video = await waitForStatus(id, VideoStatus.ERROR);
    expect(video).toMatchObject({
      error_reason: VideoErrorReason.PROCESSING_FAILED,
      // The file is good: it was never opened.
      video_codec: null,
    });
  });
});
