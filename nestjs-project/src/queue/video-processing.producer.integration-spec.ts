import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ProcessingQueueUnavailableException } from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import { QueueModule } from './queue.module';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoPayload,
} from './video-processing.contract';
import { VideoProcessingProducer } from './video-processing.producer';

const CLOSED_PORT = 6390;

describe('VideoProcessingProducer (integration)', () => {
  let module: TestingModule;
  let producer: VideoProcessingProducer;
  let queue: Queue<ProcessVideoPayload>;

  function build(
    overrides: Partial<ReturnType<typeof queueConfig>> = {},
  ): Promise<TestingModule> {
    return Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
      ],
    })
      .overrideProvider(queueConfig.KEY)
      .useValue({ ...queueConfig(), ...overrides })
      .compile();
  }

  beforeAll(async () => {
    module = await build();
    producer = module.get(VideoProcessingProducer);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('should create a job with the video id, 3 attempts and exponential backoff', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const jobs = await queue.getJobs(['waiting']);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      id: videoId,
      name: PROCESS_VIDEO_JOB,
      data: { video_id: videoId },
      opts: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: true,
      },
    });
  });

  it('should keep a single job when the same video is enqueued twice', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
  });

  it('should write only under the test prefix', async () => {
    const { host, port, prefix } = queueConfig();
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const redis = new Redis({ host, port });
    const keys = await redis.keys(`*${videoId}*`);
    await redis.quit();
    expect(prefix).toMatch(/_test$/);
    expect(keys).toEqual([`${prefix}:${VIDEO_PROCESSING_QUEUE}:${videoId}`]);
  });

  it('should fail within seconds when Redis is unreachable', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
    const offline = await build({ port: CLOSED_PORT });
    const startedAt = Date.now();

    await expect(
      offline.get(VideoProcessingProducer).enqueue(randomUUID()),
    ).rejects.toBeInstanceOf(ProcessingQueueUnavailableException);

    expect(Date.now() - startedAt).toBeLessThan(4_000);
    await offline.close();
    jest.restoreAllMocks();
  });
});
