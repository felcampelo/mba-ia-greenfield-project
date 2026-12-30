import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { generatePublicId } from '../videos/public-id.util';

/** Inserts a video, along with the user and channel that own it. */
export async function createTestVideo(
  dataSource: DataSource,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const id = randomUUID();
  const user = await dataSource
    .getRepository(User)
    .save({ email: `${id}@example.com`, password: 'hashed' });
  const channel = await dataSource
    .getRepository(Channel)
    .save({ name: 'owner', nickname: id.slice(0, 8), user_id: user.id });
  return dataSource.getRepository(Video).save({
    id,
    public_id: generatePublicId(),
    channel_id: channel.id,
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
