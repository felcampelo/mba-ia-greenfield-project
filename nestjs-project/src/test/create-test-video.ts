import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { generatePublicId } from '../videos/public-id.util';

/** Inserts a video, along with its owner unless a channel is given. */
export async function createTestVideo(
  dataSource: DataSource,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const id = randomUUID();
  return dataSource.getRepository(Video).save({
    id,
    public_id: generatePublicId(),
    channel_id: overrides.channel_id ?? (await createTestChannel(dataSource)),
    title: 'video',
    status: VideoStatus.PROCESSING,
    original_filename: 'video.mp4',
    content_type: 'video/mp4',
    size_bytes: 1,
    upload_id: null,
    storage_key: `${id}/original.mp4`,
    ...overrides,
  });
}

async function createTestChannel(dataSource: DataSource): Promise<string> {
  const nickname = randomUUID().slice(0, 8);
  const user = await dataSource
    .getRepository(User)
    .save({ email: `${nickname}@example.com`, password: 'hashed' });
  const channel = await dataSource
    .getRepository(Channel)
    .save({ name: 'owner', nickname, user_id: user.id });
  return channel.id;
}
