import type { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import {
  ProcessingQueueUnavailableException,
  UploadIncompleteException,
  UploadSizeMismatchException,
} from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { VIDEO_PROCESSING_QUEUE } from '../queue/video-processing.contract';
import { INTERNAL_S3_CLIENT } from '../storage/storage.constants';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { cleanTestBuckets } from '../test/test-buckets';
import { cleanTestQueue } from '../test/test-queue';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoUploadService } from './video-upload.service';
import { VideosModule } from './videos.module';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideoUploadService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let service: VideoUploadService;
  let storage: StorageService;
  let queue: Queue;
  let user: User;
  let channel: Channel;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    await module.init();

    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    service = module.get(VideoUploadService);
    storage = module.get(StorageService, { strict: false });
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE), {
      strict: false,
    });
  });

  const cleanStorage = () =>
    cleanTestBuckets(
      module.get<S3Client>(INTERNAL_S3_CLIENT, { strict: false }),
    );

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await cleanStorage();
    await cleanTestQueue(queue);
    user = await dataSource
      .getRepository(User)
      .save({ email: 'owner@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: user.id });
  });

  afterAll(async () => {
    await cleanStorage();
    await cleanTestQueue(queue);
    await module.close();
  });

  describe('start', () => {
    it('should save a draft in the channel of the user with the upload open', async () => {
      const result = await service.start(user.id, {
        filename: 'Minha viagem.mp4',
        content_type: 'video/mp4',
        size_bytes: 157_286_400,
      });

      const video = await videoRepository.findOneByOrFail({
        public_id: result.public_id,
      });
      expect(video).toMatchObject({
        channel_id: channel.id,
        title: 'Minha viagem',
        status: VideoStatus.DRAFT,
        original_filename: 'Minha viagem.mp4',
        content_type: 'video/mp4',
        size_bytes: 157_286_400,
        storage_key: `${video.id}/original.mp4`,
      });
      const parts = await storage.listUploadedParts({
        bucket: 'videos',
        key: video.storage_key,
        uploadId: video.upload_id!,
      });
      expect(parts).toEqual([]);
    });

    it('should create nothing in the database when the user has no channel', async () => {
      const orphan = await dataSource
        .getRepository(User)
        .save({ email: 'orphan@example.com', password: 'hashed' });

      await expect(
        service.start(orphan.id, {
          filename: 'a.mp4',
          content_type: 'video/mp4',
          size_bytes: 1,
        }),
      ).rejects.toThrow();
      expect(await videoRepository.count()).toBe(0);
    });
  });

  describe('getProgress', () => {
    const PART = Buffer.from('small part');

    async function startThreePartUpload(): Promise<Video> {
      const { public_id } = await service.start(user.id, {
        filename: 'a.mp4',
        content_type: 'video/mp4',
        size_bytes: 157_286_400,
      });
      return videoRepository.findOneByOrFail({ public_id });
    }

    const uploadOf = (video: Video) => ({
      bucket: 'videos' as const,
      key: video.storage_key,
      uploadId: video.upload_id!,
    });

    it('should follow the parts received by the storage', async () => {
      const video = await startThreePartUpload();
      const url = await storage.presignUploadPart(uploadOf(video), 2, 60);
      await fetch(url, { method: 'PUT', body: new Uint8Array(PART) });

      const progress = await service.getProgress(video.public_id, user.id);

      expect(progress.uploaded_parts).toEqual([2]);
      expect(progress.missing_parts).toEqual([1, 3]);
    });

    it('should recognize a file the storage has already assembled', async () => {
      const video = await startThreePartUpload();
      const url = await storage.presignUploadPart(uploadOf(video), 1, 60);
      await fetch(url, { method: 'PUT', body: new Uint8Array(PART) });
      const parts = await storage.listUploadedParts(uploadOf(video));
      await storage.completeMultipartUpload(uploadOf(video), parts!);

      const progress = await service.getProgress(video.public_id, user.id);

      expect(progress.missing_parts).toEqual([]);
    });
  });

  describe('signParts', () => {
    it('should return a URL that delivers the part to the storage', async () => {
      const { public_id } = await service.start(user.id, {
        filename: 'a.mp4',
        content_type: 'video/mp4',
        size_bytes: 157_286_400,
      });

      const { parts } = await service.signParts(public_id, user.id, [2]);
      const response = await fetch(parts[0].url, {
        method: 'PUT',
        body: 'part two',
      });

      expect(response.status).toBe(200);
      const progress = await service.getProgress(public_id, user.id);
      expect(progress.uploaded_parts).toEqual([2]);
    });
  });

  describe('complete', () => {
    /** Starts an upload of `declared` bytes and sends `content` as its part. */
    async function upload(declared: number, content: string): Promise<Video> {
      const { public_id } = await service.start(user.id, {
        filename: 'a.mp4',
        content_type: 'video/mp4',
        size_bytes: declared,
      });
      const { parts } = await service.signParts(public_id, user.id, [1]);
      await fetch(parts[0].url, { method: 'PUT', body: content });
      return videoRepository.findOneByOrFail({ public_id });
    }

    const fileOf = (video: Video) => ({
      bucket: 'videos' as const,
      key: video.storage_key,
    });
    const statusOf = async (video: Video) =>
      (await videoRepository.findOneByOrFail({ id: video.id })).status;

    it('should assemble the file, queue the job and start processing', async () => {
      const video = await upload(5, 'bytes');

      const result = await service.complete(video.public_id, user.id);

      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(await storage.getObjectSize(fileOf(video))).toBe(5);
      expect(await queue.getJob(video.id)).toBeDefined();
    });

    it('should keep the draft when a part is missing', async () => {
      const { public_id } = await service.start(user.id, {
        filename: 'a.mp4',
        content_type: 'video/mp4',
        size_bytes: 5,
      });

      await expect(service.complete(public_id, user.id)).rejects.toBeInstanceOf(
        UploadIncompleteException,
      );
      const video = await videoRepository.findOneByOrFail({ public_id });
      expect(video.status).toBe(VideoStatus.DRAFT);
    });

    it.each([
      // [description, declared size of the 5-byte file]
      ['smaller', 6],
      ['larger', 4],
    ])(
      'should discard a file %s than the declared size',
      async (_label, declared) => {
        const video = await upload(declared, 'bytes');

        await expect(
          service.complete(video.public_id, user.id),
        ).rejects.toBeInstanceOf(UploadSizeMismatchException);

        expect(await statusOf(video)).toBe(VideoStatus.ERROR);
        expect(await storage.getObjectSize(fileOf(video))).toBeNull();
        expect(await queue.count()).toBe(0);
      },
    );

    it('should finish on a new call after the queue was unavailable', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const video = await upload(5, 'bytes');
      const add = jest
        .spyOn(queue, 'add')
        .mockRejectedValueOnce(new Error('ECONNREFUSED'));

      await expect(
        service.complete(video.public_id, user.id),
      ).rejects.toBeInstanceOf(ProcessingQueueUnavailableException);
      expect(await statusOf(video)).toBe(VideoStatus.DRAFT);

      // The multipart upload no longer exists: the file is already assembled.
      const result = await service.complete(video.public_id, user.id);

      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(await queue.count()).toBe(1);
      add.mockRestore();
      jest.restoreAllMocks();
    });

    it('should survive simultaneous calls with a single job', async () => {
      const video = await upload(5, 'bytes');

      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          service.complete(video.public_id, user.id),
        ),
      );

      expect(results.map(({ status }) => status)).toEqual(
        Array(5).fill(VideoStatus.PROCESSING),
      );
      expect(await queue.count()).toBe(1);
    });
  });
});
