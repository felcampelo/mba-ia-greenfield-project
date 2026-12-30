import { randomBytes, randomUUID } from 'node:crypto';
import { S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { cleanTestBuckets } from '../test/test-buckets';
import { INTERNAL_S3_CLIENT } from './storage.constants';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';
import type { MultipartUpload, StoredObject } from './storage.types';

const MIN_PART_SIZE = 5 * 1024 * 1024;
const ONE_MINUTE = 60;

describe('StorageService (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;

  async function bootstrap(
    overrides: Partial<ReturnType<typeof storageConfig>> = {},
  ): Promise<TestingModule> {
    const testingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    })
      .overrideProvider(storageConfig.KEY)
      .useValue({ ...storageConfig(), ...overrides })
      .compile();
    return testingModule.init();
  }

  beforeAll(async () => {
    module = await bootstrap();
    storage = module.get(StorageService);
  });

  beforeEach(async () => {
    await cleanTestBuckets(module.get<S3Client>(INTERNAL_S3_CLIENT));
  });

  afterAll(async () => {
    await cleanTestBuckets(module.get<S3Client>(INTERNAL_S3_CLIENT));
    await module.close();
  });

  const newVideo = (): StoredObject => ({
    bucket: 'videos',
    key: `${randomUUID()}/original.mp4`,
  });

  async function startUpload(): Promise<MultipartUpload> {
    const video = newVideo();
    const uploadId = await storage.createMultipartUpload(video, 'video/mp4');
    return { ...video, uploadId };
  }

  async function sendPart(
    upload: MultipartUpload,
    partNumber: number,
    body: Buffer,
  ): Promise<Response> {
    const url = await storage.presignUploadPart(upload, partNumber, ONE_MINUTE);
    return fetch(url, { method: 'PUT', body: new Uint8Array(body) });
  }

  async function download(object: StoredObject): Promise<Buffer> {
    const url = await storage.presignRead(object, {
      expiresInSeconds: ONE_MINUTE,
    });
    return Buffer.from(await (await fetch(url)).arrayBuffer());
  }

  describe('multipart upload', () => {
    it('should accept a part sent to the presigned URL without credentials', async () => {
      const upload = await startUpload();

      const response = await sendPart(upload, 1, Buffer.from('part one'));

      expect(response.status).toBe(200);
      const parts = await storage.listUploadedParts(upload);
      expect(parts).toMatchObject([{ partNumber: 1, size: 8 }]);
    });

    it('should resume with only the missing part and assemble the original file', async () => {
      const upload = await startUpload();
      const content = randomBytes(MIN_PART_SIZE + 1000);

      // The last part arrives first; the connection then drops.
      await sendPart(upload, 2, content.subarray(MIN_PART_SIZE));
      const received = await storage.listUploadedParts(upload);
      expect(received!.map((part) => part.partNumber)).toEqual([2]);

      await sendPart(upload, 1, content.subarray(0, MIN_PART_SIZE));
      const parts = await storage.listUploadedParts(upload);
      await storage.completeMultipartUpload(upload, parts!);

      expect(await storage.getObjectSize(upload)).toBe(content.length);
      expect((await download(upload)).equals(content)).toBe(true);
    });

    it('should return no parts right after the upload starts', async () => {
      expect(await storage.listUploadedParts(await startUpload())).toEqual([]);
    });

    it('should return null for an upload the storage no longer has', async () => {
      const upload = await startUpload();
      await sendPart(upload, 1, Buffer.from('discarded'));

      await storage.abortMultipartUpload(upload);

      expect(await storage.listUploadedParts(upload)).toBeNull();
      expect(
        await storage.completeMultipartUpload(upload, [
          { partNumber: 1, etag: 'any', size: 9 },
        ]),
      ).toBe(false);
      expect(await storage.getObjectSize(upload)).toBeNull();
    });
  });

  describe('presigned reads', () => {
    let video: StoredObject;
    const content = randomBytes(5000);

    beforeEach(async () => {
      video = newVideo();
      await storage.putObject(video, content, 'video/mp4');
    });

    it('should answer a Range request with 206 and only the requested bytes', async () => {
      const url = await storage.presignRead(video, {
        expiresInSeconds: ONE_MINUTE,
      });

      const response = await fetch(url, {
        headers: { Range: 'bytes=100-199' },
      });

      expect(response.status).toBe(206);
      expect(response.headers.get('content-range')).toBe('bytes 100-199/5000');
      expect(response.headers.get('content-type')).toBe('video/mp4');
      const body = Buffer.from(await response.arrayBuffer());
      expect(body.equals(content.subarray(100, 200))).toBe(true);
    });

    it('should send the original filename as an attachment', async () => {
      const filename = `Férias "2026" (100%).mp4`;
      const url = await storage.presignRead(video, {
        expiresInSeconds: ONE_MINUTE,
        downloadAs: filename,
      });

      const response = await fetch(url);

      expect(response.status).toBe(200);
      const header = response.headers.get('content-disposition')!;
      expect(header).toMatch(/^attachment; filename="F_rias _2026_ \(100_\)/);
      const encoded = /filename\*=UTF-8''(\S+)$/.exec(header)![1];
      expect(decodeURIComponent(encoded)).toBe(filename);
    });

    it('should stop working after the URL expires', async () => {
      const url = await storage.presignRead(video, { expiresInSeconds: 1 });
      await new Promise((resolve) => setTimeout(resolve, 2100));

      expect((await fetch(url)).status).toBe(403);
    });

    it('should delete the object', async () => {
      await storage.deleteObject(video);

      expect(await storage.getObjectSize(video)).toBeNull();
    });
  });

  it.each(['videos', 'thumbnails'] as const)(
    'should deny unsigned access to the %s bucket',
    async (bucket) => {
      const object = { bucket, key: `${randomUUID()}/file` };
      await storage.putObject(object, Buffer.from('private'), 'text/plain');
      const signed = await storage.presignRead(object, {
        expiresInSeconds: ONE_MINUTE,
      });

      const unsigned = signed.split('?')[0];

      expect((await fetch(signed)).status).toBe(200);
      expect((await fetch(unsigned)).status).toBe(403);
    },
  );

  it('should sign client URLs with the public endpoint and internal ones with the internal endpoint', async () => {
    const other = await bootstrap({ publicEndpoint: 'http://localhost:9000' });
    const service = other.get(StorageService);
    const upload = { ...newVideo(), uploadId: 'any' };

    const urls = await Promise.all([
      service.presignRead(upload, { expiresInSeconds: ONE_MINUTE }),
      service.presignUploadPart(upload, 1, ONE_MINUTE),
      service.presignInternalRead(upload, ONE_MINUTE),
    ]);

    expect(urls.map((url) => new URL(url).origin)).toEqual([
      'http://localhost:9000',
      'http://localhost:9000',
      storageConfig().endpoint,
    ]);
    await other.close();
  });

  it('should keep the existing buckets and their content on a new startup', async () => {
    const video = newVideo();
    await storage.putObject(video, Buffer.from('kept'), 'video/mp4');

    const restarted = await bootstrap();

    expect(await restarted.get(StorageService).getObjectSize(video)).toBe(4);
    await restarted.close();
  });

  it('should fail to start when the storage rejects the credentials', async () => {
    await expect(bootstrap({ secretAccessKey: 'wrong' })).rejects.toThrow();
  });
});
