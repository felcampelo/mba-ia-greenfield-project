import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import type { Video } from '../src/videos/entities/video.entity';
import {
  cleanE2eState,
  createConfirmedUser,
  createE2eApp,
  type E2eUser,
} from './helpers/e2e-app';
import { startUpload } from './helpers/video-upload';

const THREE_PARTS = 157_286_400;
const ONE_HOUR_MS = 60 * 60 * 1000;

interface SignedParts {
  parts: { part_number: number; url: string }[];
  expires_at: string;
}

describe('videos-upload-parts', () => {
  let app: INestApplication<App>;
  let owner: E2eUser;
  let video: Video;

  beforeAll(async () => {
    app = await createE2eApp();
  });

  beforeEach(async () => {
    await cleanE2eState(app);
    owner = await createConfirmedUser(app, 'dono@example.com');
    video = await startUpload(app, owner, { size_bytes: THREE_PARTS });
  });

  afterAll(async () => {
    await cleanE2eState(app);
    await app.close();
  });

  const signParts = (body: object, authorization = owner.authorization) =>
    request(app.getHttpServer())
      .post(`/videos/${video.public_id}/upload/parts`)
      .set('Authorization', authorization)
      .send(body);

  async function signOne(partNumber: number): Promise<string> {
    const response = await signParts({ part_numbers: [partNumber] });
    expect(response.status).toBe(200);
    return (response.body as SignedParts).parts[0].url;
  }

  const send = (url: string) =>
    fetch(url, { method: 'PUT', body: 'conteudo da parte' });

  async function uploadedParts(): Promise<number[]> {
    const response = await request(app.getHttpServer())
      .get(`/videos/${video.public_id}/upload`)
      .set('Authorization', owner.authorization);
    return (response.body as { uploaded_parts: number[] }).uploaded_parts;
  }

  // 1. Assinar e enviar partes

  it('assina-as-partes-pedidas', async () => {
    const response = await signParts({ part_numbers: [1, 2] });

    expect(response.status).toBe(200);
    const { parts, expires_at } = response.body as SignedParts;
    expect(parts.map((part) => part.part_number)).toEqual([1, 2]);
    expect(new Set(parts.map((part) => part.url)).size).toBe(2);
    const validity = Date.parse(expires_at) - Date.now();
    expect(validity).toBeGreaterThan(ONE_HOUR_MS - 60_000);
    expect(validity).toBeLessThanOrEqual(ONE_HOUR_MS);
  });

  it('envia-parte-sem-credenciais', async () => {
    const response = await send(await signOne(1));

    expect(response.status).toBe(200);
    expect(await uploadedParts()).toContain(1);
  });

  it('renova-url-sem-perder-progresso', async () => {
    await send(await signOne(1));
    await signOne(2); // the connection drops before this URL is used
    expect(await uploadedParts()).toEqual([1]);

    const response = await send(await signOne(2));

    expect(response.status).toBe(200);
    expect(await uploadedParts()).toEqual([1, 2]);
  });

  // 2. Recusar pedidos inválidos

  it('recusa-parte-inexistente', async () => {
    const response = await signParts({ part_numbers: [4] });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: 'INVALID_PART_NUMBER' });
  });

  it('recusa-lista-invalida-e-acesso-indevido', async () => {
    for (const part_numbers of [[], [1, 1]]) {
      const response = await signParts({ part_numbers });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    }

    const other = await createConfirmedUser(app, 'outro@example.com');
    const foreign = await signParts({ part_numbers: [1] }, other.authorization);
    const anonymous = await request(app.getHttpServer())
      .post(`/videos/${video.public_id}/upload/parts`)
      .send({ part_numbers: [1] });

    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    expect(anonymous.status).toBe(401);
  });
});
