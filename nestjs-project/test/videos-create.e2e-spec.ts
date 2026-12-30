import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import {
  cleanE2eState,
  createConfirmedUser,
  createE2eApp,
  type E2eUser,
} from './helpers/e2e-app';

const VALID_BODY = {
  filename: 'Minha viagem.mp4',
  content_type: 'video/mp4',
  size_bytes: 157_286_400,
};
const TEN_GIB = 10_737_418_240;

describe('videos-create', () => {
  let app: INestApplication<App>;
  let videos: Repository<Video>;
  let owner: E2eUser;

  beforeAll(async () => {
    app = await createE2eApp();
    videos = app.get(DataSource).getRepository(Video);
  });

  beforeEach(async () => {
    await cleanE2eState(app);
    owner = await createConfirmedUser(app, 'dono@example.com');
  });

  afterAll(async () => {
    await cleanE2eState(app);
    await app.close();
  });

  const postVideo = (body: object) =>
    request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', owner.authorization)
      .send(body);

  async function expectRejected(body: object): Promise<void> {
    const response = await postVideo(body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    expect(await videos.count()).toBe(0);
  }

  // 1. Iniciar upload

  it('cria-rascunho-e-abre-upload', async () => {
    const response = await postVideo(VALID_BODY);

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      public_id: expect.stringMatching(/^[A-Za-z0-9_-]{11}$/),
      title: 'Minha viagem',
      status: 'draft',
      upload: { part_size_bytes: 67_108_864, part_count: 3 },
    });

    const { public_id } = response.body as { public_id: string };
    const video = await videos.findOneByOrFail({ public_id });
    expect(video).toMatchObject({
      status: VideoStatus.DRAFT,
      channel_id: owner.user.channel.id,
      original_filename: 'Minha viagem.mp4',
    });
    const openUpload = await app
      .get(StorageService, { strict: false })
      .listUploadedParts({
        bucket: 'videos',
        key: video.storage_key,
        uploadId: video.upload_id!,
      });
    expect(openUpload).toEqual([]);
  });

  it('aceita-o-limite-de-10-gib', async () => {
    const response = await postVideo({ ...VALID_BODY, size_bytes: TEN_GIB });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ upload: { part_count: 160 } });
  });

  it('gera-url-unica-para-arquivos-iguais', async () => {
    const first = await postVideo(VALID_BODY);
    const second = await postVideo(VALID_BODY);

    expect([first.status, second.status]).toEqual([201, 201]);
    const ids = [first, second].map(
      ({ body }) => (body as { public_id: string }).public_id,
    );
    expect(ids[0]).not.toBe(ids[1]);
    expect(await videos.count()).toBe(2);
  });

  // 2. Recusar pedidos inválidos

  it('recusa-acima-do-limite', () =>
    expectRejected({ ...VALID_BODY, size_bytes: TEN_GIB + 1 }));

  it('recusa-formato-nao-aceito', () =>
    expectRejected({ ...VALID_BODY, content_type: 'video/quicktime' }));

  it('recusa-titulo-enviado-pelo-cliente', () =>
    expectRejected({ ...VALID_BODY, title: 'Outro título' }));

  it('exige-autenticacao', async () => {
    const response = await request(app.getHttpServer())
      .post('/videos')
      .send(VALID_BODY);

    expect(response.status).toBe(401);
    expect(await videos.count()).toBe(0);
  });
});
