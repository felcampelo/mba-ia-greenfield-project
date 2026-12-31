import { randomBytes } from 'node:crypto';
import type { S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import storageConfig from '../config/storage.config';
import { INTERNAL_S3_CLIENT } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { createTestVideo } from '../test/create-test-video';
import { cleanTestBuckets } from '../test/test-buckets';
import { User } from '../users/entities/user.entity';
import { Video, VideoErrorReason, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideosService (integration)', () => {
  let dataSource: DataSource;
  let module: TestingModule;
  let service: VideosService;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
      providers: [
        VideosService,
        {
          provide: getRepositoryToken(Video),
          useValue: dataSource.getRepository(Video),
        },
      ],
    }).compile();
    await module.init();
    service = module.get(VideosService);
  });

  beforeEach(() => cleanAllTables(dataSource));

  afterAll(async () => {
    await cleanTestBuckets(module.get<S3Client>(INTERNAL_S3_CLIENT));
    await module.close();
    await dataSource.destroy();
  });

  async function createOwnedVideo(overrides: Partial<Video> = {}) {
    const video = await createTestVideo(dataSource, overrides);
    const { user_id: userId } = await dataSource
      .getRepository(Channel)
      .findOneByOrFail({ id: video.channel_id });
    return { video, userId };
  }

  describe('findOwned', () => {
    it('should return the video of the user', async () => {
      const { video, userId } = await createOwnedVideo();

      const found = await service.findOwned(video.public_id, userId);

      expect(found.id).toBe(video.id);
    });

    it('should fail the same way for a video of someone else and an unknown one', async () => {
      const { userId } = await createOwnedVideo();
      const { video: foreign } = await createOwnedVideo();

      for (const publicId of [
        foreign.public_id,
        generatePublicId(),
        'not-a-public-id',
        '\u0000',
      ]) {
        await expect(service.findOwned(publicId, userId)).rejects.toEqual(
          new VideoNotFoundException(),
        );
      }
    });
  });

  describe('list', () => {
    it('should return only the videos of the user, newest first, in pages', async () => {
      const { video, userId } = await createOwnedVideo();
      const { channel_id } = video;
      const at = (minute: number) => new Date(2030, 0, 1, 0, minute);
      const second = await createTestVideo(dataSource, {
        channel_id,
        created_at: at(1),
      });
      const third = await createTestVideo(dataSource, {
        channel_id,
        created_at: at(2),
      });
      await createOwnedVideo();

      const first = await service.list(userId, { page: 1, limit: 2 });
      const last = await service.list(userId, { page: 2, limit: 2 });

      expect(first).toMatchObject({ total: 3, page: 1, limit: 2 });
      expect(first.items.map((item) => item.public_id)).toEqual([
        third.public_id,
        second.public_id,
      ]);
      expect(last.items.map((item) => item.public_id)).toEqual([
        video.public_id,
      ]);
    });

    it('should not repeat videos created at the same instant across pages', async () => {
      const { video, userId } = await createOwnedVideo();
      const same = {
        channel_id: video.channel_id,
        created_at: video.created_at,
      };
      for (let i = 0; i < 4; i++) await createTestVideo(dataSource, same);

      const pages = await Promise.all(
        [1, 2, 3, 4, 5].map((page) => service.list(userId, { page, limit: 1 })),
      );

      const ids = pages.flatMap(({ items }) => items.map((v) => v.public_id));
      expect(new Set(ids).size).toBe(5);
    });
  });

  describe('getDetails', () => {
    const NO_METADATA = {
      duration_seconds: null,
      width: null,
      height: null,
      video_codec: null,
      audio_codec: null,
      container: null,
      thumbnail_url: null,
    };
    const METADATA = {
      duration_seconds: 93.4,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      container: 'mp4',
    };

    it.each([
      [VideoStatus.DRAFT, {}, { ...NO_METADATA, error_reason: null }],
      [VideoStatus.PROCESSING, {}, { ...NO_METADATA, error_reason: null }],
      [
        VideoStatus.READY,
        { ...METADATA, thumbnail_key: 'id/default.jpg' },
        {
          ...METADATA,
          thumbnail_url: expect.stringContaining('/id/default.jpg?') as string,
          error_reason: null,
        },
      ],
      [
        VideoStatus.ERROR,
        { error_reason: VideoErrorReason.UNSUPPORTED_FORMAT },
        { ...NO_METADATA, error_reason: 'UNSUPPORTED_FORMAT' },
      ],
    ])(
      'should describe a video in %s',
      async (status, stored: Partial<Video>, expected) => {
        // Above the 32 bits of an integer, to prove the size is still a number.
        const size_bytes = 10 * 1024 ** 3;
        const { video, userId } = await createOwnedVideo({
          ...stored,
          status,
          size_bytes,
        });

        const details = await service.getDetails(video.public_id, userId);

        expect(details).toEqual({
          public_id: video.public_id,
          title: 'video',
          status,
          original_filename: 'video.mp4',
          content_type: 'video/mp4',
          size_bytes,
          created_at: video.created_at.toISOString(),
          ...expected,
        });
      },
    );
  });

  describe('URLs of the original', () => {
    async function createStoredVideo(content: Buffer) {
      const owned = await createOwnedVideo({ status: VideoStatus.READY });
      const { storage_key, content_type } = owned.video;
      await module
        .get(StorageService)
        .putObject(
          { bucket: 'videos', key: storage_key },
          content,
          content_type,
        );
      return owned;
    }

    it('should stream only the requested part', async () => {
      const content = randomBytes(1024 * 1024);
      const { video, userId } = await createStoredVideo(content);

      const { url } = await service.getStreamUrl(video.public_id, userId);
      const response = await fetch(url, {
        headers: { Range: 'bytes=500000-500999' },
      });

      expect(response.status).toBe(206);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(
        content.subarray(500_000, 501_000),
      );
    });

    it('should download the same content that was uploaded', async () => {
      const content = randomBytes(1024 * 1024);
      const { video, userId } = await createStoredVideo(content);

      const { url } = await service.getDownloadUrl(video.public_id, userId);
      const response = await fetch(url);

      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(content);
    });
  });
});
