import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoErrorReason, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VideoStatusService } from './video-status.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];
const { DRAFT, PROCESSING, READY, ERROR } = VideoStatus;

const RESULT = {
  thumbnail_key: 'id/default.jpg',
  duration_seconds: 10.5,
  width: 1280,
  height: 720,
  video_codec: 'h264',
  audio_codec: null,
  container: 'mp4',
};

describe('VideoStatusService (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let service: VideoStatusService;
  let channelId: string;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
    service = new VideoStatusService(videoRepository);
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'owner@example.com', password: 'hashed' });
    const channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: user.id });
    channelId = channel.id;
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  async function createVideo(status: VideoStatus): Promise<string> {
    const id = randomUUID();
    await videoRepository.insert({
      id,
      public_id: generatePublicId(),
      channel_id: channelId,
      title: 'a',
      status,
      original_filename: 'a.mp4',
      content_type: 'video/mp4',
      size_bytes: 1,
      upload_id: 'upload-id',
      storage_key: `${id}/original.mp4`,
    });
    return id;
  }

  const read = (id: string) => videoRepository.findOneByOrFail({ id });

  const transitions = {
    markProcessing: (id: string) => service.markProcessing(id),
    markReady: (id: string) => service.markReady(id, RESULT),
    markError: (id: string) =>
      service.markError(id, VideoErrorReason.PROCESSING_FAILED),
  };

  it.each([
    ['markProcessing', DRAFT, PROCESSING],
    ['markReady', PROCESSING, READY],
    ['markError', DRAFT, ERROR],
    ['markError', PROCESSING, ERROR],
  ] as const)('%s should move %s to %s', async (method, from, to) => {
    const id = await createVideo(from);

    expect(await transitions[method](id)).toBe(true);

    expect((await read(id)).status).toBe(to);
  });

  it.each([
    ['markProcessing', PROCESSING],
    ['markProcessing', READY],
    ['markProcessing', ERROR],
    ['markReady', DRAFT],
    ['markReady', READY],
    ['markReady', ERROR],
    ['markError', READY],
    ['markError', ERROR],
  ] as const)('%s should not change a video in %s', async (method, status) => {
    const id = await createVideo(status);
    const before = await read(id);

    expect(await transitions[method](id)).toBe(false);

    expect(await read(id)).toEqual(before);
  });

  it('should store the processing result and release the upload', async () => {
    const id = await createVideo(DRAFT);

    await service.markProcessing(id);
    await service.markReady(id, RESULT);

    expect(await read(id)).toMatchObject({ ...RESULT, upload_id: null });
  });

  it('should store the error reason', async () => {
    const id = await createVideo(DRAFT);

    await service.markError(id, VideoErrorReason.UPLOAD_SIZE_MISMATCH);

    expect((await read(id)).error_reason).toBe('UPLOAD_SIZE_MISMATCH');
  });
});
