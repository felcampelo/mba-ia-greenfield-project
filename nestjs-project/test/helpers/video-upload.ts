import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { StorageService } from '../../src/storage/storage.service';
import type { MultipartUpload } from '../../src/storage/storage.types';
import { Video } from '../../src/videos/entities/video.entity';
import type { E2eUser } from './e2e-app';

export const PART_SIZE = 67_108_864;

/** Starts an upload through the API and returns the draft from the database. */
export async function startUpload(
  app: INestApplication<App>,
  owner: E2eUser,
  body: { size_bytes: number; filename?: string; content_type?: string },
): Promise<Video> {
  const response = await request(app.getHttpServer())
    .post('/videos')
    .set('Authorization', owner.authorization)
    .send({ filename: 'video.mp4', content_type: 'video/mp4', ...body });
  expect(response.status).toBe(201);

  const { public_id } = response.body as { public_id: string };
  return app
    .get(DataSource)
    .getRepository(Video)
    .findOneByOrFail({ public_id });
}

export function multipartOf(video: Video): MultipartUpload {
  return {
    bucket: 'videos',
    key: video.storage_key,
    uploadId: video.upload_id!,
  };
}

/** Sends a part straight to the storage, like a client with a signed URL. */
export async function sendPart(
  app: INestApplication,
  video: Video,
  partNumber: number,
  body: Buffer,
): Promise<number> {
  const url = await app
    .get(StorageService, { strict: false })
    .presignUploadPart(multipartOf(video), partNumber, 60);
  const response = await fetch(url, {
    method: 'PUT',
    body: new Uint8Array(body),
  });
  return response.status;
}
