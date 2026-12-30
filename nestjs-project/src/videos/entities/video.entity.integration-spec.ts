import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];
const TEN_GIB = 10_737_418_240;
const PG_FOREIGN_KEY_VIOLATION = '23503';
const PG_UNIQUE_VIOLATION = '23505';
const PG_INVALID_ENUM_VALUE = '22P02';

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'owner@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'Owner', nickname: 'owner', user_id: user.id });
  });

  function buildVideo(overrides: Partial<Video> = {}): Video {
    return videoRepository.create({
      public_id: 'AAAAAAAAAAA',
      channel_id: channel.id,
      title: 'Minha viagem',
      original_filename: 'Minha viagem.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      storage_key: 'some-id/original.mp4',
      ...overrides,
    });
  }

  it('should default to draft with no processing data', async () => {
    const { id } = await videoRepository.save(buildVideo());

    const video = await videoRepository.findOneByOrFail({ id });

    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.created_at).toBeInstanceOf(Date);
    expect(video.updated_at).toBeInstanceOf(Date);
    expect(video).toMatchObject({
      error_reason: null,
      upload_id: null,
      thumbnail_key: null,
      duration_seconds: null,
      width: null,
      height: null,
      video_codec: null,
      audio_codec: null,
      container: null,
    });
  });

  it('should reject a duplicate public_id', async () => {
    await videoRepository.save(buildVideo());

    await expect(videoRepository.save(buildVideo())).rejects.toMatchObject({
      code: PG_UNIQUE_VIOLATION,
    });
  });

  it('should reject a status outside the enum', async () => {
    await expect(
      videoRepository.save(buildVideo({ status: 'published' as VideoStatus })),
    ).rejects.toMatchObject({ code: PG_INVALID_ENUM_VALUE });
  });

  it('should reject a video whose channel does not exist', async () => {
    await expect(
      videoRepository.save(
        buildVideo({ channel_id: '00000000-0000-4000-8000-000000000000' }),
      ),
    ).rejects.toMatchObject({ code: PG_FOREIGN_KEY_VIOLATION });
  });

  it('should read back a 10 GiB size as the same number', async () => {
    const { id } = await videoRepository.save(
      buildVideo({ size_bytes: TEN_GIB }),
    );

    const video = await videoRepository.findOneByOrFail({ id });

    expect(video.size_bytes).toBe(TEN_GIB);
  });

  it('should keep the fractional part of the duration', async () => {
    const { id } = await videoRepository.save(
      buildVideo({ duration_seconds: 10.033 }),
    );

    const video = await videoRepository.findOneByOrFail({ id });

    expect(video.duration_seconds).toBe(10.033);
  });

  it('should load the videos of a channel through the relation', async () => {
    await videoRepository.save([
      buildVideo(),
      buildVideo({ public_id: 'BBBBBBBBBBB' }),
    ]);

    const found = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(found.videos.map((video) => video.public_id).sort()).toEqual([
      'AAAAAAAAAAA',
      'BBBBBBBBBBB',
    ]);
  });
});
