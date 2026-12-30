import { setTimeout as sleep } from 'node:timers/promises';
import { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from './auth/entities/refresh-token.entity';
import { VerificationToken } from './auth/entities/verification-token.entity';
import { Channel } from './channels/entities/channel.entity';
import { MediaService } from './media/media.service';
import type { VideoMetadata } from './media/media.types';
import { VIDEO_PROCESSING_QUEUE } from './queue/video-processing.contract';
import { VideoProcessingProducer } from './queue/video-processing.producer';
import { INTERNAL_S3_CLIENT } from './storage/storage.constants';
import { StorageService } from './storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from './test/create-test-data-source';
import { createTestVideo } from './test/create-test-video';
import { cleanTestBuckets } from './test/test-buckets';
import { cleanTestQueue } from './test/test-queue';
import { User } from './users/entities/user.entity';
import { VideoProcessor } from './video-processing/video.processor';
import { Video, VideoStatus } from './videos/entities/video.entity';
import { WorkerModule } from './worker.module';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];
const METADATA: VideoMetadata = {
  durationSeconds: 1,
  width: 320,
  height: 240,
  videoCodec: 'h264',
  audioCodec: null,
  container: 'mp4',
  sizeBytes: 1,
};

describe('WorkerModule (integration)', () => {
  let module: TestingModule;
  // Stays open after the worker is closed.
  let dataSource: DataSource;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await cleanTestQueue(module.get(getQueueToken(VIDEO_PROCESSING_QUEUE)));
    await module.init();
    await cleanTestBuckets(module.get<S3Client>(INTERNAL_S3_CLIENT));
    await module.get(VideoProcessor).worker.waitUntilReady();
  }, 30_000);

  afterEach(async () => {
    await cleanAllTables(dataSource);
    await module.close();
  });

  afterAll(async () => {
    await dataSource.destroy();
    jest.restoreAllMocks();
  });

  it('should register a single consumer in the queue', async () => {
    const queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));

    expect(module.get(VideoProcessor).worker.isRunning()).toBe(true);
    expect(await queue.getWorkersCount()).toBe(1);
  });

  it('should finish the job in progress before closing', async () => {
    const { id } = await createTestVideo(dataSource);
    const media = module.get(MediaService);
    // Holds the job halfway, so it is still running while everything closes.
    let finishProbe: (metadata: VideoMetadata) => void;
    const isProbing = new Promise<void>((resolve) => {
      jest.spyOn(media, 'probe').mockImplementation(() => {
        resolve();
        return new Promise((finish) => (finishProbe = finish));
      });
    });
    jest
      .spyOn(media, 'captureThumbnail')
      .mockResolvedValue(Buffer.from('jpeg'));
    await module.get(VideoProcessingProducer).enqueue(id);
    await isProbing;

    const closeStorage = jest.spyOn(
      module.get(StorageService),
      'onApplicationShutdown',
    );
    const isClosed = module.close();
    await sleep(500);
    expect(closeStorage).not.toHaveBeenCalled();
    finishProbe!(METADATA);
    await isClosed;

    const { status } = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id });
    expect(status).toBe(VideoStatus.READY);
  });
});
