import { S3Client } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import { MediaModule } from '../media/media.module';
import { INTERNAL_S3_CLIENT } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { createTestVideo } from '../test/create-test-video';
import { generateVideo } from '../test/generate-video';
import { cleanTestBuckets } from '../test/test-buckets';
import { User } from '../users/entities/user.entity';
import {
  Video,
  VideoErrorReason,
  VideoStatus,
} from '../videos/entities/video.entity';
import { VideoStatusModule } from '../videos/video-status.module';
import { VideoProcessingService } from './video-processing.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let service: VideoProcessingService;
  let mp4: Buffer;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        StorageModule,
        MediaModule,
        VideoStatusModule,
      ],
      providers: [VideoProcessingService],
    }).compile();
    await module.init();
    dataSource = module.get(DataSource);
    storage = module.get(StorageService);
    service = module.get(VideoProcessingService);
    mp4 = await generateVideo({ seconds: 2 });
  }, 30_000);

  beforeEach(() => cleanAllTables(dataSource));

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await cleanTestBuckets(module.get<S3Client>(INTERNAL_S3_CLIENT));
    await module.close();
    jest.restoreAllMocks();
  });

  async function createVideo(
    content: Buffer,
    status = VideoStatus.PROCESSING,
  ): Promise<Video> {
    const video = await createTestVideo(dataSource, { status });
    await storage.putObject(
      { bucket: 'videos', key: video.storage_key },
      content,
      video.content_type,
    );
    return video;
  }

  const read = (id: string) =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  it.each([VideoStatus.PROCESSING, VideoStatus.DRAFT])(
    'should take a video in %s to ready, with metadata and thumbnail',
    async (status) => {
      const { id } = await createVideo(mp4, status);

      await service.process(id);

      const video = await read(id);
      expect(video).toMatchObject({
        status: VideoStatus.READY,
        error_reason: null,
        thumbnail_key: `${id}/default.jpg`,
        width: 320,
        height: 240,
        video_codec: 'h264',
        audio_codec: 'aac',
        container: 'mp4',
      });
      expect(video.duration_seconds).toBeCloseTo(2, 0);
      const thumbnail = await fetch(
        await storage.presignInternalRead(
          { bucket: 'thumbnails', key: video.thumbnail_key! },
          60,
        ),
      );
      expect(thumbnail.status).toBe(200);
      expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
      const bytes = Buffer.from(await thumbnail.arrayBuffer());
      expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    },
  );

  it('should not change a ready video when the job is delivered again', async () => {
    const { id } = await createVideo(mp4);
    await service.process(id);
    const before = await read(id);

    await service.process(id);

    expect(await read(id)).toEqual(before);
  });

  it('should reject an invalid file without storing a thumbnail', async () => {
    const { id } = await createVideo(Buffer.from('not a video'));

    await expect(service.process(id)).rejects.toMatchObject({
      reason: VideoErrorReason.INVALID_VIDEO_FILE,
    });

    expect(await read(id)).toMatchObject({ thumbnail_key: null });
    expect(
      await storage.getObjectSize({
        bucket: 'thumbnails',
        key: `${id}/default.jpg`,
      }),
    ).toBeNull();
  });
});
