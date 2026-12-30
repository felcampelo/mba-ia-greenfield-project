import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideosService (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let service: VideosService;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
    service = new VideosService(videoRepository);
  });

  beforeEach(() => cleanAllTables(dataSource));

  afterAll(async () => {
    await dataSource.destroy();
  });

  async function createUserWithVideo(
    name: string,
  ): Promise<{ user: User; video: Video }> {
    const user = await dataSource
      .getRepository(User)
      .save({ email: `${name}@example.com`, password: 'hashed' });
    const channel = await dataSource
      .getRepository(Channel)
      .save({ name, nickname: name, user_id: user.id });
    const id = randomUUID();
    const video = await videoRepository.save(
      videoRepository.create({
        id,
        public_id: generatePublicId(),
        channel_id: channel.id,
        title: name,
        original_filename: `${name}.mp4`,
        content_type: 'video/mp4',
        size_bytes: 1024,
        storage_key: `${id}/original.mp4`,
      }),
    );
    return { user, video };
  }

  describe('findOwned', () => {
    it('should return the video of the user', async () => {
      const { user, video } = await createUserWithVideo('owner');

      const found = await service.findOwned(video.public_id, user.id);

      expect(found.id).toBe(video.id);
    });

    it('should fail the same way for a video of someone else and an unknown one', async () => {
      const { user } = await createUserWithVideo('owner');
      const { video: foreign } = await createUserWithVideo('other');

      for (const publicId of [
        foreign.public_id,
        generatePublicId(),
        'not-a-public-id',
        '\u0000',
      ]) {
        await expect(service.findOwned(publicId, user.id)).rejects.toEqual(
          new VideoNotFoundException(),
        );
      }
    });
  });
});
