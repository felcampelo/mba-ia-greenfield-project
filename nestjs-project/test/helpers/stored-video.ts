import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { StorageService } from '../../src/storage/storage.service';
import { createTestVideo } from '../../src/test/create-test-video';
import {
  type Video,
  VideoStatus,
} from '../../src/videos/entities/video.entity';
import type { E2eUser } from './e2e-app';

/** Creates a ready video of the user, with its original file in the storage. */
export async function createStoredVideo(
  app: INestApplication,
  owner: E2eUser,
  content: Buffer,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const video = await createTestVideo(app.get(DataSource), {
    channel_id: owner.user.channel.id,
    status: VideoStatus.READY,
    size_bytes: content.length,
    ...overrides,
  });
  await app
    .get(StorageService, { strict: false })
    .putObject(
      { bucket: 'videos', key: video.storage_key },
      content,
      video.content_type,
    );
  return video;
}
